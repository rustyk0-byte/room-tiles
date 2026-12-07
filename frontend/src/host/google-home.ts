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

import type { FeedMessage, HassEntity, HomeAssistant } from "../types";

/** Matter's values, as the Home APIs give them. */
export interface GoogleTraits {
  onOff?: { on: boolean };
  /** LevelControl: 1..254 */
  level?: { level: number };
  /** ColorControl: mireds, hue / saturation 0..254 */
  color?: { mode?: "ct" | "hs"; mireds?: number; minMireds?: number; maxMireds?: number; hue?: number; saturation?: number };
  /** FanControl: 0..100, and how many speeds it has (none: any percent) */
  fan?: { percent: number; speeds?: number };
  /** WindowCovering: 0 = open .. 10000 = closed (Matter's lift, in 100ths of a percent) */
  covering?: { lift100ths: number };
  /** DoorLock */
  lock?: { state: "locked" | "unlocked" | "jammed" | "unknown" };
  /** Thermostat: temperatures in 100ths of a degree C */
  thermostat?: { mode: "off" | "heat" | "cool" | "auto"; current?: number; heat?: number; cool?: number; modes?: string[] };
}

export interface GoogleDevice {
  id: string;
  name: string;
  roomId?: string;
  /** Matter device type, e.g. "DimmableLight", "Fan", "WindowCovering", "DoorLock", "Thermostat", "OnOffPlugInUnit" */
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
  | { trait: "lock"; locked: boolean }
  | { trait: "thermostat"; mode?: string; heat?: number; cool?: number };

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
};

/** The HA domain a device shows as - undefined: not one Room Tiles shows. */
export function domainOf(d: GoogleDevice): string | undefined {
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
export function stateOf(d: GoogleDevice, entityId: string, fahrenheit: boolean): HassEntity {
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
      const open = 100 - Math.round((t.covering?.lift100ths ?? 0) / 100);
      a.current_position = open;
      state = open > 0 ? "open" : "closed";
      break;
    }
    case "lock":
      state = t.lock?.state === "locked" ? "locked" : t.lock?.state === "unlocked" ? "unlocked" : t.lock?.state === "jammed" ? "jammed" : "unknown";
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
  }
  if (d.online === false) state = "unavailable";
  return { entity_id: entityId, state, attributes: a };
}

/** HA-style entity ids from the devices' names ("Main Light" -> light.main_light), unique. */
export function entityIds(devices: GoogleDevice[]): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<string>();
  for (const d of devices) {
    const domain = domainOf(d);
    if (!domain) continue;
    const base = `${domain}.${d.name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "device"}`;
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}_${n}`;
    used.add(id);
    out.set(d.id, id);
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
      if (service === "lock" || service === "unlock") return [{ trait: "lock", locked: service === "lock" }];
      return service === "toggle" ? [{ trait: "lock", locked: isOn !== "locked" }] : [];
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

// ---- shown at once, held until the device reports -------------------------------

/** How long a command's values are shown before the device's own report
 *  (Google's cloud can take ~10 s for a cloud-linked device's first command). */
export const HOLD_MS = 20_000;

type Fields = Record<string, unknown>;
/** The trait fields a command sets (the values the device should report after it). */
export function expectedOf(cmd: GoogleCommand): Partial<Record<keyof GoogleTraits, Fields>> {
  switch (cmd.trait) {
    case "onOff": return { onOff: { on: cmd.on } };
    case "level": return { level: { level: cmd.level } };
    case "color": return { color: "mireds" in cmd ? { mode: "ct", mireds: cmd.mireds } : { mode: "hs", hue: cmd.hue, saturation: cmd.saturation } };
    case "fan": return { fan: { percent: cmd.percent } };
    case "covering": return { covering: { lift100ths: cmd.lift100ths } };
    case "lock": return { lock: { state: cmd.locked ? "locked" : "unlocked" } };
    case "thermostat": {
      const f: Fields = {};
      for (const k of ["mode", "heat", "cool"] as const) if (cmd[k] !== undefined) f[k] = cmd[k];
      return { thermostat: f };
    }
  }
}

const pick = (o: Fields | undefined, keys: string[]) => JSON.stringify(keys.map((k) => o?.[k]));

/** A command's values shown before the device reports them: each trait's are
 *  dropped when the device reports a change to those fields (rounded values
 *  count), or after HOLD_MS. */
export function holds(onExpire: () => void) {
  const held = new Map<string, Map<keyof GoogleTraits, { fields: Fields; before: string; timer: ReturnType<typeof setTimeout> }>>();
  const drop = (id: string, key: keyof GoogleTraits) => {
    const h = held.get(id);
    clearTimeout(h?.get(key)?.timer);
    h?.delete(key);
    if (h && !h.size) held.delete(id);
  };
  return {
    /** hold `cmd`'s values for `d` (its traits now: the "before") */
    hold(d: GoogleDevice, cmd: GoogleCommand): void {
      for (const [key, fields] of Object.entries(expectedOf(cmd)) as [keyof GoogleTraits, Fields][]) {
        const h = held.get(d.id) ?? new Map();
        const was = h.get(key);
        clearTimeout(was?.timer);
        const all = { ...was?.fields, ...fields };
        h.set(key, {
          fields: all,
          before: was?.before ?? pick(d.traits[key] as Fields, Object.keys(all)),
          timer: setTimeout(() => (drop(d.id, key), onExpire()), HOLD_MS),
        });
        held.set(d.id, h);
      }
    },
    /** the command failed: its values go */
    release(id: string, cmd: GoogleCommand): void {
      for (const key of Object.keys(expectedOf(cmd)) as (keyof GoogleTraits)[]) drop(id, key);
    },
    /** the device reported: the fields it changed stop being held */
    reported(d: GoogleDevice): void {
      for (const [key, h] of [...(held.get(d.id) ?? [])]) {
        if (pick(d.traits[key] as Fields, Object.keys(h.fields)) !== h.before) drop(d.id, key);
      }
    },
    /** the device as shown: its traits with the held values */
    view(d: GoogleDevice): GoogleDevice {
      const h = held.get(d.id);
      if (!h) return d;
      const traits: GoogleTraits = { ...d.traits };
      for (const [key, { fields }] of h) (traits as Record<string, Fields>)[key] = { ...(d.traits[key] as Fields), ...fields };
      return { ...d, traits };
    },
    clear(): void {
      for (const h of held.values()) for (const { timer } of h.values()) clearTimeout(timer);
      held.clear();
    },
  };
}

// ---- the hass -------------------------------------------------------------------

export interface GoogleHassOptions {
  /** Room Tiles' own data for this home (kept by the app): the feed */
  feed(): FeedMessage;
  /** an edit to Room Tiles' data (callService "room_tiles" / a websocket command) */
  roomTiles?(type: string, data: Record<string, unknown>): Promise<unknown>;
  /** the states changed: the dashboard gets this new hass */
  change(hass: HomeAssistant): void;
  fahrenheit?: boolean;
  language?: string;
}

/** The Google home's `hass`, kept current by the bridge's changes. */
export async function googleHass(bridge: GoogleBridge, opt: GoogleHassOptions): Promise<{ hass: HomeAssistant; stop(): void }> {
  const home = await bridge.home();
  const f = opt.fahrenheit ?? false;
  const byId = new Map(home.devices.map((d) => [d.id, d]));
  const ids = entityIds(home.devices);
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

  let hass: HomeAssistant;
  const publish = () => {
    hass = { ...hass, states: { ...states } };
    opt.change(hass);
  };
  const show = (d: GoogleDevice) => {
    const ent = ids.get(d.id);
    if (ent) states[ent] = stateOf(pending.view(d), ent, f);
  };
  // (a command shows at once; the device's report can take seconds)
  const pending = holds(() => {
    for (const d of byId.values()) show(d);
    publish();
  });

  const targets = (data?: Record<string, any>, target?: Record<string, any>): string[] => {
    const v = target?.entity_id ?? data?.entity_id;
    return Array.isArray(v) ? v : v ? [v] : [];
  };

  hass = {
    states: { ...states },
    entities,
    devices,
    areas,
    services: {},
    user: { is_admin: true },
    language: opt.language ?? "en",
    locale: { language: opt.language ?? "en", time_format: "language", time_zone: "local" },
    config: { time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone },
    async callService(domain, service, data, target) {
      if (domain === "room_tiles") return opt.roomTiles?.(service, data ?? {});
      const { entity_id: _, ...rest } = data ?? {};
      await Promise.all(
        targets(data, target).map(async (ent) => {
          const d = byId.get(device.get(ent) ?? "");
          if (!d) return;
          const cmds = commandsFor(pending.view(d), domain, service, rest, f);
          for (const cmd of cmds) pending.hold(byId.get(d.id)!, cmd);
          show(d);
          publish();
          try {
            for (const cmd of cmds) await bridge.command(d.id, cmd);
          } catch (e) {
            for (const cmd of cmds) pending.release(d.id, cmd);
            show(byId.get(d.id)!);
            publish();
            throw e;
          }
        }),
      );
      return {};
    },
    connection: {
      async subscribeMessage(callback: (msg: any) => void, msg: Record<string, unknown>) {
        if (msg.type === "room_tiles/subscribe") setTimeout(() => callback(opt.feed()), 0);
        return async () => {};
      },
      async sendMessagePromise<T>(msg: Record<string, unknown>): Promise<T> {
        const { type, ...rest } = msg;
        return (await opt.roomTiles?.(String(type).replace(/^room_tiles\//, ""), rest)) as T;
      },
    },
    formatEntityState: (s: HassEntity) => s.state,
  };

  const stop = bridge.onChange((d) => {
    const ent = ids.get(d.id);
    if (!ent) return;
    byId.set(d.id, d);
    pending.reported(d);
    show(d);
    publish();
  });
  return {
    hass,
    stop: () => {
      stop();
      pending.clear();
    },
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
      }
      const copy = structuredClone(d);
      for (const cb of subs) cb(copy);
    },
  };
}
