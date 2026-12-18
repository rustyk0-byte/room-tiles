// The report scrubber - the app's twin of the integration's report.py (a
// Google Home or Apple Home home has no Home Assistant to build its reports).
// MIRRORED: custom_components/room_tiles/report.py (scrub, summary,
// description_warnings, words, issue) - the same cases in
// tests/vectors/report.json (tests/test_report_vectors.py) run against both.
//
// An ALLOW-list: a report has a fixed layout (REPORT), every value a strict
// type, and anything not recognised is dropped. Every string is checked
// against what would tie it to the user or their home: addresses, ids,
// serials, times of day, and the home's own words. A dropped value is noted
// (path + why) - the check screen says what was left out.

import { PRESETS } from "./appliance-states";

type Json = unknown;
type Why = string;
type Leaf = (value: Json, secrets: ReadonlySet<string>) => [Json, Why];

// ---- what each value may be ----------------------------------------------------------

const ANSWERS = new Set(["running", "paused", "off", "error", "not_running", "done", "waiting", "door_open", "unknown", "needs_you", "nothing"]);
export const OUTCOMES = new Set(["works", "partly", "broken"]);
const FEATURE_ANSWERS = new Set(["works", "partly", "broken", "not_tried"]);
const KINDS = new Set(["model", "unknown_state", "recording", "problem", "bug", "idea", "question"]);
export const FEEDBACK = new Set(["bug", "idea", "question"]);
/** Send feedback with device data: the most devices one report takes (report.py MAX_PICKED) */
export const MAX_PICKED = 20;
const WHERE = new Set(["dashboard", "panel", "device", "other"]);
const CYCLE_FROM = new Set(["history", "window", "recorded"]);
const CYCLE_ENDS = new Set(["quiet", "stopped", "limit", "no_cycle", "history"]);
const EVENTS = new Set(["cycle_started", "ha_stopping", "ha_started", "ha_stopped_unclean", "room_tiles_reloaded", "stopped"]);
/** the smart home a report came from, when it isn't Home Assistant */
const SMART_HOMES = new Set(["google_home", "apple_home"]);

const MAX_STR = 64;
const MAX_LIST = 3000;
const MAX_DESCRIPTION = 2000;
const MAX_ATTRS = 40;
const MAX_ERROR = 300;

const IP4 = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const IP6 = /\b(?:[0-9a-f]{1,4}:){2,7}[0-9a-f]{0,4}\b/gi;
const MAC = /\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b|\b[0-9a-f]{12}\b/gi;
const EMAIL = /[^@\s]+@[^@\s]+\.[a-z]{2,}/gi;
const URL_ = /\b(?:https?|wss?|ftp|mqtt):\/\/|\bwww\./gi;
const UUID = /\b[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}\b/gi;
const LONG_HEX = /\b[0-9a-f]{16,}\b/gi;
const ENTITY_ID = /\b[a-z_]+\.[a-z0-9_]+\b/g;
const ISO_TIME = /\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}|\b\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm)?\b/gi;
const TOKENISH = /\b(?=(?:[a-z]*\d){4})(?=[a-z0-9]*[a-z])[a-z0-9]{10,}\b/gi;
const STATE = /^[\p{L}\p{N}\p{M}_ .:+\-/%°()#,]{1,64}$/u;
const KEY = /^[a-z][a-z0-9_]{0,39}$/;
const VERSION = /^[0-9][0-9A-Za-z.+\-_]{0,31}$/;
const DOMAIN = /^[a-z][a-z0-9_]{1,49}$/;
const ROLE = /^[a-z][a-z0-9_]{0,31}$/;
const BOARD = /^[a-z0-9][a-z0-9._-]{0,47}$/;
const SIZE = /^\d{2,5}x\d{2,5}$/;
const BUILD = /^[0-9a-f]{8}$/;
const CODE_AT = /^[\p{L}\p{N}\p{M}_.-]{1,60}\.m?js:\d{1,7}(?::\d{1,7})?$/u;
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f]/g;

const DENY_KEYS =
  /(name|friendly|entity_picture|picture|latitude|longitude|gps|location|address|zone|person|user|owner|account|email|phone|serial|mac|ip|host|url|link|token|password|secret|key|ssid|bssid|(^|_)id$|_ids?$|unique|device_id|config_entry|identifier|room|area|floor|home|label|title|description|message|note|text|comment)/i;

/** (a global pattern's test, from the start every time) */
const has = (re: RegExp, text: string) => ((re.lastIndex = 0), re.test(text));
/** (length in characters, as Python counts) */
const len = (text: string) => [...text].length;

function denyIn(text: string, secrets: Iterable<string>, version = false): Why {
  const low = text.toLowerCase();
  for (const word of secrets) if (word && low.includes(word)) return "a name or id from this home";
  const checks: [RegExp, string][] = [
    [URL_, "an address"],
    [EMAIL, "an email"],
    [UUID, "an id"],
    [MAC, "a hardware address"],
    [IP4, "an IP address"],
    [IP6, "an IP address"],
    [LONG_HEX, "an id"],
    [ISO_TIME, "a time of day"],
    [ENTITY_ID, "an entity id"],
  ];
  for (const [pattern, why] of checks) {
    if (version && (pattern === IP4 || pattern === IP6)) continue;
    if (has(pattern, text)) return why;
  }
  return "";
}

function string(
  value: Json,
  secrets: ReadonlySet<string>,
  { serials = true, shape, names = true, version = false }: { serials?: boolean; shape?: RegExp; names?: boolean; version?: boolean } = {},
): [Json, Why] {
  if (typeof value !== "string") return [null, "not text"];
  const text = value.trim();
  if (!text || len(text) > MAX_STR) return [null, "free text"];
  if (shape && !shape.test(text)) return [null, "not the expected form"];
  const why = denyIn(text, names ? secrets : [], version);
  if (why) return [null, why];
  if (serials && has(TOKENISH, text)) return [null, "a serial number"];
  return [text, ""];
}

function number(value: Json): [Json, Why] {
  if (typeof value !== "number" || !Number.isFinite(value)) return [null, "not a number"];
  if (Math.abs(value) >= 1e9 && Math.abs(value) < 1e14) return [null, "a time of day"];
  return [value, ""];
}

// ---- the leaf types ----------------------------------------------------------------------

const state: Leaf = (value, secrets) => {
  if (typeof value === "boolean" || value === null) return [value, ""];
  if (typeof value === "number") return number(value);
  if (Array.isArray(value)) {
    if (value.length > 64) return [null, "too long"];
    const out: Json[] = [];
    for (const item of value) {
      const [kept, why] = state(item, secrets);
      if (why || Array.isArray(item)) return [null, why || "nested"];
      out.push(kept);
    }
    return [out, ""];
  }
  return string(value, secrets, { shape: STATE });
};
const model: Leaf = (v, s) => string(v, s, { serials: false, shape: STATE, names: false });
const version: Leaf = (v, s) => string(v, s, { serials: false, shape: VERSION, names: false, version: true });
const domain: Leaf = (v, s) => string(v, s, { serials: false, shape: DOMAIN, names: false });
const role: Leaf = (v, s) => string(v, s, { serials: false, shape: ROLE });
const board: Leaf = (v, s) => string(v, s, { serials: false, shape: BOARD });

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const errorText: Leaf = (value, secrets) => {
  if (typeof value !== "string") return [null, "not text"];
  let text = [...value.replace(CONTROL, " ").trim()].slice(0, MAX_ERROR).join("");
  text = text.replace(/(?:https?|wss?):\/\/\S+/gi, "<url>");
  const masks: [RegExp, string][] = [
    [URL_, "<url>"],
    [EMAIL, "<email>"],
    [UUID, "<id>"],
    [MAC, "<id>"],
    [LONG_HEX, "<id>"],
    [ISO_TIME, "<time>"],
    [ENTITY_ID, "<entity>"],
  ];
  for (const [pattern, mask] of masks) text = text.replace(pattern, mask);
  for (const ip of [IP4, IP6]) text = text.replace(ip, "<ip>");
  for (const word of [...secrets].filter((w) => len(w) >= 3).sort((a, b) => len(b) - len(a)))
    text = text.replace(new RegExp(escape(word), "gi"), "<name>");
  return text ? [text, ""] : [null, "empty"];
};

const codeAt: Leaf = (v) => (typeof v === "string" && CODE_AT.test(v) ? [v, ""] : [null, "not a place in the code"]);

const OTHER_PRESETS = new Set(["iaqualink", "screenlogic", "omnilogic", "matter", "vacuum"]);
const preset: Leaf = (v) => (typeof v === "string" && (v in PRESETS || OTHER_PRESETS.has(v)) ? [v, ""] : [null, "not a preset"]);
const build: Leaf = (v) => (typeof v === "string" && BUILD.test(v) ? [v, ""] : [null, "not a build"]);
const amount: Leaf = (v) => {
  const [kept, why] = number(v);
  return why ? [null, why] : [kept, ""];
};
const size: Leaf = (v) => (typeof v === "string" && SIZE.test(v) ? [v, ""] : [null, "not a size"]);
const round1 = (x: number) => Math.round(x * 10) / 10;
const relTime: Leaf = (v) => {
  const [kept, why] = number(v);
  if (why) return [null, why];
  if ((kept as number) < 0 || (kept as number) > 400 * 86400) return [null, "not a time since the start"];
  return [round1(kept as number), ""];
};
const count: Leaf = (v) => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v < 1e7 ? [v, ""] : [null, "not a count"]);
const description: Leaf = (value) => {
  if (typeof value !== "string") return [null, "not text"];
  const text = [...value.replace(CONTROL, "").trim()].slice(0, MAX_DESCRIPTION).join("");
  return text ? [text, ""] : [null, "empty"];
};
const bool: Leaf = (v) => (typeof v === "boolean" ? [v, ""] : [null, "not yes / no"]);
const oneOf =
  (options: ReadonlySet<string>): Leaf =>
  (v) =>
    typeof v === "string" && options.has(v) ? [v, ""] : [null, "not one of the choices"];

/** A map whose keys are checked words (attributes, a checklist); its values
 *  another AnyKey: a map of such maps (a Google device's traits). */
class AnyKey {
  constructor(
    readonly value: Leaf | AnyKey,
    readonly maxItems = MAX_ATTRS,
  ) {}
}
type Spec = Leaf | AnyKey | Spec[] | { [key: string]: Spec };

// ---- the report layout (the allow-list) ------------------------------------------------

const STATE_ROW = { role, state, attributes: new AnyKey(state) };
// Send feedback - a bug or a question: the devices the user picked (never
// their names or ids): what the smart home says of each - Home Assistant: its
// state and attributes; a Google home: its traits, as Google reports them
const DEVICE_ROW = {
  domain,
  type: model, // (a Google device's type: "DimmableLight", "LaundryWasher"...)
  integration: { domain, version },
  device: { manufacturer: model, model, model_id: model, hw_version: version, sw_version: version },
  online: bool,
  state,
  attributes: new AnyKey(state),
  traits: new AnyKey(new AnyKey(state)),
};
const REPORT: Spec = {
  kind: oneOf(KINDS),
  room_tiles: version,
  home_assistant: version,
  smart_home: oneOf(SMART_HOMES),
  integration: { domain, version },
  device: { manufacturer: model, model, model_id: model, hw_version: version, sw_version: version },
  kind_of_device: oneOf(new Set(["washer", "dryer", "dishwasher", "pool", "vacuum"])),
  preset,
  layout: role,
  outcome: oneOf(OUTCOMES),
  checklist: new AnyKey(oneOf(FEATURE_ANSWERS)),
  states: [STATE_ROW],
  answers: [{ role, state, answer: oneOf(ANSWERS) }],
  recording: [{ t: relTime, ...STATE_ROW }],
  description,
  cycle: { from: oneOf(CYCLE_FROM), ended: oneOf(CYCLE_ENDS), trimmed: count },
  events: [{ t: relTime, event: oneOf(EVENTS) }],
  where: oneOf(WHERE),
  panel: {
    board,
    firmware: version,
    build,
    hand_built: bool,
    wifi_chip: version,
    online: bool,
    reset_reason: state,
    uptime_s: amount,
    restarts_24h: [{ ago_s: amount }],
    heap_free: amount,
    heap_block: amount,
    psram_free: amount,
    assets_kb: amount,
  },
  browser: { name: role, version, os: role, window: size },
  errors: [{ ago_s: amount, message: errorText, where: codeAt }],
  devices: [DEVICE_ROW],
  // Report all my answers (the Appliances page): one row per appliance / vacuum
  answered: [
    {
      kind_of_device: oneOf(new Set(["washer", "dryer", "dishwasher", "pool", "vacuum"])),
      preset,
      integration: { domain, version },
      device: { manufacturer: model, model, model_id: model, hw_version: version, sw_version: version },
      answers: [{ role, state, answer: oneOf(ANSWERS) }],
      states: [STATE_ROW],
    },
  ],
};

// ---- times: deltas from the report's earliest ---------------------------------------------

const ISO_FULL = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

function asEpoch(value: Json): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    if (value >= 1e9 && value < 1e11) return value;
    if (value >= 1e12 && value < 1e14) return value / 1000;
    return null;
  }
  if (typeof value !== "string") return null;
  const text = value.trim();
  const m = ISO_FULL.exec(text);
  if (!m) return null;
  // (as Python's fromisoformat: no zone = UTC)
  let iso = text.replace(" ", "T");
  if (m[1] && m[1] !== "Z" && !m[1].includes(":")) iso = iso.slice(0, -2) + ":" + iso.slice(-2);
  else if (!m[1] && iso.includes("T")) iso += "Z";
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms / 1000;
}

function times(value: Json, out: number[]): void {
  if (Array.isArray(value)) for (const item of value) times(item, out);
  else if (value && typeof value === "object") for (const item of Object.values(value)) times(item, out);
  else {
    const when = asEpoch(value);
    if (when !== null) out.push(when);
  }
}

function relative(value: Json, base: number, key?: string): Json {
  if (Array.isArray(value)) return value.map((v) => relative(v, base));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, relative(v, base, k)]));
  const when = asEpoch(value);
  if (when === null) return value;
  const delta = round1(when - base);
  if (key === "t") return delta;
  return `+${delta.toFixed(1).replace(/0+$/, "").replace(/\.$/, "")}s`;
}

const isMap = (v: Json): v is Record<string, Json> => !!v && typeof v === "object" && !Array.isArray(v);
const empty = (v: Json) => isMap(v) && Object.keys(v).length === 0;

function walk(value: Json, spec: Spec, path: string, secrets: ReadonlySet<string>, dropped: [string, string][]): [Json, boolean] {
  if (Array.isArray(spec)) {
    if (!Array.isArray(value)) return dropped.push([path, "not the expected form"]), [null, false];
    let items = value;
    if (items.length > MAX_LIST) {
      dropped.push([`${path}[${MAX_LIST}:]`, "too long"]);
      items = items.slice(0, MAX_LIST);
    }
    const out: Json[] = [];
    items.forEach((item, i) => {
      const [kept, ok] = walk(item, spec[0], `${path}[${i}]`, secrets, dropped);
      if (ok && !empty(kept)) out.push(kept);
    });
    return [out, true];
  }
  if (spec instanceof AnyKey) {
    if (!isMap(value)) return dropped.push([path, "not the expected form"]), [null, false];
    const out: Record<string, Json> = {};
    for (const [key, item] of Object.entries(value)) {
      const where = `${path}.${key}`;
      if (!KEY.test(key) || DENY_KEYS.test(key) || denyIn(key, secrets)) {
        dropped.push([where, "a name, place, id or time"]);
        continue;
      }
      if (Object.keys(out).length >= spec.maxItems) {
        dropped.push([where, "too many"]);
        continue;
      }
      if (spec.value instanceof AnyKey) {
        const [kept, ok] = walk(item, spec.value, where, secrets, dropped);
        if (ok && !empty(kept)) out[key] = kept;
        continue;
      }
      const [kept, why] = spec.value(item, secrets);
      if (why) {
        dropped.push([where, why]);
        continue;
      }
      out[key] = kept;
    }
    return [out, true];
  }
  if (typeof spec === "function") {
    const [kept, why] = spec(value, secrets);
    if (why) return dropped.push([path, why]), [null, false];
    return [kept, true];
  }
  if (!isMap(value)) return dropped.push([path, "not the expected form"]), [null, false];
  const out: Record<string, Json> = {};
  for (const [key, item] of Object.entries(value)) {
    const where = path ? `${path}.${key}` : key;
    const sub = Object.hasOwn(spec, key) ? spec[key] : undefined;
    if (!sub) {
      dropped.push([where, "not something reports send"]);
      continue;
    }
    const [kept, ok] = walk(item, sub, where, secrets, dropped);
    if (ok && !(sub instanceof AnyKey && empty(kept))) out[key] = kept;
  }
  return [out, true];
}

export interface Scrubbed {
  doc: Record<string, Json>;
  dropped: [string, string][];
}

/** `doc` as it may be sent: only the report layout's fields, every value
 *  checked; `secrets` (the home's words) never appear; every timestamp as its
 *  distance from the earliest. */
export function scrub(doc: Record<string, Json>, secrets: Iterable<string> = []): Scrubbed {
  const words = new Set([...secrets].filter((s) => typeof s === "string" && len(s.trim()) >= 3).map((s) => s.toLowerCase()));
  const found: number[] = [];
  times(doc, found);
  let d: Json = doc;
  if (found.length) d = relative(doc, Math.min(...found));
  const dropped: [string, string][] = [];
  const [kept] = walk(d, REPORT, "", words, dropped);
  return { doc: (kept as Record<string, Json>) ?? {}, dropped };
}

// ---- what's in it (the check screen) --------------------------------------------------------

/** What a scrubbed report holds, as wording keys (report.has.*). */
export function summary(doc: Record<string, any>): string[] {
  const out: string[] = [];
  const yes = (v: Json) => (Array.isArray(v) ? v.length > 0 : isMap(v) ? Object.keys(v).length > 0 : !!v);
  if (yes(doc.device)) out.push("report.has.device");
  if (yes(doc.integration)) out.push("report.has.integration");
  if (yes(doc.home_assistant)) out.push("report.has.versions");
  else if (yes(doc.room_tiles)) out.push("report.has.version");
  if (yes(doc.smart_home)) out.push("report.has.smart_home");
  if (yes(doc.states)) out.push("report.has.states");
  if (yes(doc.answers) || yes(doc.answered)) out.push("report.has.answers");
  if (yes(doc.recording)) out.push("report.has.recording");
  if ((doc.recording ?? []).some((r: any) => r?.role === "room_tiles")) out.push("report.has.shown");
  if ((doc.events ?? []).some((e: any) => String(e?.event ?? "").startsWith("ha_"))) out.push("report.has.restarts");
  if (yes(doc.checklist) || yes(doc.outcome)) out.push("report.has.checklist");
  if (yes(doc.description)) out.push("report.has.description");
  if (yes(doc.where)) out.push("report.has.where");
  if (yes(doc.panel)) out.push("report.has.panel");
  if (yes(doc.browser)) out.push("report.has.browser");
  if (yes(doc.errors)) out.push("report.has.errors");
  if (yes(doc.devices)) out.push("report.has.devices");
  return out;
}

// ---- the user's own words: what to point out -----------------------------------------------

const ADDRESS = /\b\d{1,6}\s+(?:[A-Za-z]+\s+){1,3}(?:st|street|ave|avenue|rd|road|dr|drive|ln|lane|blvd|boulevard|ct|court|way|pl|place)\b\.?/gi;
const PHONE = /(?<!\w)\+?\d[\d\s().-]{7,}\d\b/g;
const WARN: [RegExp, string][] = [
  [URL_, "address"],
  [EMAIL, "email"],
  [IP4, "address"],
  [MAC, "id"],
  [UUID, "id"],
  [LONG_HEX, "id"],
  [ADDRESS, "address"],
  [PHONE, "phone"],
  [ISO_TIME, "time"],
  [TOKENISH, "id"],
];

/** What in the user's own words looks like it ties the report to them - in
 *  the order written; pointed out, never removed for them. */
export function descriptionWarnings(text: string, secrets: Iterable<string>): { text: string; why: string }[] {
  if (!text) return [];
  const found: [number, number, string][] = [];
  const low = text.toLowerCase();
  const words = [...new Set([...secrets].filter((s) => typeof s === "string" && len(s.trim()) >= 3).map((s) => s.toLowerCase()))];
  for (const word of words.sort((a, b) => len(b) - len(a)))
    for (const m of low.matchAll(new RegExp(`(?<![a-z0-9])${escape(word)}(?![a-z0-9])`, "g"))) found.push([m.index!, m.index! + m[0].length, "name"]);
  for (const [pattern, why] of WARN) {
    for (const m of text.matchAll(new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : pattern.flags + "g"))) {
      const piece = m[0];
      if (why === "phone" && ((piece.match(/\d/g) ?? []).length < 7 || /^[\d.]+$/.test(piece))) continue;
      found.push([m.index!, m.index! + piece.length, why]);
    }
  }
  found.sort((a, b) => a[0] - b[0] || b[1] - b[0] - (a[1] - a[0]));
  const out: { text: string; why: string }[] = [];
  const seen = new Set<string>();
  let end = -1;
  for (const [a, b, why] of found) {
    if (a < end) continue;
    end = b;
    const piece = text.slice(a, b).trim();
    if (piece && !seen.has(piece.toLowerCase())) {
      seen.add(piece.toLowerCase());
      out.push({ text: piece, why });
    }
  }
  return out;
}

// ---- the home's own words --------------------------------------------------------------------

/** words in many names that are also device words / states (never the home's own) */
export const COMMON_WORDS: ReadonlySet<string> = new Set(
  (
    "room office kitchen bedroom bathroom living dining garage laundry basement attic hall hallway porch patio yard front back " +
    "upstairs downstairs main light lights lamp switch sensor door window lock fan pool spa washer dryer dishwasher vacuum status " +
    "state power energy temperature humidity time remaining cycle mode program running done idle home away open closed level " +
    "battery water heater pump filter clean cleaning docked error none unknown unavailable true false left right outside inside panel tiles"
  ).split(" "),
);

/** A name and its parts ("Jamie's Office" -> "jamie's office", "jamie"):
 *  any of them in a value means it isn't sent. */
export function words(text: string | null | undefined): Set<string> {
  const out = new Set<string>();
  if (!text) return out;
  const low = text.trim().toLowerCase();
  if (len(low) >= 3) out.add(low);
  for (const part of low.split(/[\s_.\-'’()]+/)) if (len(part) >= 4 && !COMMON_WORDS.has(part)) out.add(part);
  return out;
}

/** Everything that would tie a report to a home with no Home Assistant (the
 *  app's twin of report.py secrets_from_hass): the names it was given (the
 *  home, rooms, devices, the house's own areas, tiles and appliances), its
 *  ids, entity ids - and an entity's object id when it has several parts or
 *  digits ("edith_dryer_status"; a single word - "speed" - would drop real
 *  states). */
export function homeSecrets(home: { names: (string | null | undefined)[]; ids: string[]; entities: string[] }): Set<string> {
  const out = new Set<string>();
  for (const name of home.names) for (const w of words(name)) out.add(w);
  for (const id of home.ids) out.add(id.toLowerCase());
  for (const entity of home.entities) {
    out.add(entity.toLowerCase());
    const obj = entity.split(".").slice(1).join(".").toLowerCase();
    if (obj.includes("_") || /\d/.test(obj)) out.add(obj);
  }
  return new Set([...out].filter((w) => len(w) >= 3 && !COMMON_WORDS.has(w)));
}

// ---- the GitHub issue --------------------------------------------------------------------------

export const ISSUES_NEW = "https://github.com/rustyk0-byte/room-tiles/issues/new";
const KIND_TITLE: Record<string, string> = {
  model: "Model report",
  unknown_state: "Unknown state",
  recording: "Recorded cycle",
  problem: "Problem",
  bug: "Bug",
  idea: "Idea",
  question: "Question",
  test: "Test report",
};
const TEMPLATE: Record<string, string> = {
  model: "model.yml",
  unknown_state: "unknown_state.yml",
  problem: "problem.yml",
  bug: "bug.yml",
  idea: "idea.yml",
  question: "question.yml",
};
const FORM_FIELD = "report";
const OUTCOME_TITLE: Record<string, string> = { works: "works", partly: "partly works", broken: "doesn't work" };
const WORDS_HEAD: Record<string, string> = {
  model: "**Notes** (in the sender's own words):",
  problem: "**What went wrong** (in the sender's own words):",
  bug: "**What happened** (in the sender's own words):",
  idea: "**The idea** (in the sender's own words):",
  question: "**The question** (in the sender's own words):",
};
const TITLE_WORDS = 60;

/** (Python's json.dumps: ", " and ": " between items, `indent` as it does) */
function dumps(value: Json, indent?: number, depth = 0): string {
  if (Array.isArray(value) || isMap(value)) {
    const items = Array.isArray(value) ? value.map((v) => dumps(v, indent, depth + 1)) : Object.entries(value).map(([k, v]) => `${JSON.stringify(k)}: ${dumps(v, indent, depth + 1)}`);
    const [open, close] = Array.isArray(value) ? ["[", "]"] : ["{", "}"];
    if (!items.length) return open + close;
    if (indent === undefined) return open + items.join(", ") + close;
    const pad = " ".repeat(indent * (depth + 1));
    return `${open}\n${pad}${items.join(`,\n${pad}`)}\n${" ".repeat(indent * depth)}${close}`;
  }
  return JSON.stringify(value) ?? "null";
}

function pretty(doc: Record<string, Json>): string {
  const items = Object.entries(doc);
  const lines = ["{"];
  items.forEach(([key, value], i) => {
    const comma = i < items.length - 1 ? "," : "";
    if (Array.isArray(value) && value.length && value.every(isMap)) {
      lines.push(`  ${JSON.stringify(key)}: [`);
      value.forEach((row, j) => lines.push("    " + dumps(row) + (j < value.length - 1 ? "," : "")));
      lines.push("  ]" + comma);
    } else {
      lines.push(`  ${JSON.stringify(key)}: ${dumps(value, 2).replace(/\n/g, "\n  ")}${comma}`);
    }
  });
  lines.push("}");
  return lines.join("\n");
}

/** (Python's str.splitlines for what a description can hold) */
function splitLines(text: string): string[] {
  const out = text.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/);
  if (out.length > 1 && out[out.length - 1] === "") out.pop();
  return text ? out : [];
}

function firstWords(text: string): string {
  const line = splitLines(text)
    .map((l) => l.trim())
    .find((l) => l) ?? "";
  const chars = [...line];
  if (chars.length <= TITLE_WORDS) return line;
  const head = chars.slice(0, TITLE_WORDS).join("");
  const cut = head.includes(" ") ? head.slice(0, head.lastIndexOf(" ")) || head : head;
  return cut.replace(/[,.;:-]+$/, "") + "…";
}

export interface Issue {
  title: string;
  body: string;
  url: string;
  template?: string;
  field?: string;
}

/** The issue for a scrubbed report: title, body (the user's words quoted,
 *  then the report as JSON), and its issue form. */
export function issue(doc: Record<string, any>, kind: string): Issue {
  const said = String(doc.description || "");
  let title: string;
  if (FEEDBACK.has(kind)) title = said ? `${KIND_TITLE[kind]}: ${firstWords(said)}` : KIND_TITLE[kind];
  else {
    const device = doc.device || {};
    const what = [device.manufacturer, device.model].filter((v) => v).join(" ") || doc.kind_of_device || "Room Tiles";
    const how = kind === "model" ? OUTCOME_TITLE[String(doc.outcome)] : undefined;
    title = `${KIND_TITLE[kind] ?? "Report"}${how ? ` (${how})` : ""}: ${what}`;
    const answered: any[] = Array.isArray(doc.answered) ? doc.answered : [];
    if (answered.length) {
      // (Report all my answers)
      const n = answered.reduce((sum, r) => sum + (Array.isArray(r.answers) ? r.answers.length : 0), 0);
      title = `Unknown states: ${n} answer${n !== 1 ? "s" : ""} for ${answered.length} device${answered.length !== 1 ? "s" : ""}`;
    }
  }
  const data = Object.fromEntries(Object.entries(doc).filter(([k]) => k !== "description"));
  let head = "";
  if (said) {
    const quoted = splitLines(said)
      .map((line) => (line ? "> " + line : ">"))
      .join("\n");
    head = (WORDS_HEAD[kind] ?? WORDS_HEAD.problem) + "\n\n" + quoted + "\n\n";
  }
  const body =
    head +
    "Sent from Room Tiles. Scrubbed before it was shown: no names, " +
    "addresses, serial numbers or times of day - times are seconds from the start.\n\n" +
    "```json\n" +
    pretty(data) +
    "\n```\n";
  const out: Issue = { title, body, url: ISSUES_NEW };
  if (TEMPLATE[kind]) Object.assign(out, { template: TEMPLATE[kind], field: FORM_FIELD });
  return out;
}

// ---- a report as the check screen shows it (HA: websocket.py ws_report_preview) ------------------

export interface Preview {
  report: Record<string, Json>;
  summary: string[];
  dropped: { path: string; why: string }[];
  issue: Issue;
  warnings: { text: string; why: string }[];
}

/** Send feedback (a bug, an idea, a question) from a home with no Home
 *  Assistant: the draft scrubbed with this home's words, Room Tiles' version
 *  and the smart home added. */
export function feedbackPreview(kind: string, draft: Record<string, Json>, secrets: Iterable<string>, extra: Record<string, Json>): Preview {
  // (an ESP32 panel: HA's to describe; the devices picked: described by the caller, as `devices`)
  const { panel_device: _panel, devices_picked: _picked, ...rest } = draft;
  const all = [...secrets];
  const done = scrub({ ...rest, kind, ...extra }, all);
  return {
    report: done.doc,
    summary: summary(done.doc),
    dropped: done.dropped.map(([path, why]) => ({ path, why })),
    issue: issue(done.doc, kind),
    warnings: descriptionWarnings(String(done.doc.description || ""), all),
  };
}
