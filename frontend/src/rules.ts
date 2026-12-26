// Tile behaviour rules - the dashboard's port of the panel firmware's
// panel_logic.h (roller rows, what a row sends to HA, settle windows).
// Keep the two in step; shared test vectors will check them later.

import { musicPlaying } from "./music-state";
import type { HassEntity, HomeAssistant, TileKind } from "./types";
import { language, num, t } from "./i18n";
import { formatMinutes, localTile, token } from "./words";

export interface RollerSpec {
  options: string[];
  prefix: string;
  /** theme token name of the selected value's colour */
  color: string;
}

const range = (from: number, to: number, step: number) => {
  const out: string[] = [];
  for (let v = from; step > 0 ? v <= to : v >= to; v += step) out.push(String(v));
  return out;
};

// MIRRORED: firmware/components/room_tiles/board.cpp TempScale / temp_scale - a change here must be made there too.
/** A temperature roller's rows: from `max` (row 0) down to `min` in `step`s,
 *  in the home's unit - Fahrenheit or Celsius (HA's unit system; a Google
 *  home: the phone's region). A Celsius thermostat goes in half degrees
 *  unless it only takes whole ones (its target_temp_step). */
export interface TempScale {
  max: number;
  min: number;
  step: number;
}
export const CLIMATE_F: TempScale = { max: 80, min: 65, step: 1 };
export const CLIMATE_C: TempScale = { max: 27, min: 17, step: 0.5 };
export const WATER_F: TempScale = { max: 104, min: 80, step: 1 };
export const WATER_C: TempScale = { max: 40, min: 27, step: 1 };
/** Where a roller starts with no target known: 73 °F / 22 °C, the water 98 °F / 37 °C. */
const CLIMATE_START = { f: 73, c: 22 };
const WATER_START = { f: 98, c: 37 };

/** The home's temperatures are in Celsius (HA's unit system: "°C"). */
export function isCelsius(hass?: { config?: { unit_system?: { temperature?: string } } }): boolean {
  return hass?.config?.unit_system?.temperature === "°C";
}

export function tempScale(kind: TileKind, stateObj: HassEntity | undefined, celsius: boolean): TempScale | undefined {
  if (kind === "water") return celsius ? WATER_C : WATER_F;
  if (kind !== "climate") return undefined;
  if (!celsius) return CLIMATE_F;
  const step = Number(stateObj?.attributes?.target_temp_step);
  return step >= 1 ? { ...CLIMATE_C, step: 1 } : CLIMATE_C;
}

const round2 = (v: number) => Math.round(v * 100) / 100;
/** The temperature on a row. */
export const scaleValue = (s: TempScale, row: number): number => round2(s.max - row * s.step);
/** How many rows. */
export const scaleRows = (s: TempScale): number => Math.round((s.max - s.min) / s.step) + 1;
/** The row nearest a temperature (kept on the roller). */
export const scaleRow = (s: TempScale, v: number): number => clamp(Math.round((s.max - v) / s.step), 0, scaleRows(s) - 1);
/** The rows' words: "72" / "21,5" (the language's decimal mark). */
const scaleOptions = (s: TempScale): string[] => Array.from({ length: scaleRows(s) }, (_, i) => num(scaleValue(s, i), 1));
export const FAN_SPEEDS = 6; // (a fan that doesn't say its speeds: the old panels' six)
export const FAN_MAX_SPEEDS = 10; // (a fan set by the percent: ten steps of 10%)

/** A fan's speeds as HA serves them (its `percentage_step`: 100 / step),
 *  1 to FAN_MAX_SPEEDS; none said: FAN_SPEEDS. Its roller: that many rows
 *  and Off (the last). */
export function fanSpeeds(stateObj?: HassEntity): number {
  const step = Number(stateObj?.attributes?.percentage_step);
  if (!(step > 0)) return FAN_SPEEDS;
  return clamp(Math.round(100 / step), 1, FAN_MAX_SPEEDS);
}
export const BRI_OFF_ROW = 20;
export const COV_OPEN_ROW = 0;
export const COV_CLOSED_ROW = 10;
export const LOCK_LOCKED_ROW = 1;
/** HA's CoverEntityFeature.SET_POSITION */
export const COVER_SET_POSITION = 4;

// MIRRORED: firmware/components/room_tiles/board.cpp (rollers) - a change here must be made there too.
/** The roller a kind shows (panel tile.yaml `options`), or undefined. */
export function rollerSpec(kind: TileKind, stateObj?: HassEntity, celsius = false): RollerSpec | undefined {
  switch (kind) {
    case "dimmable_light":
    case "color_light":
      return { options: [...range(100, 5, -5), t("roller.off")], prefix: t("roller.brightness"), color: "light" };
    case "fan":
      return { options: [...range(fanSpeeds(stateObj), 1, -1), t("roller.off")], prefix: t("roller.speed"), color: "fan" };
    case "cover":
      // only a cover that can be SET to a position (HA's set_position
      // feature, bit 4) gets the roller; one that just opens / closes (many
      // garage doors) has only its open / close switch
      if (stateObj && !((Number(stateObj.attributes.supported_features) || 0) & COVER_SET_POSITION)) return undefined;
      return { options: [t("roller.open"), ...range(10, 90, 10), t("roller.closed")], prefix: t("roller.coverage"), color: "cover" };
    case "lock":
      return { options: [t("roller.unlocked"), t("roller.locked")], prefix: t("roller.doors"), color: "lock" };
    case "climate": {
      // auto (heat / cool) holds a band (low / high): the roller is its
      // middle, moving the whole band (climateBand); its prefix line shows
      // low and high. The colour follows the mode (climateTone).
      const tone = climateTone(stateObj);
      const color = tone === "heat" ? "heatStrong" : tone === "cool" ? "coolStrong" : "text";
      const options = scaleOptions(tempScale(kind, stateObj, celsius)!);
      if (climateRange(stateObj)) return { options, prefix: t("roller.auto"), color };
      return { options, prefix: tone === "cool" ? t("roller.cool") : t("roller.heat"), color };
    }
    case "water":
      // no heater set up for this body: nothing to set, no roller
      if (stateObj?.attributes.has_heater === false) return undefined;
      return { options: scaleOptions(tempScale(kind, stateObj, celsius)!), prefix: t("roller.heat"), color: "heatStrong" };
    default:
      return undefined;
  }
}

/** The pool / spa roller's row: the body's target (its tile text's 5th
 *  field), else where the roller starts. */
export function waterRow(stateObj: HassEntity | undefined, celsius = false): number {
  const target = Number(String(stateObj?.attributes.tile ?? "").split("|")[4]);
  const s = celsius ? WATER_C : WATER_F;
  return scaleRow(s, Number.isFinite(target) && target > 0 ? target : celsius ? WATER_START.c : WATER_START.f);
}

/** A thermostat holding a low / high range (auto) rather than one target. */
export function climateRange(stateObj?: HassEntity): boolean {
  const a = stateObj?.attributes;
  if (!a || typeof a.temperature === "number") return false;
  return typeof a.target_temp_low === "number" || typeof a.target_temp_high === "number";
}

// MIRRORED: firmware/components/room_tiles/board_kinds.cpp climate_tone + board.cpp - a change here must be made there too.
/** A thermostat's colour - its MODE, not the moment: heat mode red (running
 *  or not), cool mode blue; auto (heat / cool): red while heating, blue while
 *  cooling, neutral while idle; anything else (dry, fan only) neutral. */
export function climateTone(stateObj?: HassEntity): "heat" | "cool" | "neutral" {
  const mode = stateObj?.state;
  const action = stateObj?.attributes.hvac_action;
  if (mode === "heat") return "heat";
  if (mode === "cool") return "cool";
  if (mode === "heat_cool" || mode === "auto") return action === "heating" ? "heat" : action === "cooling" ? "cool" : "neutral";
  return "neutral";
}

// MIRRORED: firmware/components/room_tiles/board_kinds.cpp + board.cpp (auto band) - a change here must be made there too.
/** Auto's band: low / high now, and the band with its MIDDLE at `mid` - the
 *  width kept, kept within the thermostat's limits, on its step. */
export function climateBand(stateObj: HassEntity | undefined, mid?: number): { low: number; high: number } | undefined {
  const a = stateObj?.attributes;
  const lo = Number(a?.target_temp_low);
  const hi = Number(a?.target_temp_high);
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return undefined;
  if (mid === undefined) return { low: lo, high: hi };
  const width = hi - lo;
  const step = Number(a?.target_temp_step) > 0 ? Number(a?.target_temp_step) : 1;
  const min = Number.isFinite(Number(a?.min_temp)) ? Number(a?.min_temp) : -Infinity;
  const max = Number.isFinite(Number(a?.max_temp)) ? Number(a?.max_temp) : Infinity;
  let low = Math.round((mid - width / 2) / step) * step;
  low = Math.min(Math.max(low, min), max - width);
  const r = (v: number) => Math.round(v * 100) / 100;
  return { low: r(low), high: r(low + width) };
}

export function climateCooling(stateObj?: HassEntity): boolean {
  const mode = stateObj?.state;
  const action = stateObj?.attributes.hvac_action;
  return mode === "cool" || action === "cooling";
}

// MIRRORED: custom_components/room_tiles/thermostat_time.py helper_entity and firmware board_kinds.cpp thermostat_sensor - a change here must be made there too.
/** Room Tiles' own sensor for a thermostat: `until`, when the set
 *  temperature should be reached (Home Assistant homes). */
export function thermostatSensor(climate: string): string {
  return `sensor.room_tiles_thermostat_${climate.slice(climate.indexOf(".") + 1)}`;
}

// MIRRORED: firmware/components/room_tiles/board_kinds.cpp thermostat_left - a change here must be made there too.
/** Minutes until the set temperature, to the nearest 5 (it's an estimate);
 *  0 without one, once it's past, or while neither heating nor cooling. */
export function thermostatLeft(stateObj?: HassEntity, sensor?: HassEntity, now = Date.now()): number {
  const until = Number(sensor?.attributes.until);
  if (!["heating", "cooling"].includes(String(stateObj?.attributes.hvac_action)) || !(until > 0)) return 0;
  const m = Math.ceil((until * 1000 - now) / 60000);
  return m > 0 ? Math.max(5, Math.floor((m + 2) / 5) * 5) : 0;
}

// MIRRORED: firmware/components/room_tiles/board_kinds.cpp thermostat_word - a change here must be made there too.
const CLIMATE_WORDS: Record<string, string> = {
  heating: "climate.heating",
  cooling: "climate.cooling",
  idle: "climate.idle",
  fan: "climate.fan",
  drying: "climate.drying",
  preheating: "climate.preheating",
  defrosting: "climate.defrosting",
  off: "climate.off",
  heat: "climate.heat",
  cool: "climate.cool",
  auto: "climate.auto",
  heat_cool: "climate.auto",
  dry: "climate.dry",
  fan_only: "climate.fan",
};

// MIRRORED: firmware/components/room_tiles/board_kinds.cpp thermostat_status - a change here must be made there too.
/** A thermostat tile's status: what it's doing (else its mode), in this
 *  device's language - and under it the time left, "~20m". */
export function thermostatStatus(stateObj?: HassEntity, sensor?: HassEntity, now = Date.now()): string {
  const doing = String(stateObj?.attributes.hvac_action ?? stateObj?.state ?? "");
  const word = CLIMATE_WORDS[doing] ? token(CLIMATE_WORDS[doing], language()) : doing.replace(/_/g, " ");
  const left = thermostatLeft(stateObj, sensor, now);
  return left ? `${word}\n${formatMinutes(left)}` : word;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

// MIRRORED: firmware/components/room_tiles/board.cpp (roller row) - a change here must be made there too.
/** The row a tile's roller should show for an entity's HA state (roller_row). */
export function rollerRow(kind: TileKind, stateObj?: HassEntity, celsius = false): number {
  const a = stateObj?.attributes ?? {};
  const on = stateObj ? !["off", "closed", "unavailable", "unknown", "locked"].includes(stateObj.state) : false;
  switch (kind) {
    case "dimmable_light":
    case "color_light": {
      if (stateObj?.state !== "on") return BRI_OFF_ROW;
      const raw = typeof a.brightness === "number" ? a.brightness : 255;
      const pct = Math.floor((raw / 255) * 100);
      return clamp(BRI_OFF_ROW - Math.floor((pct + 4) / 5), 0, BRI_OFF_ROW - 1);
    }
    case "fan": {
      const n = fanSpeeds(stateObj);
      if (stateObj?.state !== "on") return n;
      const pct = typeof a.percentage === "number" ? a.percentage : 100;
      const speed = Math.floor((pct * n) / 100 + 0.5);
      return n - clamp(speed, 1, n);
    }
    case "cover": {
      let pos = typeof a.current_position === "number" ? a.current_position : on ? 100 : 0;
      if (pos <= 0) return COV_CLOSED_ROW;
      if (pos >= 100) return COV_OPEN_ROW;
      return clamp(Math.floor((100 - pos + 9) / 10), COV_OPEN_ROW + 1, COV_CLOSED_ROW - 1);
    }
    case "lock":
      return stateObj?.state === "locked" ? LOCK_LOCKED_ROW : 0;
    case "climate": {
      const s = tempScale(kind, stateObj, celsius)!;
      const band = climateRange(stateObj) ? climateBand(stateObj) : undefined;
      const t = band ? (band.low + band.high) / 2 : typeof a.temperature === "number" ? a.temperature : NaN;
      return scaleRow(s, Number.isNaN(t) ? (celsius ? CLIMATE_START.c : CLIMATE_START.f) : t);
    }
    default:
      return 0;
  }
}

export interface Call {
  domain: string;
  service: string;
  data: Record<string, unknown>;
}

// MIRRORED: firmware/components/room_tiles/board.cpp (roller call) - a change here must be made there too.
/** What a roller row sends to HA (roller_action + row_* in panel_logic.h). */
export function rollerCall(kind: TileKind, entity: string, row: number, stateObj?: HassEntity, celsius = false): Call | undefined {
  const t = { entity_id: entity };
  switch (kind) {
    case "dimmable_light":
    case "color_light":
      return row === BRI_OFF_ROW
        ? { domain: "light", service: "turn_off", data: t }
        : { domain: "light", service: "turn_on", data: { ...t, brightness_pct: (BRI_OFF_ROW - row) * 5 } };
    case "fan": {
      const n = fanSpeeds(stateObj);
      return row === n
        ? { domain: "fan", service: "turn_off", data: t }
        : // integer-floor bucket bound, like the panels (HA's ordered-list mapping)
          { domain: "fan", service: "set_percentage", data: { ...t, percentage: Math.floor(((n - row) * 100) / n) } };
    }
    case "cover":
      if (row === COV_OPEN_ROW) return { domain: "cover", service: "open_cover", data: t };
      if (row === COV_CLOSED_ROW) return { domain: "cover", service: "close_cover", data: t };
      return { domain: "cover", service: "set_cover_position", data: { ...t, position: 100 - row * 10 } };
    case "lock":
      return { domain: "lock", service: row === LOCK_LOCKED_ROW ? "lock" : "unlock", data: t };
    case "climate": {
      // auto: the band moves, its width kept
      const v = scaleValue(tempScale(kind, stateObj, celsius)!, row);
      const band = climateRange(stateObj) ? climateBand(stateObj, v) : undefined;
      if (band) return { domain: "climate", service: "set_temperature", data: { ...t, target_temp_low: band.low, target_temp_high: band.high } };
      return { domain: "climate", service: "set_temperature", data: { ...t, temperature: v } };
    }
    case "water":
      return { domain: "room_tiles", service: "pool_set_target", data: { entity, temperature: scaleValue(tempScale(kind, stateObj, celsius)!, row) } };
    default:
      return undefined;
  }
}

// MIRRORED: firmware/components/room_tiles/board.cpp (switch state) - a change here must be made there too.
/** Whether the tile's switch shows "on" (panel slot_on). */
export function switchOn(kind: TileKind, stateObj?: HassEntity): boolean {
  if (!stateObj) return false;
  switch (kind) {
    case "cover":
      return stateObj.state !== "closed";
    case "lock":
      return stateObj.state === "locked";
    case "climate":
      return stateObj.state !== "off";
    case "water":
      return waterOn(stateObj);
    case "music":
      return musicPlaying(stateObj);
    default:
      return stateObj.state === "on";
  }
}

/** A Room Tiles pool / spa sensor (it can be controlled; a hand-made tile
 *  sensor following the old contract stays read-only). */
export const isPoolSensor = (stateObj?: HassEntity): boolean => typeof stateObj?.attributes.pool === "string";

/** The entity a tile's details (tap / long-press) open: a pool / spa tile
 *  opens its body's heater (HA's thermostat dialog - on / off, set point),
 *  not Room Tiles' own sensor, which has no controls. */
export function detailsEntity(kind: TileKind, entity: string | null | undefined, stateObj?: HassEntity): string | undefined {
  // pool / spa: the body's heater; a vacuum tile on a sensor: the vacuum
  const target =
    kind === "water" ? stateObj?.attributes.heater_entity : kind === "vacuum" && !entity?.startsWith("vacuum.") ? stateObj?.attributes.vacuum : undefined;
  return typeof target === "string" && target ? target : (entity ?? undefined);
}

// MIRRORED: firmware/components/room_tiles/board_kinds.cpp (vacuum tile) - a change here must be made there too.
/** A vacuum tile's status line and its colour class, from a sensor following
 *  the vacuum tile text ("class|status|current|queue") - Room Tiles' own or a
 *  hand-made one - else the vacuum's plain state. */
export function vacuumStatus(stateObj?: HassEntity, now = Date.now()): { text: string; cls: string } {
  const tile = localTile(stateObj?.attributes); // (in this device's language)
  if (tile.includes("|")) {
    const [cls, text] = tile.split("|");
    const left = vacuumLeft(stateObj, now);
    return { text: left ? `${text || cls} ${formatMinutes(left)}` : text || cls, cls };
  }
  return { text: stateObj?.state ?? "", cls: stateObj?.state ?? "" };
}

// MIRRORED: firmware/components/room_tiles/map_queue.cpp vac_left / vac_queue_minutes - a change here must be made there too.
/** The queue's own estimate (robot.py RoomTimes, the tile text's `until`):
 *  minutes left for the room being cleaned - none without one, once it's
 *  past, or while not cleaning. */
export function vacuumLeft(stateObj?: HassEntity, now = Date.now()): number | null {
  const f = String(stateObj?.attributes?.tile ?? "").split("|");
  const until = Number(f[4]);
  if (f[0] !== "cleaning" || !(until > 0)) return null;
  const m = Math.ceil((until * 1000 - now) / 60000);
  return m > 0 ? m : null;
}

/** Each waiting room's estimate in minutes (the tile text's last field, in
 *  the queue's order; null: none yet). */
export function vacuumQueueMinutes(stateObj?: HassEntity): (number | null)[] {
  const f = String(stateObj?.attributes?.tile ?? "").split("|");
  return f[5] ? f[5].split(",").map((x) => (x && Number(x) > 0 ? Number(x) : null)) : [];
}

/** When the whole queue should be done, in minutes: the room in progress
 *  plus every waiting room - only when each of them has an estimate. */
export function vacuumTotal(stateObj?: HassEntity, now = Date.now()): number | null {
  const f = String(stateObj?.attributes?.tile ?? "").split("|");
  const waiting = vacuumQueueMinutes(stateObj);
  if (!waiting.length && !f[2]) return null;
  let total = 0;
  if (f[2]) {
    const left = vacuumLeft(stateObj, now);
    if (left === null) return null;
    total += left;
  }
  for (const m of waiting) {
    if (m === null) return null;
    total += m;
  }
  return total > 0 ? total : null;
}

// MIRRORED: firmware/components/room_tiles/board_kinds.cpp (water switch) - a change here must be made there too.
/** What a pool / spa tile's switch does: "body" (turn the body on - the
 *  pool: its pump / pool mode; the spa: spa mode / its pump), "heater", or
 *  undefined (nothing to switch). A Pool tile and the combined tile NEVER
 *  switch a heater (user, 2026-11-09: turning the pump on must not start
 *  heating the pool by surprise - heated pools run the heater on a schedule);
 *  only a Spa tile without a pump falls back to its heater. */
export function waterSwitch(stateObj: HassEntity): "body" | "heater" | undefined {
  const a = stateObj.attributes;
  const spaTile = a.body === "spa" && !("mode" in a);
  if (a.can_turn_on === true) return "body";
  return spaTile && a.has_heater !== false ? "heater" : undefined;
}

// MIRRORED: firmware/components/room_tiles/board_kinds.cpp (water on) - a change here must be made there too.
/** The water tile's switch: on when its body is on (or, a Spa tile switching
 *  its heater, when the heater is on). */
export function waterOn(stateObj?: HassEntity): boolean {
  if (!stateObj) return false;
  const a = stateObj.attributes;
  // the body is on: the active one (shared) / its pump running - not while
  // its pump is off or the system is offline
  if (isPoolSensor(stateObj) && waterSwitch(stateObj) === "body")
    return a.active === true && !["pump_off", "offline", "standby"].includes(stateObj.state);
  return String(a.tile ?? "").split("|")[5] === "on";
}

// MIRRORED: firmware/components/room_tiles/board.cpp wants_code_ - a change here must be made there too.
/** Whether a lock asks for its code before this lock service: HA's
 *  code_format means a code to lock and to unlock (HA turns either away
 *  without it); a smart home whose PIN is only for unlocking says so
 *  (`pin_unlock_only`). */
export function wantsCode(stateObj: HassEntity | undefined, service: string): boolean {
  if (!stateObj?.attributes.code_format) return false;
  return service === "unlock" || (service === "lock" && !stateObj.attributes.pin_unlock_only);
}

// MIRRORED: firmware/components/room_tiles/board.cpp (switch call) - a change here must be made there too.
/** What the tile's switch sends for a new on/off value (switch_action). */
export function switchCall(kind: TileKind, entity: string, on: boolean, stateObj?: HassEntity): Call | undefined {
  const t = { entity_id: entity };
  switch (kind) {
    case "onoff_light":
    case "dimmable_light":
    case "color_light":
      return { domain: "light", service: on ? "turn_on" : "turn_off", data: t };
    case "switch":
      // a switch tile is a switch or a helper (input_boolean): its own domain's action
      return { domain: entity.startsWith("input_boolean.") ? "input_boolean" : "switch", service: on ? "turn_on" : "turn_off", data: t };
    case "fan":
      return { domain: "fan", service: on ? "turn_on" : "turn_off", data: t };
    case "cover":
      return { domain: "cover", service: on ? "open_cover" : "close_cover", data: t };
    case "lock":
      return { domain: "lock", service: on ? "lock" : "unlock", data: t };
    case "climate":
      return { domain: "climate", service: on ? "turn_on" : "turn_off", data: t };
    case "water":
      if (!isPoolSensor(stateObj)) return undefined;
      // turn the body on / off (the Spa tile's heater follows per its
      // setting); only a Spa tile without a pump switches its heater
      switch (waterSwitch(stateObj!)) {
        case "body":
          return { domain: "room_tiles", service: "pool_set_on", data: { entity, on } };
        case "heater":
          return { domain: "room_tiles", service: "pool_set_heater", data: { entity, heater: on } };
        default:
          return undefined;
      }
    default:
      return undefined;
  }
}

// MIRRORED: firmware/components/room_tiles/board.cpp + board_kinds.cpp (hold times) - a change here must be made there too.
/** How long a tile holds the user's change before trusting HA again
 *  (settle_timeout_ms): lights 3 s, fans / climate 5 s, locks 10 s, covers 8 s
 *  to an end stop or 30 s to a mid position. */
export function settleMs(kind: TileKind, roller: boolean, row: number): number {
  switch (kind) {
    case "fan":
    case "climate":
      return 5000;
    case "water":
      return 20000;
    case "lock":
    case "switch": // a TV, a plug's appliance: often seconds before HA hears it's on
      return 10000;
    case "cover":
      return roller && row !== COV_OPEN_ROW && row !== COV_CLOSED_ROW ? 30000 : 8000;
    default:
      return 3000;
  }
}

// MIRRORED: firmware/components/room_tiles/board.cpp (switch tracks) - a change here must be made there too.
/** A tile's switch: its track's width (design px), its pictures, the words
 *  written on it (wording keys: off / on) and the theme colour that words on
 *  the "on" track use (switchText<Tone>, else switchText). */
export interface SwitchTrack {
  w: number;
  off: string;
  on: string;
  offWord: string;
  onWord: string;
  tone: string;
}

export function switchTrack(kind: TileKind, stateObj?: HassEntity): SwitchTrack | undefined {
  const onOff = { offWord: "switch.off", onWord: "switch.on" };
  switch (kind) {
    case "onoff_light":
    case "dimmable_light":
    case "color_light":
      return { w: 75, off: "track_switch_off", on: "track_switch_on", ...onOff, tone: "light" };
    case "switch":
      return { w: 75, off: "track_switch_off", on: "track_switch_on_raspberry", ...onOff, tone: "switch" };
    case "fan":
      return { w: 75, off: "track_switch_off", on: "track_switch_on_cyan", ...onOff, tone: "fan" };
    case "cover":
      return { w: 100, off: "track_switch_closed", on: "track_switch_open_green", offWord: "switch.closed", onWord: "switch.open", tone: "cover" };
    case "lock":
      return { w: 120, off: "track_switch_unlocked", on: "track_switch_locked_purple", offWord: "switch.unlocked", onWord: "switch.locked", tone: "lock" };
    case "climate": {
      const tone = climateTone(stateObj);
      return {
        w: 75,
        off: "track_switch_off",
        on: { heat: "track_switch_on_red", cool: "track_switch_on_blue", neutral: "track_switch_on_slate" }[tone],
        ...onOff,
        tone: tone === "neutral" ? "" : tone,
      };
    }
    case "water":
      // a pool / spa sensor whose body has nothing to switch: no switch
      if (isPoolSensor(stateObj) && !waterSwitch(stateObj!)) return undefined;
      return { w: 75, off: "track_switch_off", on: "track_switch_on_red", ...onOff, tone: "heat" };
    default:
      return undefined;
  }
}

// MIRRORED: firmware/components/room_tiles/board.cpp SWITCH_WORD_* - a change here must be made there too.
/** The word on a switch: in the part of the track the knob leaves free -
 *  from the knob (30 px + 6) to the track's round end (8 px in), centred. */
export const SWITCH_WORD = { insetKnob: 36, insetEnd: 8, sizes: [16, 15, 14, 13, 12, 11] } as const;

/** The word as drawn: capitals (firmware board.h upper()). */
export function switchWordText(word: string): string {
  return word.toUpperCase();
}

/** The word's size (design px): the first of SWITCH_WORD.sizes it fits at
 *  (`measure`: its width at a size, design px), else the smallest. */
export function switchWordSize(word: string, w: number, measure: (text: string, px: number) => number): number {
  const room = w - SWITCH_WORD.insetKnob - SWITCH_WORD.insetEnd;
  const text = switchWordText(word);
  return SWITCH_WORD.sizes.find((px) => measure(text, px) <= room) ?? SWITCH_WORD.sizes[SWITCH_WORD.sizes.length - 1];
}

/** A robot vacuum's icon: Matic's own for Matic robots (by the device's
 *  manufacturer), the generic round robot for every other brand. A tile on a
 *  sensor (not the vacuum itself) names its vacuum in a `vacuum` attribute. */
export function vacuumIcon(hass: HomeAssistant | undefined, entity: string | undefined): string {
  const named = entity && !entity.startsWith("vacuum.") ? hass?.states[entity]?.attributes.vacuum : undefined;
  const target = typeof named === "string" ? named : entity;
  const dev = target ? hass?.entities?.[target]?.device_id : undefined;
  const maker = dev ? hass?.devices?.[dev]?.manufacturer ?? "" : "";
  return /^matic\b/i.test(maker) ? "icon_matic" : "icon_robot_vacuum";
}

/** Covers that let people in (HA device class): one icon for all of them -
 *  a garage door, the common case - and never changed by one map tap. */
export const ENTRY_COVERS = ["garage", "gate", "door"];

export function isEntryCover(hass: HomeAssistant | undefined, entity: string | undefined): boolean {
  const cls = entity ? hass?.states[entity]?.attributes.device_class : undefined;
  return typeof cls === "string" && ENTRY_COVERS.includes(cls);
}

/** An appliance's icon (the tile picker, map markers - its tile has none):
 *  the laundry when it has a washer or dryer, else the dishwasher. */
export function applianceIcon(hass?: HomeAssistant, entity?: string): string {
  const units = entity ? hass?.states[entity]?.attributes?.units : undefined;
  const laundry =
    Array.isArray(units) && units.some((u) => u && typeof u === "object" && ["washer", "dryer"].includes(u.appliance));
  return laundry ? "icon_laundry" : "icon_dishwasher";
}

// MIRRORED: firmware/components/room_tiles/map_markers.cpp (marker icons) - a change here must be made there too.
/** The tile's type icon (bottom left), from the panel art. */
export function tileIcon(kind: TileKind, entity?: string, hass?: HomeAssistant): string | undefined {
  switch (kind) {
    case "onoff_light":
    case "dimmable_light":
    case "color_light":
      return "icon_light";
    case "fan":
      return "icon_fan";
    case "cover":
      return isEntryCover(hass, entity) ? "icon_garage" : "icon_blind";
    case "lock":
      return "icon_key";
    case "climate":
      return "icon_ac";
    case "water": {
      // the body's picture; the combined tile's follows the mode
      const a = entity ? hass?.states[entity]?.attributes : undefined;
      return (a?.mode ?? a?.body) === "spa" ? "icon_spa" : "icon_pool";
    }
    case "vacuum":
      return vacuumIcon(hass, entity);
    case "switch":
      return "icon_switch";
    case "scene":
      return "icon_scene";
    case "script":
      return "icon_script";
    case "music":
      return "icon_music";
    default:
      return undefined;
  }
}
