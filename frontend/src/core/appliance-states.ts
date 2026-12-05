// MIRRORED: custom_components/room_tiles/appliance.py (classify, known,
// status_word, minutes_left) - a change here must be made there too. Both are
// checked against the same cases: tests/vectors/appliance_states.json
// (written by tests/test_appliance_vectors.py, read by appliance-states.test.ts).
//
// The appliance READING rules: what one raw state of a washer / dryer /
// dishwasher means right now - its phase, its status words, the time left -
// from the brand presets (custom_components/room_tiles/appliance_presets.json,
// the same file the integration reads). No memory: what a smart home with
// nothing running all the time can show ("live" appliances: Google Home).
// Home Assistant shows more (Done until unloaded, Waiting for the dryer, smart
// plugs): that needs memory, so it's the integration's (appliance_unit.py) -
// the dashboard there only reads its sensors.
//
// No DOM, no HA: words come out as words (words.ts puts them in a language).

import shared from "../../../custom_components/room_tiles/appliance_presets.json";
import enWording from "../../../custom_components/room_tiles/wording/en.json";

export type ApplianceType = "washer" | "dryer" | "dishwasher";
/** idle, washing, drying, paused, error, done, waiting, door_open */
export type Phase = string;
/** "text" | {k: token, p?: {...}} | {min: n} | [word, ...] (words.ts) */
export type Word = string | { k: string; p?: Record<string, Word> } | { min: number } | Word[];

/** How one brand's appliance reports itself (appliance.py Preset: the fields
 *  are described there). Raw states compare lower-case. */
export interface Preset {
  id: string;
  name: string;
  appliance: ApplianceType;
  off: ReadonlySet<string>;
  phases: Readonly<Record<string, string>>;
  paused: ReadonlySet<string>;
  error: ReadonlySet<string>;
  no_time: ReadonlySet<string>;
  time: string;
  duration_unit: string;
  countdown_must_move: boolean;
  phase_estimates: Readonly<Record<string, number>>;
  labels: Readonly<Record<string, string>>;
  verified: boolean;
  confirmed_models: readonly string[];
  hold: ReadonlySet<string>;
  power: boolean;
  running: ReadonlySet<string>;
}

export const RUNNING: ReadonlySet<Phase> = new Set(["washing", "drying", "paused"]);
/** raw states that always mean "not running" */
export const OFF_ALWAYS: ReadonlySet<string> = new Set(shared.always.off);
/** raw states that mean "no news": keep what was shown */
export const HOLD: ReadonlySet<string> = new Set(shared.always.hold);

type PresetFile = Record<string, unknown> & { id: string; name: string; appliance: string };
const SETS = ["off", "paused", "error", "no_time", "hold", "running"] as const;

function preset(d: PresetFile): Preset {
  const v = { ...shared.defaults, ...d } as Record<string, unknown>;
  const set = (k: string) => new Set((v[k] as string[] | undefined) ?? []);
  return {
    id: d.id,
    name: d.name,
    appliance: d.appliance as ApplianceType,
    ...(Object.fromEntries(SETS.map((k) => [k, set(k)])) as unknown as Pick<Preset, (typeof SETS)[number]>),
    phases: (v.phases as Record<string, string>) ?? {},
    time: v.time as string,
    duration_unit: v.duration_unit as string,
    countdown_must_move: v.countdown_must_move === true,
    phase_estimates: (v.phase_estimates as Record<string, number>) ?? {},
    labels: (v.labels as Record<string, string>) ?? {},
    verified: v.verified === true,
    confirmed_models: (v.confirmed_models as string[]) ?? [],
    power: v.power === true,
  };
}

/** The brand presets by id (appliance_presets.json). */
export const PRESETS: Readonly<Record<string, Preset>> = Object.fromEntries(
  shared.groups.flatMap((g) => g.presets.map((d) => [d.id, preset(d as PresetFile)])),
);

const clean = (raw: string | null | undefined) => (raw ?? "").trim().toLowerCase();

function defaultRunning(appliance: string): Phase {
  return appliance === "dryer" ? "drying" : "washing";
}

/** A raw state -> "off", a running phase, "error" - or null for "no news".
 *  `overrides`: the user's own answers (raw lower-case -> phase / "off"). */
export function classify(p: Preset, raw: string | null | undefined, overrides?: Record<string, string>): string | null {
  const r = clean(raw);
  if (HOLD.has(r) || p.hold.has(r)) return null;
  if (overrides && r in overrides) return overrides[r];
  if (OFF_ALWAYS.has(r) || p.off.has(r)) return "off";
  if (p.error.has(r)) return "error";
  if (p.paused.has(r)) return "paused";
  return p.phases[r] ?? defaultRunning(p.appliance);
}

/** Does the preset (or the user's own answers) know this raw state? */
export function known(p: Preset, raw: string | null | undefined, overrides?: Record<string, string>): boolean {
  if (p.power) return true;
  const r = clean(raw);
  return (
    HOLD.has(r) ||
    OFF_ALWAYS.has(r) ||
    [p.off, p.error, p.paused, p.no_time, p.running, p.hold].some((s) => s.has(r)) ||
    r in p.phases ||
    r in p.labels ||
    !!(overrides && r in overrides)
  );
}

/** "main wash" / "rinse_hold" -> "Main wash" / "Rinse hold"; already
 *  capitalised text ("Main Wash") stays as it is. */
export function nice(raw: string): string {
  const t = raw.replace(/_/g, " ").trim();
  return t.slice(0, 1).toUpperCase() + t.slice(1);
}

const STEP_WORDS: Readonly<Record<string, string>> = (enWording as { strings: Record<string, string> }).strings;

/** The unit's status line as a word (words.ts: each display's language). */
export function statusWord(p: Preset, phase: Phase, raw: string | null | undefined, drawer = false): Word {
  if (phase === "door_open") return { k: drawer ? "appliance.drawer_open" : "appliance.door_open" };
  if (phase === "done") return { k: p.appliance === "dishwasher" ? "appliance.clean" : "appliance.done" };
  if (phase === "waiting") return { k: "appliance.switch_over" };
  if (phase === "paused") return { k: "appliance.paused" };
  if (phase === "error") return { k: "appliance.error" };
  if (RUNNING.has(phase) && raw) {
    const r = raw.trim();
    // a cycle step: the preset's label, or the raw state itself, as a "step.*"
    // token when the wording knows it; else the brand's own wording as it comes
    const step = p.labels[r.toLowerCase()] || r.toLowerCase().replace(/ /g, "_");
    return `step.${step}` in STEP_WORDS ? { k: `step.${step}` } : nice(r);
  }
  return "";
}

const UNIT_MIN: Readonly<Record<string, number>> = { d: 1440, h: 60, min: 1, s: 1 / 60 };
// what Python's datetime.fromisoformat / float() take (anything else: no time)
const ISO = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?(Z|[+-]\d{2}:\d{2})?$/;
const NUMBER = /^\s*[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?\s*$/;

function parseTime(value: string): number | null {
  const m = ISO.exec(value);
  if (!m) return null;
  // (no zone: the clock's own - UTC, as HA's)
  const ms = Date.parse(m[1] ? value.replace(" ", "T") : `${value.replace(" ", "T")}${value.length > 10 ? "" : "T00:00"}Z`);
  return Number.isNaN(ms) ? null : ms;
}

/** Minutes left while running, or null when unknown / misleading. `value`:
 *  the time-left entity's state (a finish timestamp or a duration, by the
 *  preset's `time`), `unit` its unit_of_measurement; `valueChanged` /
 *  `rawChanged`: when the value / the raw state last changed. */
export function minutesLeft(
  p: Preset,
  phase: Phase,
  raw: string | null | undefined,
  value: string | null | undefined,
  unit: string | null | undefined,
  now: Date,
  valueChanged?: Date | null,
  rawChanged?: Date | null,
): number | null {
  if (phase !== "washing" && phase !== "drying") return null;
  const r = clean(raw);
  if (p.no_time.has(r)) return null;
  let m: number | null = null;
  if (p.time === "finish") {
    const ts = value == null ? null : parseTime(String(value));
    if (ts !== null) m = Math.ceil((ts - now.getTime()) / 1000 / 60);
  } else {
    const v = value != null && NUMBER.test(String(value)) ? Number(String(value).trim()) : null;
    if (v !== null) {
      m = Math.ceil(v * (UNIT_MIN[unit || p.duration_unit] ?? 1));
      if (p.countdown_must_move && !(m > 3 && valueChanged != null && (now.getTime() - valueChanged.getTime()) / 1000 <= 180)) m = null;
    }
    if (m === null && r in p.phase_estimates && rawChanged != null)
      m = Math.ceil(((rawChanged.getTime() - now.getTime()) / 1000 + p.phase_estimates[r] * 60) / 60);
  }
  return m !== null && m > 0 ? m : null;
}

/** "live" appliances (a smart home with no memory - host.ts features): what
 *  the unit is doing right now - idle, a running phase, paused, error; null:
 *  no news (keep what's shown). Never done / waiting: those need memory. */
export function livePhase(p: Preset, raw: string | null | undefined): Phase | null {
  const got = classify(p, raw);
  return got === null ? null : got === "off" ? "idle" : got;
}
