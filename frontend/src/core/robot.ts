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

/** The panels' vacuum tile text: "class|status|current|queue" (MIRRORED:
 *  rules.ts vacuumStatus, firmware board_kinds.cpp + map_queue.cpp). */
export function tileText(cls: string, status: string, current = "", queue: readonly string[] = []): string {
  return `${cls}|${status}|${current}|${queue.join(",")}`;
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

export type CleanMode = "vacuum" | "mop" | "both";
export const DEFAULT_CLEAN_MODE: CleanMode = "both";

/** The vacuum's clean-mode option for vacuum / mop / both, by the words in
 *  it - the plain one first (the shortest). Both where the vacuum can't do
 *  both at once: vacuum only. MIRRORED: robot.py mode_option */
export function modeOption(options: readonly string[], mode: CleanMode): string | undefined {
  const kind = (o: string): CleanMode | undefined => {
    const low = o.toLowerCase();
    const v = low.includes("vacuum") || low.includes("vac") || low.includes("sweep");
    const m = low.includes("mop");
    return v && m ? "both" : v ? "vacuum" : m ? "mop" : undefined;
  };
  let best: string | undefined;
  for (const o of options) if (kind(o) === mode && (best === undefined || o.length < best.length)) best = o;
  return best ?? (mode === "both" ? modeOption(options, "vacuum") : undefined);
}

export interface QueueStep {
  action: "clean" | "resume" | "pause" | "dock";
  area?: string;
  mode?: CleanMode;
}

const step = (action: QueueStep["action"], area?: string): QueueStep => (area === undefined ? { action } : { action, area, mode: DEFAULT_CLEAN_MODE });

/** The queue's state as kept (the house data in a Google home). */
export interface QueueState {
  queue: string[];
  current: string | null;
  error_since: number | null;
  taken_over: boolean;
  gen: number;
  sends: number;
}

export class RoomQueue implements QueueState {
  queue: string[];
  current: string | null;
  error_since: number | null;
  taken_over: boolean;
  gen: number;
  sends: number;

  constructor(s: Partial<QueueState> = {}) {
    this.queue = [...(s.queue ?? [])];
    this.current = s.current ?? null;
    this.error_since = s.error_since ?? null;
    this.taken_over = s.taken_over ?? false;
    this.gen = s.gen ?? 0;
    this.sends = s.sends ?? 0;
  }

  state(): QueueState {
    return { queue: [...this.queue], current: this.current, error_since: this.error_since, taken_over: this.taken_over, gen: this.gen, sends: this.sends };
  }

  add(area: string): void {
    if (area === this.current) return;
    this.queue = [...this.queue.filter((a) => a !== area), area];
  }

  remove(area: string): void {
    this.queue = this.queue.filter((a) => a !== area);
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
    if (alert !== "none" && this.current) return step("clean", this.current); // try that room again
    if (vs === "cleaning") return null;
    if ((manual || !this.current) && this.queue.length) return step("clean", this.queue[0]);
    return null;
  }

  /** The room went out: it's the room in progress now. */
  sent(area: string): void {
    this.current = area;
    this.queue = this.queue.filter((a) => a !== area);
    this.sends += 1;
  }

  stamp(): [number, number] {
    return [this.gen, this.sends];
  }

  clear(): void {
    this.queue = [];
  }

  skip(): QueueStep {
    return step("dock");
  }

  letGo(): void {
    this.queue = [];
    this.current = null;
    this.error_since = null;
    this.taken_over = true;
    this.gen += 1;
  }

  stopAndClear(): QueueStep {
    this.queue = [];
    this.current = null;
    this.error_since = null;
    this.gen += 1;
    return step("dock");
  }

  onState(before: string | null | undefined, after: string | null | undefined, alert: Alert, ours = false, idleStops = false): QueueStep | null {
    const b = (before ?? "").toLowerCase();
    const a = (after ?? "").toLowerCase();
    if (a === "docked") this.taken_over = false;
    if (!this.current) return null;
    if (idleStops && a === "idle" && (b === "cleaning" || b === "paused") && alert === "none" && !ours) {
      this.letGo();
      return null;
    }
    const ends = idleStops ? ["docked"] : ["docked", "idle"];
    const done = alert === "none" && ((a === "returning" && b !== "returning") || (b === "cleaning" && ends.includes(a)));
    if (!done) return null;
    if (this.queue.length) return step("clean", this.queue[0]);
    this.current = null;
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
      this.error_since = null;
      return true;
    }
    return false;
  }
}
