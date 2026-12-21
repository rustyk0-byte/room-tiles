// MIRRORED: firmware/components/room_tiles/screen_policy.cpp / .h - a change
// here must be made there too, and the other way round. The same days are
// played on both sides: screen-policy.test.ts and
// firmware/tests/screen_policy_test.cpp.
// Who uses each side: the panels - the firmware; the dashboard and the app
// (a wall or desk tablet) - this file.
//
// What the screen shows when nobody's using it (docs/DESIGN.md "Screen
// states"). One place decides - lit, dimmed, the idle clock or dark - from
// the facts each step and a few events (a touch, the screen switched off by
// choice, an update). No DOM: the page turns the answer into a clock, a dark
// cover or a brightness.
//
// Where the screen would be comes from the facts alone (target). Dark is
// sticky: once dark, the screen leaves it only for a touch, being switched
// on, an update that shows its progress, the room's lights coming on
// (whatever made it dark), or the board's return after the smart home's
// absence (when that's what made it dark and there's something to show).

export type Screen = "lit" | "dimmed" | "clock" | "dark";
/** why it's dark */
export type DarkWhy = "none" | "idle" | "room" | "away" | "choice";
/** the lights of the room the screen is in, for "Screen off when the
 *  following room lights are off": unknown when that's off, the room has
 *  none, or none reported yet */
export type Lights = "unknown" | "on" | "off";

export interface ScreenFacts {
  /** ms (any steady clock) */
  now: number;
  /** since the last use (a touch) */
  idleMs: number;
  /** the time before idle (0 = never idle) */
  sleepMs: number;
  /** never idle by itself now (the When idle settings open) - Show now still shows it */
  held: boolean;
  /** the board is up (not a connecting / setting-up screen) */
  board: boolean;
  /** the smart home gone (the page says it's connecting) */
  away: boolean;
  /** since when */
  awayMs: number;
  room: Lights;
  /** idle brings a clock (else: the screen off) */
  clock: boolean;
  /** idle keeps the screen up as it is, dimmed (When idle: Tiles - the board, map or a photo) */
  tiles: boolean;
  /** "Animations keep tiles visible" and a tile in view animates */
  animating: boolean;
}

export function facts(f: Partial<ScreenFacts> = {}): ScreenFacts {
  return {
    now: 0, idleMs: 0, sleepMs: 0, held: false, board: false, away: false, awayMs: 0,
    room: "unknown", clock: false, tiles: false, animating: false, ...f,
  };
}

export class ScreenPolicy {
  /** the smart home gone while idle on the clock: "Connecting…" dimmed this long, then dark */
  static readonly AWAY_DARK_MS = 10 * 60 * 1000;
  /** the board back after the smart home's absence made it dark: this long
   *  for the tiles' states to bring an animation (or the clock) before it stays dark */
  static readonly RESUME_WINDOW_MS = 15 * 1000;

  private cur: Screen = "lit";
  private whyDark: DarkWhy = "none";
  private lastRoom: Lights = "unknown"; // (the last known: off then on = they came on)
  private lastBoard = false;
  private boardBack = false; // (the board came back - at boardBackAt)
  private boardBackAt = 0;
  private updatingNow = false;
  private idleAnyway = false; // (startDark: idle until used)
  private previewing = false; // (Show now: idle at once, whatever the sleep time, until used)
  private lastIdleMs = 0;

  /** Where the screen would be now, by the facts alone - and, for dark, why.
   *    used lately (or never idle)                lit
   *    the board, the room's lights off           dark (room)
   *    the board, a tile animating                dimmed
   *    (Show now skips both: a preview shows what's chosen)
   *    the board, When idle: Tiles                dimmed
   *    the board, a clock set                     the clock
   *    the board                                  dark (idle: screen off)
   *    smart home gone, a clock set, under 10 min dimmed ("Connecting…")
   *    smart home gone                            dark (away)
   *    the connecting screen otherwise            lit (setting up) */
  protected target(f: ScreenFacts, idle: boolean): [Screen, DarkWhy] {
    if (!idle) return ["lit", "none"];
    if (f.board) {
      if (f.room === "off" && !this.previewing) return ["dark", "room"];
      if ((f.animating && !this.previewing) || f.tiles) return ["dimmed", "none"];
      if (f.clock) return ["clock", "none"];
      return ["dark", "idle"];
    }
    if (f.away) {
      if (f.clock && f.awayMs < ScreenPolicy.AWAY_DARK_MS) return ["dimmed", "none"];
      return ["dark", "away"];
    }
    return ["lit", "none"];
  }

  /** Each step: the screen now. */
  step(f: ScreenFacts): Screen {
    // used since the last step (its idle time went back): no longer idle anyway
    if (f.idleMs < this.lastIdleMs) this.idleAnyway = this.previewing = false;
    this.lastIdleMs = f.idleMs;
    // the room's lights came on: off before, on now (unknown in between
    // doesn't count as either)
    const lightsCameOn = this.lastRoom === "off" && f.room === "on";
    if (f.room !== "unknown") this.lastRoom = f.room;
    // the board back (after the smart home's absence, or at all)
    if (f.board && !this.lastBoard) {
      this.boardBack = true;
      this.boardBackAt = f.now;
    } else if (!f.board) {
      this.boardBack = false;
    }
    this.lastBoard = f.board;

    // updating: on (or dark, for an update made while dark)
    if (this.updatingNow) {
      if (this.cur !== "dark") this.cur = "lit";
      return this.cur;
    }

    const idle = this.previewing || (!f.held && f.sleepMs > 0 && (this.idleAnyway || f.idleMs > f.sleepMs));
    const [want, why] = this.target(f, idle);

    if (this.cur === "dark") {
      const resumed =
        this.whyDark === "away" && this.boardBack && f.now - this.boardBackAt < ScreenPolicy.RESUME_WINDOW_MS && want !== "dark";
      if (!lightsCameOn && !resumed) return this.cur;
    }
    this.cur = want;
    this.whyDark = why;
    return this.cur;
  }

  /** A touch. Dark: it only wakes (true - the touch goes no further). */
  touched(): boolean {
    this.idleAnyway = this.previewing = false;
    if (this.cur !== "dark") return false;
    this.cur = "lit";
    this.whyDark = "none";
    return true;
  }

  /** The screen switched off (or on) by choice. */
  switched(on: boolean): void {
    if (!on && this.cur !== "dark") {
      this.cur = "dark";
      this.whyDark = "choice";
    } else if (on && this.cur === "dark") {
      this.idleAnyway = false;
      this.cur = "lit";
      this.whyDark = "none";
    }
  }

  /** Something being updated (the screen stays on meanwhile); `wake`: it
   *  comes on for it (else an update while dark stays dark). */
  updating(on: boolean, wake: boolean): void {
    this.updatingNow = on;
    if (on && wake && this.cur === "dark") {
      this.idleAnyway = false;
      this.cur = "lit";
      this.whyDark = "none";
    }
  }

  /** Show now (When idle): idle at once - whatever the sleep time, Never too -
   *  until the next use. (Its own tap is over: the idle time counts from here.) */
  showNow(): void {
    this.previewing = true;
    this.lastIdleMs = 0;
  }

  /** Dark from the start, for `why`, and idle until used. */
  startDark(why: DarkWhy): void {
    this.cur = "dark";
    this.whyDark = why === "none" ? "idle" : why;
    this.idleAnyway = true;
  }

  now(): Screen {
    return this.cur;
  }
  dark(): boolean {
    return this.cur === "dark";
  }
  why(): DarkWhy {
    return this.whyDark;
  }
  isUpdating(): boolean {
    return this.updatingNow;
  }
}
