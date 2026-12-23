// A Google home as the `hass` the dashboard reads (types.ts HomeAssistant) -
// the porting plan's "a source that acts like HA": the dashboard needs no
// change for it. The app's Android plugin (Google Home APIs) hands over the
// home as plain data (GoogleHome below: its rooms, and each device's Matter
// traits in Matter's own units) and carries commands back; this turns both
// into HA's shapes - entities, areas, devices, actions. A cloud-linked device
// (Google's "cloud-to-cloud") comes the same way, with only the traits it has.
//
// Room Tiles' own data (boards, maps, photos) isn't here: for a Google home
// the app keeps it itself (`feed` below - the porting plan's 2.2).

import type { ApplianceProfile, HassEntity, HomeAssistant } from "../types";
import { PRESETS, RUNNING, livePhase, statusWord, type ApplianceType, type Word } from "../core/appliance-states";
import { wordText } from "../words";
import { applianceEntity } from "../core/house";
import { FINISHED, UnitLogic } from "../core/appliance-unit";
import { vacuumError, vacuumFeatures, vacuumState } from "./google-vacuum";
import { calendarDaysState } from "../core/calendar-days";

/** Matter's values, as the Home APIs give them. */
export interface GoogleTraits {
  onOff?: { on: boolean };
  /** LevelControl: 1..254 */
  level?: { level: number };
  /** ColorControl: mireds, hue / saturation 0..254 */
  color?: { mode?: "ct" | "hs"; mireds?: number; minMireds?: number; maxMireds?: number; hue?: number; saturation?: number };
  /** FanControl: 0..100, and how many speeds it has (none: any percent) */
  fan?: { percent: number; speeds?: number };
  /** WindowCovering: 0 = open .. 10000 = closed (Matter's lift, in 100ths of a percent);
   *  none: it doesn't say (a cover from another cloud may not - it still opens / closes) */
  covering?: { lift100ths?: number };
  /** a door / window sensor (Matter's ContactSensor, Google's Door): open now */
  contact?: { open: boolean };
  /** DoorLock */
  lock?: { state: "locked" | "unlocked" | "jammed" | "unknown"; /** wants its PIN to unlock from the app (Matter RequirePINforRemoteOperation) */ pin?: boolean };
  /** Thermostat: temperatures in 100ths of a degree C */
  thermostat?: { mode: "off" | "heat" | "cool" | "auto"; current?: number; heat?: number; cool?: number; modes?: string[] };
  /** OperationalState (washers, dryers, dishwashers): the cycle now - its phases'
   *  names and the one it's in, seconds left (countdown: the whole cycle,
   *  phaseLeft: this phase), when it ends (doneAt: Unix time), the maker's error */
  operational?: {
    state: "stopped" | "running" | "paused" | "error" | "none" | "other" | "unknown";
    phases?: string[];
    phase?: number;
    countdown?: number;
    phaseLeft?: number;
    doneAt?: number;
    error?: string;
  };
  /** a robot vacuum (Matter's RVC traits): its operational state and error ids,
   *  run / clean modes (each mode's label and Matter mode tags), its rooms
   *  (ServiceArea: id, name, map), the ones selected now, battery % */
  vacuum?: GoogleVacuum;
}

export interface GoogleVacuumMode {
  mode: number;
  label: string;
  tags: number[];
}

export interface GoogleVacuum {
  state?: number;
  error?: number;
  accepts?: number[];
  run?: number;
  runModes?: GoogleVacuumMode[];
  clean?: number;
  cleanModes?: GoogleVacuumMode[];
  areas?: { id: number; name: string; map?: number }[];
  maps?: { id: number; name: string }[];
  selected?: number[];
  current?: number;
  battery?: number;
}

export interface GoogleDevice {
  id: string;
  name: string;
  roomId?: string;
  /** Matter device type, e.g. "DimmableLight", "Fan", "WindowCovering", "DoorLock", "Thermostat", "OnOffPlugInUnit", "LaundryWasher";
   *  "Scene": a scene another service shares with Google Home (Home Assistant, Hue...) - it only turns on */
  type: string;
  manufacturer?: string;
  traits: GoogleTraits;
  /** reachable now (Google's connectivity state) */
  online?: boolean;
}

export interface GoogleHome {
  structure: { id: string; name: string };
  rooms: { id: string; name: string }[];
  devices: GoogleDevice[];
}

/** One command for one device, in Matter's units (the plugin sends it). */
export type GoogleCommand =
  | { trait: "onOff"; on: boolean }
  | { trait: "level"; level: number }
  | { trait: "color"; mireds: number }
  | { trait: "color"; hue: number; saturation: number }
  | { trait: "fan"; percent: number }
  | { trait: "covering"; lift100ths: number }
  | { trait: "lock"; locked: boolean; pin?: string }
  | { trait: "thermostat"; mode?: string; heat?: number; cool?: number }
  | { trait: "scene" }
  | { trait: "vacuum"; action: "areas"; areas: number[] }
  | { trait: "vacuum"; action: "run" | "clean"; mode: number }
  | { trait: "vacuum"; action: "pause" | "resume" | "home" };

/** The app's Android plugin, as this file needs it (a fake one in tests and the browser). */
export interface GoogleBridge {
  home(): Promise<GoogleHome>;
  /** a device changed (also after our own command): its whole new self */
  onChange(cb: (d: GoogleDevice) => void): () => void;
  command(deviceId: string, cmd: GoogleCommand): Promise<void>;
}

// ---- Matter -> HA ----------------------------------------------------------------

const DOMAIN: Record<string, string> = {
  OnOffLight: "light",
  DimmableLight: "light",
  ColorTemperatureLight: "light",
  ExtendedColorLight: "light",
  OnOffPlugInUnit: "switch",
  DimmablePlugInUnit: "light",
  OnOffLightSwitch: "switch",
  Fan: "fan",
  WindowCovering: "cover",
  DoorLock: "lock",
  Thermostat: "climate",
  Scene: "scene",
  ContactSensor: "binary_sensor",
  Door: "binary_sensor",
  Window: "binary_sensor",
  // (an appliance: a sensor with a `tile`, as Room Tiles' own in HA - appliance.ts)
  LaundryWasher: "sensor",
  LaundryDryer: "sensor",
  Dishwasher: "sensor",
  RoboticVacuumCleaner: "vacuum",
};

/** the cycle states Matter names (the plugin: "none" / "other" for the rest) */
const KNOWN_OPERATIONAL = new Set(["stopped", "running", "paused", "error"]);

const APPLIANCE: Record<string, ApplianceType> = { LaundryWasher: "washer", LaundryDryer: "dryer", Dishwasher: "dishwasher" };

/** The HA domain a device shows as - undefined: not one Room Tiles shows. */
export function domainOf(d: GoogleDevice): string | undefined {
  // (Google's generic sensor: a door / window sensor only when it says open / closed)
  if (d.type === "GenericSensor") return d.traits.contact ? "binary_sensor" : undefined;
  return DOMAIN[d.type];
}

const pct = (v: number, max: number) => Math.round((v * 100) / max);
const toHue = (v: number) => Math.round((v * 360) / 254);
const fromHue = (deg: number) => Math.round((((deg % 360) + 360) % 360) * 254 / 360);

/** A temperature from Matter (100ths of a degree C) in the home's unit. */
const temp = (v: number | undefined, f: boolean): number | undefined =>
  v === undefined ? undefined : f ? Math.round(((v / 100) * 9) / 5 + 32) : Math.round(v / 10) / 10;
const fromTemp = (v: number, f: boolean): number => Math.round(f ? ((v - 32) * 5) / 9 * 100 : v * 100);

/** A device's HA state + attributes. */
export function stateOf(d: GoogleDevice, entityId: string, fahrenheit: boolean, now = Date.now()): HassEntity {
  const t = d.traits;
  const a: Record<string, any> = { friendly_name: d.name };
  let state = "unknown";
  switch (domainOf(d)) {
    case "light": {
      state = t.onOff?.on ? "on" : "off";
      const modes: string[] = [];
      if (t.color?.hue !== undefined) modes.push("hs");
      if (t.color?.mireds !== undefined) modes.push("color_temp");
      if (!modes.length) modes.push(t.level ? "brightness" : "onoff");
      a.supported_color_modes = modes;
      if (t.color?.mireds !== undefined) {
        // (Kelvin = 1,000,000 / mireds: the warmest is the most mireds)
        if (t.color.maxMireds) a.min_color_temp_kelvin = Math.round(1e6 / t.color.maxMireds);
        if (t.color.minMireds) a.max_color_temp_kelvin = Math.round(1e6 / t.color.minMireds);
      }
      if (state === "on") {
        a.brightness = t.level ? Math.round((t.level.level * 255) / 254) : 255;
        const mode = t.color?.mode === "hs" && modes.includes("hs") ? "hs" : modes.includes("color_temp") ? "color_temp" : modes[0];
        a.color_mode = mode;
        if (mode === "hs") a.hs_color = [toHue(t.color!.hue!), pct(t.color!.saturation ?? 0, 254)];
        if (mode === "color_temp") a.color_temp_kelvin = Math.round(1e6 / t.color!.mireds!);
      }
      break;
    }
    case "switch":
      state = t.onOff?.on ? "on" : "off";
      break;
    case "fan": {
      const p = t.fan?.percent ?? (t.onOff?.on ? 100 : 0);
      state = (t.onOff ? t.onOff.on : p > 0) ? "on" : "off";
      a.percentage = state === "on" ? p : 0;
      if (t.fan?.speeds) a.percentage_step = 100 / t.fan.speeds;
      break;
    }
    case "cover": {
      // HA's features: open 1, close 2, set position 4 (the roller: rules.ts COVER_SET_POSITION)
      a.supported_features = 7;
      const lift = t.covering?.lift100ths;
      if (lift === undefined) break; // (where it is isn't known: "unknown")
      const open = 100 - Math.round(lift / 100);
      a.current_position = open;
      state = open > 0 ? "open" : "closed";
      break;
    }
    case "binary_sensor":
      // (as HA's door sensor: on = open - what can empty a finished washer)
      state = t.contact?.open === undefined ? "unknown" : t.contact.open ? "on" : "off";
      a.device_class = "door";
      break;
    case "lock":
      state = t.lock?.state === "locked" ? "locked" : t.lock?.state === "unlocked" ? "unlocked" : t.lock?.state === "jammed" ? "jammed" : "unknown";
      // (HA's way to say a lock wants a code: the dashboard asks for it. Any
      // characters - Google's PIN is free text (its "secondary user
      // verification": users set their own PIN, no format given) - the full
      // keyboard) - only to unlock: Google locks without it (rules.ts wantsCode)
      if (t.lock?.pin) {
        a.code_format = ".+";
        a.pin_unlock_only = true;
      }
      break;
    case "climate": {
      const th = t.thermostat;
      state = th?.mode ?? "off";
      a.hvac_modes = th?.modes ?? ["off", "heat", "cool", "auto"];
      a.current_temperature = temp(th?.current, fahrenheit);
      if (state === "heat") a.temperature = temp(th?.heat, fahrenheit);
      else if (state === "cool") a.temperature = temp(th?.cool, fahrenheit);
      else if (state === "auto") {
        a.target_temp_low = temp(th?.heat, fahrenheit);
        a.target_temp_high = temp(th?.cool, fahrenheit);
      }
      break;
    }
    case "scene":
      // (as HA's: no state of its own - the tile lights for a moment when tapped)
      state = "unknown";
      break;
    case "vacuum": {
      const v = t.vacuum ?? {};
      state = vacuumState(v);
      a.supported_features = vacuumFeatures(v);
      if (v.battery !== undefined) a.battery_level = v.battery;
      // (Matter's error, as HA's matter integration names it: robot.ts reads it)
      a.error = vacuumError(v.error);
      break;
    }
    case "sensor": {
      // a washer / dryer / dishwasher's status (the unit status entity an
      // appliance set up on the Appliances page reads - applianceStates)
      const op = t.operational;
      state = op?.state ?? "unknown";
      a.machine = APPLIANCE[d.type];
      const step = op?.phases && op.phase !== undefined ? op.phases[op.phase] : undefined;
      const stepping = !!step && !/^(off|none)?$/i.test(step.trim());
      if (stepping) a.step = step;
      // a state Google doesn't name (none sent, or the maker's own - a GE washer
      // mid-wash) while a cycle shows - a step, time left, on: running
      if (!KNOWN_OPERATIONAL.has(state)) state = (stepping || (op?.countdown ?? 0) > 0) && t.onOff?.on !== false ? "running" : "unknown";
      // (the time left: the whole cycle's countdown, else when it ends)
      if (op?.countdown) a.ends = new Date(now + op.countdown * 1000).toISOString();
      else if (op?.doneAt) a.ends = new Date(op.doneAt > 1e12 ? op.doneAt : op.doneAt * 1000).toISOString();
      if (op?.error) a.error = op.error;
      break;
    }
  }
  if (d.online === false) state = "unavailable";
  return { entity_id: entityId, state, attributes: a };
}

/** HA-style entity ids from the devices' names ("Main Light" -> light.main_light),
 *  unique. `known`: ids given earlier (device id -> entity id) - those devices
 *  keep theirs, also when renamed (if two ever claim one: the first). */
export function entityIds(devices: GoogleDevice[], known: ReadonlyMap<string, string> = new Map()): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<string>();
  const live = devices.filter((d) => domainOf(d));
  for (const d of live) {
    const id = known.get(d.id);
    // (kept only if it's still an id of the device's kind: the ids come from a file)
    if (id && !used.has(id) && new RegExp(`^${domainOf(d)}\\.[a-z0-9_]+$`).test(id)) out.set(d.id, id), used.add(id);
  }
  for (const d of live) {
    if (out.has(d.id)) continue;
    const base = `${domainOf(d)}.${d.name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "device"}`;
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}_${n}`;
    used.add(id);
    out.set(d.id, id);
  }
  // (in the devices' order)
  return new Map(live.map((d) => [d.id, out.get(d.id)!]));
}

// ---- appliances set up (the Appliances page) -> their tiles ---------------------------

// MIRRORED: custom_components/room_tiles/sensor.py BASE - a change here must be made there too.
const BASE: Record<ApplianceType, string> = { dishwasher: "plate", washer: "shirt", dryer: "shirt" };


/** Each appliance set up as the sensor Room Tiles makes for it in HA
 *  (sensor.py ApplianceSensor: `tile`, `tile_words`, `units`...) - "live":
 *  what each unit's machine reports now (core/appliance-states.ts livePhase;
 *  no Done or Waiting - those need memory). `states`: the home's, with each
 *  unit's status entity. */
/** A unit's memory as kept between starts. */
export type UnitMemory = Record<string, { phase: string; running: boolean }>;

/** MIRRORED: sensor.py (ApplianceSensor _changed / clear_for / clear) - what
 *  turns a finished unit back to idle besides its own door. */
const OPEN = new Set(["on", "open", "opening"]);

/** The appliances' memory where no Home Assistant keeps it (a Google home -
 *  the app): each unit's UnitLogic (core/appliance-unit.ts), kept on the device
 *  between starts by `store` - a cycle that ended while the app was closed
 *  still shows Done (it was running when last seen). Clears as the integration
 *  does: another unit starting ("unit:<id>", "appliance:<id>"), a sensor the
 *  user picked turning on / opening, a tap (clear()). */
export class ApplianceMemory {
  private units = new Map<string, { sig: string; logic: UnitLogic }>();
  private sensors = new Map<string, string>(); // (the picked sensors' last states: a change ON clears)
  private saved: UnitMemory;
  constructor(private store?: { load(): UnitMemory; save(m: UnitMemory): void }) {
    this.saved = store?.load() ?? {};
  }

  /** The unit's logic, made again when its settings change (keeping what it knew). */
  logic(ap: ApplianceProfile, u: ApplianceProfile["units"][number]): UnitLogic | undefined {
    const preset = PRESETS[u.preset];
    if (!preset) return undefined;
    const key = `${ap.id}/${u.id}`;
    const sig = JSON.stringify([u.preset, u.finished, u.overrides, u.door_clears]);
    const had = this.units.get(key);
    if (had?.sig === sig) return had.logic;
    const logic = new UnitLogic(preset, u.finished, { ...u.overrides }, u.door_clears);
    const prev = had && had.logic.preset.id === u.preset ? had.logic : undefined;
    if (prev) {
      logic.restore(prev.phase, prev.running);
      logic.door = prev.door;
    } else logic.restore(this.saved[key]?.phase, !!this.saved[key]?.running);
    if (FINISHED.has(logic.phase) && logic.phase !== u.finished) logic.phase = u.finished;
    this.units.set(key, { sig, logic });
    return logic;
  }

  /** The home's states now: every unit reads its own (doors, picked sensors,
   *  units starting clear others); kept if anything changed. */
  step(appliances: readonly ApplianceProfile[], states: Readonly<Record<string, HassEntity>>): void {
    const started: string[] = [];
    for (const ap of appliances)
      for (const u of ap.units) {
        const logic = this.logic(ap, u);
        if (!logic) continue;
        const was = logic.running;
        const st = states[u.status];
        if (st) logic.update(st.state);
        if (logic.running && !was) started.push(`${ap.id}|unit:${u.id}`, `appliance:${ap.id}`);
        if (u.door && states[u.door]) logic.setDoor(OPEN.has(states[u.door].state));
      }
    for (const ap of appliances)
      for (const u of ap.units) {
        const logic = this.logic(ap, u);
        if (!logic) continue;
        for (const rule of u.clear) {
          if (rule.startsWith("unit:") || rule.startsWith("appliance:")) {
            // ("unit:<id>": a unit of the same appliance; "appliance:<id>": another tile's)
            if (started.includes(rule.startsWith("unit:") ? `${ap.id}|${rule}` : rule)) logic.clear();
            continue;
          }
          const now = states[rule]?.state;
          const before = this.sensors.get(rule);
          if (now !== undefined && OPEN.has(now) && before !== undefined && !OPEN.has(before)) logic.clear();
        }
      }
    for (const ap of appliances) for (const u of ap.units) for (const rule of u.clear) if (states[rule]) this.sensors.set(rule, states[rule].state);
    this.keep();
  }

  /** A tap on the tile: empty the finished unit (or all of the appliance's). */
  clear(appliance: string, unit?: string): void {
    for (const [key, { logic }] of this.units) if (key === `${appliance}/${unit}` || (!unit && key.startsWith(`${appliance}/`))) logic.clear();
    this.keep();
  }

  private keep(): void {
    if (!this.store) return;
    const now: UnitMemory = {};
    for (const [key, { logic }] of this.units) now[key] = { phase: logic.phase, running: logic.running };
    if (JSON.stringify(now) === JSON.stringify(this.saved)) return;
    this.saved = now;
    this.store.save(now);
  }
}

export function applianceStates(
  appliances: readonly ApplianceProfile[],
  states: Readonly<Record<string, HassEntity>>,
  now = Date.now(),
  memory?: ApplianceMemory,
): Record<string, HassEntity> {
  memory?.step(appliances, states);
  const out: Record<string, HassEntity> = {};
  for (const ap of appliances) {
    const words: Record<string, Word> = {};
    let gone = true;
    const units = ap.units.map((u, i) => {
      const p = PRESETS[u.preset];
      const st = states[u.status];
      if (st && st.state !== "unavailable") gone = false;
      const raw = st?.state;
      // (with memory: Done / Waiting after a cycle, as Home Assistant's; without: what it does now)
      const remembered = memory?.logic(ap, u);
      const phase = remembered ? remembered.shown : ((p && livePhase(p, raw)) ?? "idle");
      // (running: the cycle step's own name when it gives one - "Rinse" - else "Running")
      const status: Word = p ? statusWord(p, phase, RUNNING.has(phase) && st?.attributes.step ? String(st.attributes.step) : raw) : "";
      const ends = Date.parse(String(st?.attributes.ends ?? ""));
      const mins = (phase === "washing" || phase === "drying") && ends > now ? Math.ceil((ends - now) / 60000) : null;
      const time: Word = mins ? { min: mins } : "";
      if (status !== "") words[`${i}.2`] = status;
      if (time !== "") words[`${i}.4`] = time;
      return { id: u.id, label: u.label, appliance: u.appliance, phase, status: wordText(status), time_left: wordText(time), minutes: mins, running: RUNNING.has(phase) };
    });
    // (the tile text's own separators can't appear inside a field)
    const field = (v: string) => v.replace(/[|;]/g, "/");
    const tile = units.map((v) => [field(v.label), v.phase, field(v.status), BASE[v.appliance], v.time_left].join("|")).join(";");
    const entity = applianceEntity(ap.id);
    out[entity] = {
      entity_id: entity,
      // (every unit's machine gone from the home: unavailable, as HA shows it)
      state: gone ? "unavailable" : units.every((v) => v.phase === "idle") ? "idle" : "active",
      attributes: { friendly_name: ap.name, own_name: ap.name, appliance: ap.id, units, tile, tile_words: JSON.stringify(words), questions: [] },
    };
  }
  return out;
}

// ---- HA's actions -> Matter commands ------------------------------------------------

/** The commands for one HA action on one device (nothing: not for it). */
export function commandsFor(d: GoogleDevice, domain: string, service: string, data: Record<string, any>, fahrenheit: boolean): GoogleCommand[] {
  const t = d.traits;
  const isOn = stateOf(d, "", fahrenheit).state;
  const on = isOn === "on" || isOn === "open" || isOn === "unlocked";
  const kind = domainOf(d);
  // (as in HA: homeassistant.* never reaches a lock - there's no lock.toggle /
  // turn_on; a lock only changes by its own lock / unlock)
  if (domain === "homeassistant" && kind === "lock") return [];
  if (domain === "homeassistant") domain = kind ?? domain;
  if (domain !== kind) return [];
  const want = service === "toggle" ? !on : service === "turn_on";
  switch (kind) {
    case "light": {
      if (!want) return service === "turn_off" || service === "toggle" ? [{ trait: "onOff", on: false }] : [];
      const out: GoogleCommand[] = [{ trait: "onOff", on: true }];
      const b = data.brightness_pct !== undefined ? (Number(data.brightness_pct) * 255) / 100 : data.brightness;
      if (b !== undefined && t.level) out.push({ trait: "level", level: Math.max(1, Math.round((Number(b) * 254) / 255)) });
      if (data.color_temp_kelvin) out.push({ trait: "color", mireds: Math.round(1e6 / Number(data.color_temp_kelvin)) });
      if (data.hs_color) out.push({ trait: "color", hue: fromHue(data.hs_color[0]), saturation: Math.round((data.hs_color[1] * 254) / 100) });
      return out;
    }
    case "switch":
      return ["turn_on", "turn_off", "toggle"].includes(service) ? [{ trait: "onOff", on: want }] : [];
    case "fan":
      if (service === "set_percentage") {
        const p = Number(data.percentage) || 0;
        return t.onOff && p === 0 ? [{ trait: "onOff", on: false }] : [...(t.onOff && !on ? [{ trait: "onOff", on: true } as GoogleCommand] : []), { trait: "fan", percent: p }];
      }
      if (!["turn_on", "turn_off", "toggle"].includes(service)) return [];
      return t.onOff ? [{ trait: "onOff", on: want }] : [{ trait: "fan", percent: want ? 100 : 0 }];
    case "cover": {
      const open =
        service === "set_cover_position" ? Number(data.position) || 0
        : service === "open_cover" ? 100
        : service === "close_cover" ? 0
        : service === "toggle" ? (on ? 0 : 100)
        : undefined;
      return open === undefined ? [] : [{ trait: "covering", lift100ths: (100 - open) * 100 }];
    }
    case "lock":
      if (service === "unlock" && typeof data.code === "string" && data.code) return [{ trait: "lock", locked: false, pin: data.code }];
      if (service === "lock" || service === "unlock") return [{ trait: "lock", locked: service === "lock" }];
      return service === "toggle" ? [{ trait: "lock", locked: isOn !== "locked" }] : [];
    case "scene":
      return service === "turn_on" ? [{ trait: "scene" }] : [];
    case "vacuum": {
      // (HA's vacuum actions; rooms go through the room queue - google-vacuum.ts)
      const v = t.vacuum ?? {};
      if (service === "pause") return [{ trait: "vacuum", action: "pause" }];
      if (service === "return_to_base") return [{ trait: "vacuum", action: "home" }];
      if (service !== "start") return [];
      if (vacuumState(v) === "paused") return [{ trait: "vacuum", action: "resume" }];
      const cleaning = v.runModes?.find((m) => m.tags.includes(16385))?.mode;
      return cleaning === undefined ? [] : [{ trait: "vacuum", action: "run", mode: cleaning }];
    }
    case "climate": {
      if (service === "set_hvac_mode") return [{ trait: "thermostat", mode: data.hvac_mode }];
      if (service !== "set_temperature") return [];
      const mode = data.hvac_mode ?? t.thermostat?.mode;
      const c: Extract<GoogleCommand, { trait: "thermostat" }> = { trait: "thermostat" };
      if (data.hvac_mode) c.mode = data.hvac_mode;
      if (data.temperature !== undefined) c[mode === "cool" ? "cool" : "heat"] = fromTemp(Number(data.temperature), fahrenheit);
      if (data.target_temp_low !== undefined) c.heat = fromTemp(Number(data.target_temp_low), fahrenheit);
      if (data.target_temp_high !== undefined) c.cool = fromTemp(Number(data.target_temp_high), fahrenheit);
      return [c];
    }
  }
  return [];
}

// ---- the hass -------------------------------------------------------------------

export interface GoogleHassOptions {
  /** the devices' entity ids (default: entityIds - from their names) */
  ids?(devices: GoogleDevice[]): Map<string, string>;
  /** Room Tiles' own actions on the home (callService "room_tiles" / a
   *  websocket command - e.g. area_lights; its data: data/local-shared.ts) */
  roomTiles?(type: string, data: Record<string, unknown>): Promise<unknown>;
  /** the states changed: the dashboard gets this new hass */
  change(hass: HomeAssistant): void;
  fahrenheit?: boolean;
  language?: string;
  /** the appliances set up (the house's): each one's sensor joins the states (applianceStates) */
  appliances?(): readonly ApplianceProfile[];
  /** their memory (finished cycles: Done / Waiting until emptied) - none: what they do now */
  memory?: ApplianceMemory;
  /** the robot vacuums set up: their sensors (google-vacuum.ts robotStates) from the states now */
  robots?(states: Readonly<Record<string, HassEntity>>): { states: Record<string, HassEntity>; vacuums: Record<string, string> };
  /** a device changed (after the states took it) - the vacuum queue moves on */
  onDevice?(d: GoogleDevice): void;
  /** the device's country (its own setting): the calendar tile's holidays */
  country?: string;
  /** the device's own calendars and their events (device-calendars.ts CalendarFeed.states) */
  calendars?(): Record<string, HassEntity>;
}

/** The Google home's `hass`, kept current by the bridge's changes. */
/** A device picked for a bug or a question (core/report.ts DEVICE_ROW): its
 *  state and attributes as the dashboard sees them, and what Google reports -
 *  its type, whether it's online, its traits (keys in snake_case: the
 *  report's keys are; "onOff" -> "on_off"). Names and ids: the scrubber's. */
export function deviceRow(entity: string, state: HassEntity | undefined, raw: GoogleDevice | undefined): Record<string, unknown> | null {
  if (!state && !raw) return null;
  const snake = (k: string) => k.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
  const traits = raw
    ? Object.fromEntries(
        Object.entries(raw.traits ?? {}).map(([name, fields]) => [
          snake(name),
          fields && typeof fields === "object" && !Array.isArray(fields) ? Object.fromEntries(Object.entries(fields).map(([k, v]) => [snake(k), v])) : fields,
        ]),
      )
    : undefined;
  return {
    domain: entity.split(".")[0],
    ...(raw ? { type: raw.type, ...(raw.online !== undefined ? { online: raw.online } : {}), ...(raw.manufacturer ? { device: { manufacturer: raw.manufacturer } } : {}), traits } : {}),
    ...(state ? { state: state.state, attributes: state.attributes } : {}),
  };
}

export async function googleHass(
  bridge: GoogleBridge,
  opt: GoogleHassOptions,
): Promise<{ hass: HomeAssistant; stop(): void; refresh(): void; raw(entity: string): GoogleDevice | undefined }> {
  // listening from the start: the plugin's watch reports each device's current
  // self as soon as it starts - fresher than the read (Google's cache: a washer
  // read as stopped that is running) - and that can come before the home is
  // here: kept until it is, never dropped
  const early = new Map<string, GoogleDevice>();
  let live: ((d: GoogleDevice) => void) | undefined;
  const stop = bridge.onChange((d) => (live ? live(d) : early.set(d.id, d)));
  let home: GoogleHome;
  try {
    home = await bridge.home();
  } catch (e) {
    stop();
    throw e;
  }
  const f = opt.fahrenheit ?? false;
  const byId = new Map(home.devices.map((d) => [d.id, d]));
  for (const d of early.values()) if (byId.has(d.id)) byId.set(d.id, d);
  const ids = (opt.ids ?? entityIds)(home.devices);
  const device = new Map([...ids].map(([dev, ent]) => [ent, dev]));

  const states: Record<string, HassEntity> = {};
  const entities: NonNullable<HomeAssistant["entities"]> = {};
  const devices: NonNullable<HomeAssistant["devices"]> = {};
  const areas: NonNullable<HomeAssistant["areas"]> = {};
  for (const r of home.rooms) areas[r.id] = { area_id: r.id, name: r.name };
  for (const [dev, ent] of ids) {
    const d = byId.get(dev)!;
    states[ent] = stateOf(d, ent, f);
    entities[ent] = { entity_id: ent, device_id: d.id, area_id: null, platform: "google_home" };
    devices[d.id] = { area_id: d.roomId ?? null, manufacturer: d.manufacturer ?? null };
  }

  // the appliances set up: their sensors, in their first machine's room (as HA's)
  const own = new Set<string>();
  const withAppliances = (): Record<string, HassEntity> => {
    const list = opt.appliances?.() ?? [];
    const made = applianceStates(list, states, Date.now(), opt.memory);
    for (const e of own) delete entities[e];
    own.clear();
    for (const ap of list) {
      const ent = applianceEntity(ap.id);
      own.add(ent);
      const dev = device.get(ap.units[0]?.status ?? "");
      entities[ent] = { entity_id: ent, device_id: dev ?? null, area_id: null, platform: "room_tiles" };
    }
    // the robot vacuums set up: their sensors, on their vacuum's device (its room)
    const robots = opt.robots?.(states);
    for (const [ent, vac] of Object.entries(robots?.vacuums ?? {})) {
      own.add(ent);
      entities[ent] = { entity_id: ent, device_id: device.get(vac) ?? null, area_id: null, platform: "room_tiles" };
    }
    // the calendar tile's days (no Home Assistant to send them: worked out here)
    days = calendarDaysState(Date.now(), opt.country);
    return { ...states, ...made, ...(robots?.states ?? {}), ...(opt.calendars?.() ?? {}), [days.entity_id]: days };
  };
  let days: HassEntity | undefined;
  // a new day: the calendar tile's days again
  const dayTimer = setInterval(() => {
    if (days && days.state !== calendarDaysState(Date.now(), opt.country).state) publish();
  }, 60_000);

  let hass: HomeAssistant;
  const publish = () => {
    hass = { ...hass, states: withAppliances(), entities: { ...entities } };
    opt.change(hass);
  };

  const targets = (data?: Record<string, any>, target?: Record<string, any>): string[] => {
    const v = target?.entity_id ?? data?.entity_id;
    return Array.isArray(v) ? v : v ? [v] : [];
  };

  hass = {
    states: withAppliances(),
    entities: { ...entities },
    devices,
    areas,
    services: {},
    user: { is_admin: true },
    language: opt.language ?? "en",
    locale: { language: opt.language ?? "en", time_format: "language", time_zone: "local" },
    config: { time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone, location_name: home.structure.name, unit_system: { temperature: f ? "°F" : "°C" } },
    async callService(domain, service, data, target) {
      if (domain === "room_tiles") return opt.roomTiles?.(service, data ?? {});
      const { entity_id: _, ...rest } = data ?? {};
      await Promise.all(
        targets(data, target).map(async (ent) => {
          const d = byId.get(device.get(ent) ?? "");
          if (!d) return;
          for (const cmd of commandsFor(d, domain, service, rest, f)) await bridge.command(d.id, cmd);
        }),
      );
      return {};
    },
    connection: {
      // (Room Tiles' data: not a feed here - the house is kept by the app)
      async subscribeMessage() {
        return async () => {};
      },
      async sendMessagePromise<T>(msg: Record<string, unknown>): Promise<T> {
        const { type, ...rest } = msg;
        return (await opt.roomTiles?.(String(type).replace(/^room_tiles\//, ""), rest)) as T;
      },
    },
    formatEntityState: (s: HassEntity) => s.state,
  };

  live = (d) => {
    const ent = ids.get(d.id);
    if (!ent) return;
    byId.set(d.id, d);
    states[ent] = stateOf(d, ent, f);
    publish();
    opt.onDevice?.(d);
  };
  // (the appliances set up changed: their sensors again)
  return {
    hass,
    stop: () => {
      clearInterval(dayTimer);
      stop();
    },
    refresh: publish,
    raw: (entity) => byId.get(device.get(entity) ?? ""),
  };
}

// ---- a made-up Google home (tests, the browser) -------------------------------------

/** A Google home in memory that acts like the plugin: commands change its
 *  devices and report the change. */
export function fakeGoogle(home: GoogleHome): GoogleBridge & { devices: Map<string, GoogleDevice> } {
  const devices = new Map(home.devices.map((d) => [d.id, structuredClone(d)]));
  const subs = new Set<(d: GoogleDevice) => void>();
  return {
    devices,
    async home() {
      return { ...home, devices: [...devices.values()].map((d) => structuredClone(d)) };
    },
    onChange(cb) {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    async command(id, cmd) {
      const d = devices.get(id);
      if (!d) throw new Error("no such device");
      const t = d.traits;
      switch (cmd.trait) {
        case "onOff": t.onOff = { on: cmd.on }; break;
        case "level": t.level = { level: cmd.level }; break;
        case "color":
          t.color = "mireds" in cmd ? { ...t.color, mode: "ct", mireds: cmd.mireds } : { ...t.color, mode: "hs", hue: cmd.hue, saturation: cmd.saturation };
          break;
        case "fan": t.fan = { ...t.fan, percent: cmd.percent }; break;
        case "covering": t.covering = { lift100ths: cmd.lift100ths }; break;
        case "lock": t.lock = { state: cmd.locked ? "locked" : "unlocked" }; break;
        case "thermostat":
          t.thermostat = { ...t.thermostat!, ...(cmd.mode ? { mode: cmd.mode as any } : {}), ...(cmd.heat !== undefined ? { heat: cmd.heat } : {}), ...(cmd.cool !== undefined ? { cool: cmd.cool } : {}) };
          break;
        case "vacuum": {
          // (as the Matic answers: rooms picked, cleaning, paused, heading home)
          const v = (t.vacuum ??= {});
          if (cmd.action === "areas") v.selected = [...cmd.areas];
          else if (cmd.action === "clean") v.clean = cmd.mode;
          else if (cmd.action === "run") (v.run = cmd.mode), (v.state = 1);
          else if (cmd.action === "pause") v.state = 2;
          else if (cmd.action === "resume") v.state = 1;
          else if (cmd.action === "home") v.state = 64;
          break;
        }
      }
      const copy = structuredClone(d);
      for (const cb of subs) cb(copy);
    },
  };
}
