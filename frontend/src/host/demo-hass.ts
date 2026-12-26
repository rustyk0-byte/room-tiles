// The demo's Home Assistant: a made-up home that acts like a real one, for a
// page without HA - the browser demo (demo.ts), later the apps' "Try the
// demo". tools/demo/make_demo.py writes what Room Tiles sends the dashboard
// for that home (data/*.json); this plays the part of HA: the states, the
// feed, and what a tap does (a light on, a blind down...). Room Tiles' own
// edits (tiles, maps, settings) aren't saved anywhere - on.unsaved() says one
// was made, for the page to show.

import { toggleAreaLights } from "../core/area-lights";
import { dayAt, daysText, isoDay, parseIsoDay } from "../core/calendar-days";
import type { FeedMessage, HassEntity, HomeAssistant } from "../types";

export interface DemoData {
  feed: FeedMessage;
  states: Record<string, HassEntity>;
  entities: HomeAssistant["entities"];
  devices: HomeAssistant["devices"];
  meta: DemoMeta;
  /** the folder the home came from (its photos are in <base>photos/) */
  base?: string;
}

export interface DemoMeta {
  made: string; // (when it was made: an ISO time)
  today?: string; // (the home's day then: "2026-12-16" - the calendar's texts are for it)
  start?: string;
}

export async function loadDemoHome(base = "data/"): Promise<DemoData> {
  // (asked fresh each time: a web host may tell the browser to keep files for weeks)
  const get = async (name: string) => (await fetch(`${base}${name}.json`, { cache: "no-cache" })).json();
  const [feed, states, entities, devices, meta] = await Promise.all(
    ["feed", "states", "entities", "devices", "meta"].map(get),
  );
  return { feed, states, entities, devices, meta, base };
}

/** The home as if it was made a moment ago: every time in it (a finish time)
 *  moved by how long ago the demo was built; Room Tiles' dated texts moved
 *  to today - the calendar's days (moon, holidays: worked out again, as a
 *  Google home does) and events, the weather's hours and days. */
export function moveTimes(states: Record<string, HassEntity>, meta: DemoMeta, at = Date.now()): void {
  const shift = at - Date.parse(meta.made);
  if (!Number.isFinite(shift)) return;
  const today = dayAt(at);
  const days = meta.today && /^\d{4}-\d\d-\d\d$/.test(meta.today) ? today - parseIsoDay(meta.today) : 0;
  const moveDay = (t: string) => (/^\d{4}-\d\d-\d\d/.test(t) ? isoDay(parseIsoDay(t.slice(0, 10)) + days) + t.slice(10) : t);
  const nextHour = (new Date(at).getHours() + 1) % 24;
  const weekday = new Date(at).getDay();
  for (const s of Object.values(states)) {
    const a = s.attributes ?? {};
    if (a.device_class === "timestamp" && !Number.isNaN(Date.parse(s.state))) s.state = new Date(Date.parse(s.state) + shift).toISOString();
    if (s.entity_id === "sensor.room_tiles_calendar" && typeof a.days === "string") {
      // (sunrise / sunset: the made ones - a few days don't change them much)
      const sun = a.days.split(";").map((d: string) => d.split(",").slice(3, 5).join(","));
      a.days = daysText(today, undefined, a.country || undefined)
        .split(";")
        .map((d, i) => `${d.split(",").slice(0, 3).join(",")},${sun[i] ?? ","}`)
        .join(";");
      s.state = isoDay(today);
      if (typeof a.tides === "string") a.tides = a.tides.split(";").map((x: string) => x.replace(/,(.*)$/, (_m: string, t: string) => `,${moveDay(t)}`)).join(";");
    } else if (s.entity_id.startsWith("sensor.room_tiles_calendar_") && typeof a.events === "string") {
      a.events = a.events
        .split(";")
        .map((e: string) => e.split("|").map((f, i) => (i < 2 ? moveDay(f) : f)).join("|"))
        .join(";");
    } else if (s.entity_id.startsWith("sensor.room_tiles_weather_")) {
      // (the hours from the next one, the days from today)
      const turn = (text: unknown, first: number, n: number) => {
        const rows = String(text ?? "").split(";").filter(Boolean);
        const from = Number(rows[0]?.split(",")[0]);
        if (!Number.isFinite(from)) return text;
        return rows.map((r) => r.replace(/^\d+/, (h) => String((((Number(h) - from + first) % n) + n) % n))).join(";");
      };
      a.hours = turn(a.hours, nextHour, 24);
      a.days = turn(a.days, weekday, 7);
    }
  }
}

// ---- what a tap does -------------------------------------------------------------

type Attrs = Record<string, any>;

/** The entities a call is for (data.entity_id or target.entity_id). */
function targets(data?: Attrs, target?: Attrs): string[] {
  const ids = target?.entity_id ?? data?.entity_id;
  return Array.isArray(ids) ? ids : ids ? [ids] : [];
}

/** The demo's made-up songs, for skipping (the first is make_demo.py's). */
const SONGS: [title: string, artist: string][] = [
  ["Midnight Train to the Edge of the World", "The Paper Lanterns & Friends"],
  ["Slow Tide", "Harbor Lights"],
  ["Lemon Trees in December", "Ada Finch"],
];

/** An entity's new state after `domain.service` - null: nothing to change. */
function apply(s: HassEntity, domain: string, service: string, data: Attrs): HassEntity | null {
  const a = { ...s.attributes };
  let state = s.state;
  const on = state !== "off" && state !== "closed" && state !== "locked";
  const want = service === "toggle" ? !on : service === "turn_on" || service === "open_cover" || service === "unlock";
  const kind = s.entity_id.split(".", 1)[0];
  switch (kind) {
    case "light":
      if (service === "turn_on" || (service === "toggle" && want)) {
        state = "on";
        if (data.brightness_pct !== undefined) a.brightness = Math.round((Number(data.brightness_pct) * 255) / 100);
        if (data.brightness !== undefined) a.brightness = Number(data.brightness);
        if (a.brightness === undefined || a.brightness === null) a.brightness = 255;
        if (data.hs_color) {
          a.hs_color = data.hs_color;
          a.color_mode = "hs";
        }
        if (data.color_temp_kelvin) {
          a.color_temp_kelvin = data.color_temp_kelvin;
          a.color_mode = "color_temp";
        }
      } else if (service === "turn_off" || service === "toggle") {
        state = "off";
        a.brightness = null;
      } else return null;
      break;
    case "switch":
      if (["turn_on", "turn_off", "toggle"].includes(service)) state = want ? "on" : "off";
      else return null;
      break;
    case "fan":
      if (service === "set_percentage") {
        a.percentage = Number(data.percentage) || 0;
        state = a.percentage > 0 ? "on" : "off";
      } else if (["turn_on", "turn_off", "toggle"].includes(service)) {
        state = want ? "on" : "off";
        a.percentage = want ? a.percentage || 50 : 0;
      } else return null;
      break;
    case "cover":
      if (service === "set_cover_position") a.current_position = Number(data.position) || 0;
      else if (service === "open_cover" || (service === "toggle" && want)) a.current_position = 100;
      else if (service === "close_cover" || service === "toggle") a.current_position = 0;
      else if (service === "stop_cover") return null;
      else return null;
      state = a.current_position > 0 ? "open" : "closed";
      break;
    case "lock":
      if (service === "lock" || service === "unlock") state = service === "lock" ? "locked" : "unlocked";
      else if (service === "toggle") state = on ? "locked" : "unlocked";
      else return null;
      break;
    case "climate":
      if (service === "set_temperature") {
        for (const k of ["temperature", "target_temp_low", "target_temp_high"]) if (data[k] !== undefined) a[k] = data[k];
        if (data.hvac_mode) state = data.hvac_mode;
      } else if (service === "set_hvac_mode") state = data.hvac_mode;
      else return null;
      break;
    case "media_player":
      if (service === "media_play") state = "playing";
      else if (service === "media_pause") state = "paused";
      else if (service === "volume_set") a.volume_level = Number(data.volume_level) || 0;
      else if (service === "media_next_track" || service === "media_previous_track") {
        const i = SONGS.findIndex(([title]) => title === a.media_title);
        [a.media_title, a.media_artist] = SONGS[(i + (service === "media_next_track" ? 1 : SONGS.length - 1)) % SONGS.length];
        state = "playing";
      } else return null;
      break;
    default:
      return null;
  }
  return { ...s, state, attributes: a };
}

// ---- the home's HA ---------------------------------------------------------------

export interface DemoEvents {
  /** the states changed: the dashboard gets this new hass */
  change(hass: HomeAssistant): void;
  /** a Room Tiles edit (not saved anywhere) */
  unsaved(): void;
}

/** The made-up home's `hass` (types.ts HomeAssistant). */
export function demoHass(data: DemoData, on: DemoEvents): HomeAssistant {
  let states = data.states;
  const unsaved = () => on.unsaved();

  const areas: HomeAssistant["areas"] = {};
  for (const a of (data.feed as any).data?.areas ?? []) areas![a.id] = { area_id: a.id, name: a.name };

  const set = (next: Record<string, HassEntity>) => {
    states = next;
    on.change({ ...hass, states });
  };

  /** Room Tiles' area lights (a light group of its own): its members too. */
  const members = (id: string): string[] => {
    const m = states[id]?.attributes?.entity_id;
    return Array.isArray(m) && id.startsWith("light.") ? m : [];
  };

  const hass: HomeAssistant = {
    states,
    entities: data.entities,
    devices: data.devices,
    areas,
    services: {},
    user: { is_admin: true },
    language: "en",
    locale: { language: navigator.language || "en", time_format: "language", time_zone: "local" },
    config: { time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone },
    async callService(domain, service, svcData, target) {
      if (domain === "room_tiles" && service === "area_lights") {
        // the area's lights button (core/area-lights.ts, as the integration does)
        return toggleAreaLights(hass, (data.feed as any).data?.area_lights?.[String(svcData?.area)] ?? []);
      }
      if (domain === "room_tiles" && service === "clear_appliance") {
        // a tap on a finished unit empties it
        const entity = Object.keys(states).find((id) => states[id].attributes?.appliance === svcData?.appliance);
        if (!entity) return {};
        const s = states[entity];
        const units = (s.attributes.units ?? []).map((u: Attrs) =>
          u.id === svcData?.unit ? { ...u, phase: "idle", running: false, status: "", status_word: "", time_left: "", minutes: null } : u,
        );
        const busy = units.some((u: Attrs) => u.phase !== "idle");
        set({ ...states, [entity]: { ...s, state: busy ? s.state : "idle", attributes: { ...s.attributes, units } } });
        return {};
      }
      if (domain === "room_tiles" && service === "vacuum_queue" && svcData?.action === "mode") {
        // the queue's cleaning choice (the integration keeps it on the robot sensor)
        const entity = Object.keys(states).find((id) => states[id].attributes?.robot === svcData?.robot);
        if (!entity) return {};
        const s = states[entity];
        set({ ...states, [entity]: { ...s, attributes: { ...s.attributes, mode: svcData?.mode } } });
        return {};
      }
      if (domain === "room_tiles") {
        unsaved();
        return {};
      }
      const next = { ...states };
      for (const id of targets(svcData, target)) {
        const d = domain === "homeassistant" ? id.split(".", 1)[0] : domain;
        for (const one of [id, ...members(id)]) {
          const s = next[one] && apply(next[one], d, service, svcData ?? {});
          if (s) next[one] = s;
        }
      }
      // every light group (Room Tiles' area lights): on when any member is
      for (const [gid, g] of Object.entries(next)) {
        const m = gid.startsWith("light.") ? g.attributes?.entity_id : undefined;
        if (Array.isArray(m) && m.length) next[gid] = { ...g, state: m.some((x: string) => next[x]?.state === "on") ? "on" : "off" };
      }
      set(next);
      return {};
    },
    connection: {
      async subscribeMessage(callback: (msg: any) => void, msg: Record<string, unknown>) {
        if (msg.type === "room_tiles/subscribe") setTimeout(() => callback(data.feed), 0);
        return async () => {};
      },
      async sendMessagePromise<T>(): Promise<T> {
        unsaved();
        return {} as T;
      },
    },
    formatEntityState: (s: HassEntity) => s.state,
    /** the room photos' pictures (photos.ts photoUrl): the demo's own files
     *  in <base>photos/ (make_demo.py), the whole picture for every size */
    async fetchWithAuth(path: string): Promise<Response> {
      const m = /\/api\/room_tiles\/photo\/([a-z0-9_]+-[0-9a-f]{8}\.jpg)/.exec(path);
      return m ? fetch(`${data.base ?? "data/"}photos/${m[1]}`) : new Response(null, { status: 404 });
    },
  } as HomeAssistant;
  return hass;
}
