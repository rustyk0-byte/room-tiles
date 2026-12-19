// MIRRORED: custom_components/room_tiles/robot.py - a change here must be made
// there too (tests/vectors/robot.json checks both). Who uses each side: Home
// Assistant - the integration (sensor.py RobotSensor); the app's Google homes -
// this (host/google-vacuum.ts runs it).
//
// Robot vacuums: what the vacuum tile shows (its class and status line, the
// Matter alerts sorted into "needs you" and faults) and the ROOM QUEUE - one
// room at a time, the next when the vacuum heads home. Pure.

import enWording from "../../../custom_components/room_tiles/wording/en.json";
import type { Word } from "./appliance-states";

// Matter RVC operational error ids (HA's matter integration's names)
export const NO_ALERT: ReadonlySet<string> = new Set(["no_error", "unknown", "unavailable", "", "none", "water_tank_lid_open"]);
export const ATTENTION: ReadonlySet<string> = new Set(["water_tank_empty", "water_tank_missing", "dust_bin_full", "dust_bin_missing", "mop_cleaning_pad_missing"]);

/** HA vacuum states the tile shows as they are */
const SHOWN = new Set(["cleaning", "paused", "returning", "docked"]);
/** VacuumEntityFeature.CLEAN_AREA */
export const CLEAN_AREA = 16384;

const WORDS: Readonly<Record<string, string>> = (enWording as { strings: Record<string, string> }).strings;
const has = (key: string) => Object.hasOwn(WORDS, key);
const w = (k: string, p?: Record<string, Word>): Word => (p ? { k, p } : { k });

export type RobotClass = "attention" | "error" | "cleaning" | "paused" | "returning" | "docked" | "idle" | "offline";
export type Alert = "none" | "attention" | "error";

export interface RobotView {
  cls: RobotClass;
  alert: Alert;
  /** the error code as reported (trimmed) */
  code: string;
  /** the status line, as a word (each display's language) */
  status: Word;
  /** the alert's words ("" for none) */
  alertWord: Word;
}

/** An error code Room Tiles has no words for (the user is asked what it means). */
export function unknownCode(code: string | null | undefined): boolean {
  const c = (code ?? "").trim().toLowerCase();
  return !!c && !NO_ALERT.has(c) && !has(`robot.alert.${c}`);
}

/** "some_new_error" -> "Some new error" (Python's str.capitalize: the rest lower-case) */
function capitalize(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : s;
}

/** A Matter RVC error id -> [none / attention / error, its words].
 *  `overrides`: what the user said a code means - they win. */
export function alertWordOf(code: string | null | undefined, overrides?: Record<string, string>): [Alert, Word] {
  const c = (code ?? "").trim().toLowerCase();
  const said = overrides?.[c];
  if (NO_ALERT.has(c) || said === "none") return ["none", ""];
  const word = has(`robot.alert.${c}`) ? w(`robot.alert.${c}`) : capitalize(c.replace(/_/g, " "));
  if (said === "attention" || said === "error") return [said, word];
  return [ATTENTION.has(c) ? "attention" : "error", word];
}

/** The tile's class and status line (`room`: the room being cleaned's name;
 *  `takenOver`: the queue was let go - something else took the vacuum over). */
export function robotView(vacuumState: string | null | undefined, errorCode?: string | null, room = "", takenOver = false, overrides?: Record<string, string>): RobotView {
  const vs = (vacuumState ?? "").toLowerCase();
  const [alert, text] = alertWordOf(errorCode, overrides);
  let cls: RobotClass;
  if (vs === "unavailable" || vs === "unknown" || vs === "") cls = "offline";
  else if (alert === "attention") cls = "attention";
  else if (vs === "error" || alert === "error") cls = "error";
  else if (SHOWN.has(vs)) cls = vs as RobotClass;
  else cls = "idle";
  let status: Word;
  if (cls === "attention") status = text;
  else if (cls === "error") status = text !== "" ? w("robot.error_text", { text }) : w("robot.error");
  else if (takenOver && ["cleaning", "paused", "returning", "idle"].includes(cls)) status = w("robot.queue_taken_over");
  else if (cls === "cleaning") status = room ? w("robot.cleaning_room", { room }) : w("robot.cleaning");
  else if (cls === "paused") status = room ? w("robot.paused_room", { room }) : w("robot.paused");
  else if (cls === "returning") status = w("robot.returning");
  else if (cls === "offline") status = w("robot.offline");
  else status = w(`robot.${cls}`);
  return { cls, alert, code: (errorCode ?? "").trim(), status, alertWord: text };
}

/** The panels' vacuum tile text: "class|status|current|queue|until|minutes"
 *  - until: when the room in progress should be done (unix seconds), minutes:
 *  each waiting room's estimate (MIRRORED: robot.py tile_text, rules.ts
 *  vacuumStatus, firmware board_kinds.cpp + map_queue.cpp). */
export function tileText(
  cls: string,
  status: string,
  current = "",
  queue: readonly string[] = [],
  until: number | null = null,
  minutes: readonly (number | null)[] = [],
): string {
  return `${cls}|${status}|${current}|${queue.join(",")}|${until ?? ""}|${minutes.map((m) => m ?? "").join(",")}`;
}

// ---- the room queue ---------------------------------------------------------
// The rules are robot.py's (its comment block tells what running it taught).

export const QUEUE_GIVE_UP_S = 12 * 3600;
const IDLE_IS_A_STOP = ["matic robots"];

/** Does this maker's vacuum turn idle when stopped from elsewhere? */
export function idleIsAStop(manufacturer: string | null | undefined): boolean {
  const m = (manufacturer ?? "").trim().toLowerCase();
  return IDLE_IS_A_STOP.some((k) => m.startsWith(k));
}

/** after a command of Room Tiles' own, the vacuum's moves this long are its answer to it */
export const OURS_S = 20;

/** How the queue's rooms are cleaned (one choice for the whole queue):
 *  vacuum, mop, both at once, or "then" - vacuumed, then mopped ("then" on a
 *  vacuum with no mode of its own for it: two passes - each room's mop pass
 *  joins the end of the queue as its vacuum pass goes out). MIRRORED: robot.py */
export type CleanMode = "vacuum" | "mop" | "both" | "then";
export const CLEAN_MODES: readonly CleanMode[] = ["vacuum", "mop", "both", "then"];
export const DEFAULT_CLEAN_MODE: CleanMode = "both";
/** the vacuum's states it can change its clean mode in (a job's mode is the job's) */
export const AT_REST = ["docked", "idle"];

function modeKind(option: string): CleanMode | undefined {
  const low = option.toLowerCase();
  const v = low.includes("vacuum") || low.includes("vac") || low.includes("sweep");
  const m = low.includes("mop");
  if (v && m) return low.includes(" then ") || low.includes("after") || low.includes("->") || low.includes("→") ? "then" : "both";
  return v ? "vacuum" : m ? "mop" : undefined;
}

/** The vacuum's clean-mode option for vacuum / mop / both / then, by the
 *  words in it - the plain one first (the shortest). Both where the vacuum
 *  can't do both at once: vacuum only. Then: only the vacuum's own.
 *  MIRRORED: robot.py mode_option */
export function modeOption(options: readonly string[], mode: CleanMode): string | undefined {
  let best: string | undefined;
  for (const o of options) if (modeKind(o) === mode && (best === undefined || o.length < best.length)) best = o;
  return best ?? (mode === "both" ? modeOption(options, "vacuum") : undefined);
}

/** The ways this vacuum can clean the queue (its clean-mode options); empty:
 *  no choice to offer. MIRRORED: robot.py clean_modes */
export function cleanModes(options: readonly string[]): CleanMode[] {
  const kinds = new Set(options.map(modeKind));
  const out = (["vacuum", "mop", "both"] as CleanMode[]).filter((m) => kinds.has(m));
  if (kinds.has("then") || (kinds.has("vacuum") && kinds.has("mop"))) out.push("then");
  return out;
}

export interface QueueStep {
  action: "clean" | "resume" | "pause" | "dock";
  area?: string;
  mode: CleanMode;
}

const step = (action: QueueStep["action"], area?: string, mode: CleanMode = DEFAULT_CLEAN_MODE): QueueStep =>
  area === undefined ? { action, mode } : { action, area, mode };

/** The queue's state as kept (the house data in a Google home). */
export interface QueueState {
  queue: string[];
  current: string | null;
  error_since: number | null;
  taken_over: boolean;
  gen: number;
  sends: number;
  mode: CleanMode;
  two_pass: boolean;
  vacuumed: string[];
  current_mode: CleanMode | null;
  waiting: boolean;
}

export class RoomQueue implements QueueState {
  queue: string[];
  current: string | null;
  error_since: number | null;
  taken_over: boolean;
  gen: number;
  sends: number;
  mode: CleanMode;
  two_pass: boolean;
  vacuumed: string[];
  current_mode: CleanMode | null;
  waiting: boolean;
  /** the room that just finished cleanly (set by onState - for RoomTimes) */
  finished: string | null = null;

  constructor(s: Partial<QueueState> = {}) {
    this.queue = [...(s.queue ?? [])];
    this.current = s.current ?? null;
    this.error_since = s.error_since ?? null;
    this.taken_over = s.taken_over ?? false;
    this.gen = s.gen ?? 0;
    this.sends = s.sends ?? 0;
    this.mode = CLEAN_MODES.includes(s.mode as CleanMode) ? (s.mode as CleanMode) : DEFAULT_CLEAN_MODE;
    this.two_pass = s.two_pass ?? false;
    this.vacuumed = [...(s.vacuumed ?? [])];
    this.current_mode = s.current_mode ?? null;
    this.waiting = s.waiting ?? false;
  }

  state(): QueueState {
    return {
      queue: [...this.queue],
      current: this.current,
      error_since: this.error_since,
      taken_over: this.taken_over,
      gen: this.gen,
      sends: this.sends,
      mode: this.mode,
      two_pass: this.two_pass,
      vacuumed: [...this.vacuumed],
      current_mode: this.current_mode,
      waiting: this.waiting,
    };
  }

  /** How `area` is cleaned when it goes out next. */
  stepMode(area: string): CleanMode {
    if (this.mode === "then" && this.two_pass) return this.vacuumed.includes(area) ? "mop" : "vacuum";
    return this.mode;
  }

  cleanStep(area: string): QueueStep {
    return step("clean", area, this.stepMode(area));
  }

  /** A new way to clean, from the next room on. Leaving two passes: the mop
   *  passes left wait no more - with vacuum only, those rooms are done. */
  setMode(mode: string, twoPass = false): void {
    if (!CLEAN_MODES.includes(mode as CleanMode)) return;
    const two = mode === "then" && twoPass;
    if (!two && this.vacuumed.length) {
      if (mode === "vacuum") this.queue = this.queue.filter((a) => !this.vacuumed.includes(a));
      this.vacuumed = [];
    }
    this.mode = mode as CleanMode;
    this.two_pass = two;
  }

  add(area: string): void {
    if (area === this.current) return;
    this.queue = [...this.queue.filter((a) => a !== area), area];
  }

  remove(area: string): void {
    this.queue = this.queue.filter((a) => a !== area);
    this.vacuumed = this.vacuumed.filter((a) => a !== area);
  }

  move(area: string, index: number): void {
    if (!this.queue.includes(area)) return;
    const rest = this.queue.filter((a) => a !== area);
    const k = Math.max(0, Math.min(rest.length, index));
    this.queue = [...rest.slice(0, k), area, ...rest.slice(k)];
  }

  start(vacuumState: string | null | undefined, alert: Alert, manual = true): QueueStep | null {
    const vs = (vacuumState ?? "").toLowerCase();
    if (vs === "paused") return step("resume");
    if (alert !== "none" && this.current) return step("clean", this.current, this.current_mode ?? this.stepMode(this.current)); // try that room again
    if (vs === "cleaning") return null;
    if ((manual || !this.current) && this.queue.length) {
      this.waiting = false;
      return this.cleanStep(this.queue[0]);
    }
    return null;
  }

  /** The room went out (cleaned `mode`): it's the room in progress now. Two
   *  passes: a vacuum pass puts its mop pass at the end. */
  sent(area: string, mode: CleanMode | null = null): void {
    this.current = area;
    this.current_mode = mode;
    this.waiting = false;
    this.queue = this.queue.filter((a) => a !== area);
    this.sends += 1;
    if (this.mode === "then" && this.two_pass) {
      if (mode === "vacuum") {
        this.vacuumed = [...this.vacuumed.filter((a) => a !== area), area];
        this.queue.push(area);
      } else if (mode === "mop") this.vacuumed = this.vacuumed.filter((a) => a !== area);
    }
  }

  stamp(): [number, number] {
    return [this.gen, this.sends];
  }

  clear(): void {
    this.queue = [];
    this.vacuumed = [];
    this.waiting = false;
  }

  skip(): QueueStep {
    return step("dock");
  }

  letGo(): void {
    this.queue = [];
    this.current = null;
    this.current_mode = null;
    this.vacuumed = [];
    this.waiting = false;
    this.error_since = null;
    this.taken_over = true;
    this.gen += 1;
  }

  stopAndClear(): QueueStep {
    this.queue = [];
    this.current = null;
    this.current_mode = null;
    this.vacuumed = [];
    this.waiting = false;
    this.error_since = null;
    this.gen += 1;
    return step("dock");
  }

  onState(before: string | null | undefined, after: string | null | undefined, alert: Alert, ours = false, idleStops = false): QueueStep | null {
    const b = (before ?? "").toLowerCase();
    const a = (after ?? "").toLowerCase();
    this.finished = null;
    if (a === "docked") this.taken_over = false;
    if (!this.current) return null;
    if (idleStops && a === "idle" && (b === "cleaning" || b === "paused") && alert === "none" && !ours) {
      this.letGo();
      return null;
    }
    const ends = idleStops ? ["docked"] : ["docked", "idle"];
    const done = alert === "none" && ((a === "returning" && b !== "returning") || (b === "cleaning" && ends.includes(a)));
    if (!done) {
      if (this.waiting && AT_REST.includes(a) && !AT_REST.includes(b) && alert === "none" && this.queue.length) {
        this.waiting = false; // at rest now: the room in its other mode goes out
        return this.cleanStep(this.queue[0]);
      }
      return null;
    }
    this.finished = this.current;
    if (this.queue.length) {
      const next = this.cleanStep(this.queue[0]);
      if (this.current_mode && next.mode !== this.current_mode && !AT_REST.includes(a)) {
        this.waiting = true; // (another clean mode: once it's at rest)
        return null;
      }
      return next;
    }
    this.current = null;
    this.current_mode = null;
    return null;
  }

  /** True = 12 h unresolved: give up (the queue is cleared here). */
  onAlert(alert: Alert, now: number): boolean {
    if (alert === "none" || !this.current) {
      this.error_since = null;
      return false;
    }
    if (this.error_since === null) this.error_since = now;
    if (now - this.error_since >= QUEUE_GIVE_UP_S) {
      this.queue = [];
      this.current = null;
      this.current_mode = null;
      this.vacuumed = [];
      this.waiting = false;
      this.error_since = null;
      return true;
    }
    return false;
  }
}

// ---- room times: the queue's own estimates ------------------------------------
// The rules are robot.py's (RoomTimes - its comment tells why).
// MIRRORED: robot.py RoomTimes - a change here must be made there too.

export const ROOM_TIMES_KEPT = 5;
export const ROOM_TIME_MIN_S = 60;
export const ROOM_TIME_MAX_S = 4 * 3600;

export interface RoomRun {
  area: string;
  mode: string;
  start: number;
  paused_s: number;
  paused_at: number | null;
  spoiled: boolean;
}

/** The times as kept (the robot sensor's `room_times`; the house data in a Google home). */
export interface RoomTimesState {
  times: Record<string, number[]>;
  run: RoomRun | null;
}

export const roomKey = (area: string, mode: string | null | undefined): string => `${area}|${mode || DEFAULT_CLEAN_MODE}`;

export class RoomTimes {
  times: Record<string, number[]> = {};
  run: RoomRun | null = null;

  constructor(s?: Partial<RoomTimesState> | null) {
    for (const [k, v] of Object.entries(s?.times ?? {}))
      if (Array.isArray(v)) this.times[k] = v.filter((x) => typeof x === "number").slice(-ROOM_TIMES_KEPT);
    const r = s?.run;
    if (r && typeof r.area === "string" && typeof r.start === "number")
      this.run = {
        area: r.area,
        mode: String(r.mode || DEFAULT_CLEAN_MODE),
        start: r.start,
        paused_s: Number(r.paused_s) || 0,
        paused_at: typeof r.paused_at === "number" ? r.paused_at : null,
        spoiled: r.spoiled === true,
      };
  }

  state(): RoomTimesState {
    const times: Record<string, number[]> = {};
    for (const [k, v] of Object.entries(this.times)) times[k] = [...v];
    return { times, run: this.run ? { ...this.run } : null };
  }

  /** A room went out: its clock starts (the same room again after an alert stays spoiled). */
  start(area: string, mode: string | null | undefined, now: number): void {
    const spoiled = !!(this.run && this.run.area === area && this.run.spoiled);
    this.run = { area, mode: mode || DEFAULT_CLEAN_MODE, start: now, paused_s: 0, paused_at: null, spoiled };
  }

  pause(now: number): void {
    if (this.run && this.run.paused_at === null) this.run.paused_at = now;
  }

  resume(now: number): void {
    if (this.run && this.run.paused_at !== null) {
      this.run.paused_s += Math.max(0, now - this.run.paused_at);
      this.run.paused_at = null;
    }
  }

  spoil(): void {
    if (this.run) this.run.spoiled = true;
  }

  drop(): void {
    this.run = null;
  }

  /** `area` finished cleanly: its time is kept (true) unless spoiled or too short / long. */
  finish(area: string, now: number): boolean {
    const r = this.run;
    if (!r || r.area !== area) return false;
    this.resume(now);
    this.run = null;
    const took = now - r.start - r.paused_s;
    if (r.spoiled || took < ROOM_TIME_MIN_S || took > ROOM_TIME_MAX_S) return false;
    const key = roomKey(area, r.mode);
    this.times[key] = [...(this.times[key] ?? []), Math.round(took)].slice(-ROOM_TIMES_KEPT);
    return true;
  }

  /** The estimate for `area` cleaned `mode`: the median of its kept times. */
  seconds(area: string, mode: string | null | undefined): number | null {
    const kept = [...(this.times[roomKey(area, mode)] ?? [])].sort((a, b) => a - b);
    const n = kept.length;
    if (!n) return null;
    return n % 2 ? kept[(n - 1) / 2] : (kept[n / 2 - 1] + kept[n / 2]) / 2;
  }

  /** When the room in progress should be done (unix seconds) - none without
   *  an estimate, while paused, or once that time has passed. */
  until(now: number): number | null {
    const r = this.run;
    if (!r || r.paused_at !== null) return null;
    const est = this.seconds(r.area, r.mode);
    if (est === null) return null;
    const end = r.start + r.paused_s + est;
    return end > now ? Math.round(end) : null;
  }

  /** Each waiting room's estimate in minutes (two passes: a room not vacuumed yet adds its mop pass). */
  queueMinutes(q: RoomQueue): (number | null)[] {
    return q.queue.map((area) => {
      const mode = q.stepMode(area);
      let secs = this.seconds(area, mode);
      if (secs !== null && q.mode === "then" && q.two_pass && mode === "vacuum") {
        const mop = this.seconds(area, "mop");
        secs = mop === null ? null : secs + mop;
      }
      return secs === null ? null : Math.max(1, Math.ceil(secs / 60));
    });
  }
}
