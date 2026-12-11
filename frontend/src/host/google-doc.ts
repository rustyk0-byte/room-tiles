// A Google home's house, kept by the app (data/local-shared.ts) - there is no
// HA integration to keep it, so the app follows the integration's own rules
// (core/house.ts, core/boards.ts, core/kinds.ts, core/short-name.ts - each a
// MIRRORED twin of the Python, checked against the same cases) as the home
// changes: rooms added / renamed / removed, a shown room's automatic boards
// once, new devices into the tile list, a new room's square on the maps.
// Appliances: the washers, dryers and dishwashers the home has are offered on
// the Appliances page (foundAppliances); pools and robot vacuum profiles need
// Home Assistant.

import { lightsByArea, resolve, resolveAll } from "../core/area-lights";
import { syncMaps } from "../core/mapgen";
import { ANY_VACUUM, MAX_PHOTOS, isVacuumArea, newVacuumArea, vacuumOn } from "../core/model";
import { areaOrder, boardOrder, tileItem, type Item } from "../core/boards";
import { catalogNew, fillShown, flagShortNames, followEntityName, pruneLights, syncAreaList, applianceEntity, robotEntity, type HomeArea, type House, type HouseHome } from "../core/house";
import type { SharedDoc } from "../data/shared-data";
import type { HomeBag } from "../data/local-shared";
import type { ApplianceProfile, ApplianceUnitProfile, HomeAssistant, RoomTilesDoc } from "../types";
import { token } from "../words";
import { entityIds, type GoogleDevice } from "./google-home";
import { foundRobots, vacuumAreas } from "./google-vacuum";
import type { VacuumAreas } from "../types";

/** The entity id the app gave each Google device (device id -> entity id),
 *  kept with the house: the boards name entities, so a device keeps its id
 *  when it's renamed. `added`: entities new since the house last saw the
 *  home (none on the first open: the home's devices aren't "new"). */
export function deviceIds(devices: GoogleDevice[], home: HomeBag): { ids: Map<string, string>; added: string[] } {
  const first = !home.ids || typeof home.ids !== "object";
  const known = new Map(Object.entries(first ? {} : (home.ids as Record<string, unknown>)).filter((e): e is [string, string] => typeof e[1] === "string"));
  const ids = entityIds(devices, known);
  return { ids, added: first ? [] : [...ids].filter(([dev]) => !known.has(dev)).map(([, ent]) => ent) };
}

/** The ids into the house's bookkeeping; true if they changed. */
export function keepIds(home: HomeBag, ids: Map<string, string>): boolean {
  const now = Object.fromEntries([...ids].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  if (JSON.stringify(home.ids) === JSON.stringify(now)) return false;
  home.ids = now;
  return true;
}

/** Each device's room in the home now: entity id -> Google's room id (the
 *  devices in no room left out) - kept with the house as `bag.rooms`, so
 *  the next open can tell what moved (roomMoves). */
export function deviceRooms(hass: HomeAssistant, ids: Map<string, string>): Record<string, string> {
  const out: [string, string][] = [];
  for (const [dev, ent] of ids) {
    const room = hass.devices?.[dev]?.area_id;
    if (room) out.push([ent, room]);
  }
  return Object.fromEntries(out.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** The home's rooms now: Google's room id -> its name - kept with the house
 *  as `bag.roomNames`, so a room deleted and made again with the same name
 *  (a new id) is still the room its devices go back to (roomMoves). */
export function roomNames(hass: HomeAssistant): Record<string, string> {
  return Object.fromEntries(
    Object.values(hass.areas ?? {})
      .map((a) => [a.area_id, a.name] as [string, string])
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}

/** Rooms changed by many devices at once - what relinking a service in
 *  Google Home does (its devices come back as new, all in one room): at
 *  least MOVED_MIN moved from a room that's still there, and most of them
 *  came back with new Google ids, or they're MOVED_SHARE of the devices, or
 *  INTO_ONE went into one room that was there before. One or two moved: the
 *  user did that - just followed. */
export const MOVED_MIN = 3;
export const MOVED_SHARE = 0.3;
export const INTO_ONE = 5;

/** A device in another room than the one it goes back to. */
export interface RoomMove {
  /** its Google id, its entity id and name */
  device: string;
  entity: string;
  name: string;
  /** the room it's in now (null: no room) and the room it goes back to (ids) */
  now: string | null;
  back: string;
}

export interface RoomMoves {
  /** ask the user: put them back, or keep the new rooms */
  ask: boolean;
  /** the devices in other rooms (by name) */
  moves: RoomMove[];
}

/** What moved since the house last saw the home (bag.rooms, bag.roomNames,
 *  bag.ids as they were - before keepIds). `ids`: the devices now (device id
 *  -> entity id). A room that's gone: the room with its name now, if one has
 *  (made again), else its devices aren't counted - nor a device that's gone.
 *  `any`: asked for even one (a copy restored: the user wants that one back). */
export function roomMoves(bag: HomeBag, hass: HomeAssistant, ids: Map<string, string>, opt: { any?: boolean } = {}): RoomMoves {
  const was = bag.rooms && typeof bag.rooms === "object" ? (bag.rooms as Record<string, unknown>) : null;
  if (!was) return { ask: false, moves: [] }; // (the first open with rooms kept: nothing to compare)
  const oldIds = new Set(bag.ids && typeof bag.ids === "object" ? Object.keys(bag.ids as object) : []);
  const rooms = new Set(Object.keys(hass.areas ?? {}));
  // (a gone room's name -> the room with that name now, if just one has it)
  const named = bag.roomNames && typeof bag.roomNames === "object" ? (bag.roomNames as Record<string, unknown>) : {};
  const key = (name: unknown) => (typeof name === "string" ? name.trim().toLocaleLowerCase() : "");
  const byName = new Map<string, string | null>();
  for (const a of Object.values(hass.areas ?? {})) byName.set(key(a.name), byName.has(key(a.name)) ? null : a.area_id);
  const room = (id: string): string | undefined => (rooms.has(id) ? id : (byName.get(key(named[id])) ?? undefined));
  const known = new Set(Object.values(was).flatMap((r) => (typeof r === "string" && room(r) ? [room(r)!] : [])));
  const moves: RoomMove[] = [];
  const into = new Map<string, number>();
  let compared = 0;
  let newIds = 0;
  for (const [dev, ent] of ids) {
    const back = typeof was[ent] === "string" ? room(was[ent] as string) : undefined;
    if (!back) continue; // (new, or its room is gone)
    compared++;
    const now = hass.devices?.[dev]?.area_id ?? null;
    if (now === back) continue;
    if (!oldIds.has(dev)) newIds++;
    const name = String(hass.states[ent]?.attributes?.friendly_name ?? ent);
    moves.push({ device: dev, entity: ent, name, now, back });
    if (now && known.has(now)) into.set(now, (into.get(now) ?? 0) + 1);
  }
  moves.sort((a, b) => a.name.localeCompare(b.name));
  const n = moves.length;
  const many = n >= MOVED_MIN && (newIds * 2 > n || n >= compared * MOVED_SHARE || Math.max(0, ...into.values()) >= INTO_ONE);
  return { ask: opt.any ? n > 0 : many, moves };
}

/** The devices picked to go back, by the room each goes back to (one move per room). */
export function backByRoom(moves: RoomMove[], picked: Iterable<string>): Map<string, string[]> {
  const want = new Set(picked);
  const out = new Map<string, string[]>();
  for (const m of moves) if (want.has(m.device)) out.set(m.back, [...(out.get(m.back) ?? []), m.device]);
  return out;
}

/** The home's rooms, in Room Tiles' order. */
export function homeRooms(hass: HomeAssistant): HomeArea[] {
  const rooms = Object.values(hass.areas ?? {}).map((a) => ({ id: a.area_id, name: a.name, floor: (a as { floor_id?: string | null }).floor_id ?? null }));
  return areaOrder(rooms).map((a) => [a.id, a.name, a.floor]);
}

/** What can be a tile, with its room (defaults.py area_tiles: the entity's
 *  own room, else its device's). */
export function homeItems(hass: HomeAssistant): [string, Item | null, string | null][] {
  return Object.entries(hass.entities ?? {}).map(([id, e]) => {
    const attrs = hass.states[id]?.attributes;
    const room = e.area_id || (e.device_id && hass.devices?.[e.device_id]?.area_id) || null;
    // (defaults.py owned_devices: every vacuum is set up, found or ignored -
    // its Room Tiles tile stands for it, never the vacuum itself)
    return [id, id.startsWith("vacuum.") ? null : tileItem(id, attrs, attrs?.friendly_name || id), room];
  });
}

/** The house in step with the home (the integration's __init__.py
 *  refresh: sync.py sync_areas, Area lights choices of lights gone dropped,
 *  defaults.py fill_defaults, flag_short_names; then catalog_new and a
 *  renamed device's short name following it): `added` = entities new since
 *  the house last saw the home; `bag.names`: each entity's name then. A new
 *  house shows the rooms that have something Room Tiles can show (Home
 *  Assistant: the areas the user ticks at setup). True if anything changed. */
export function syncHouse(house: SharedDoc, hass: HomeAssistant, added: string[], lang: string, bag: HomeBag = {}): boolean {
  const items = homeItems(hass);
  const rooms = homeRooms(hass);
  const withItems = new Set(items.filter(([, it, room]) => it && room).map(([, , room]) => room));
  const first = house.areas.length ? null : { areas: rooms.filter(([id]) => withItems.has(id)).map(([id]) => id), auto_add_areas: false };
  const sync = syncAreaList(house, rooms, first, lang);
  let changed = sync.changed;
  // a starter map (Google Home has no floors: one "Home" map), a new room's square on it
  if (syncMaps(house, sync.added, [], (key) => token(key, lang))) changed = true;
  if (pruneLights(house, lightsByArea(hass), (e) => Boolean(hass.entities?.[e] || hass.states[e])).length) changed = true;
  // every vacuum area stands for itself here (no room - the vacuum's rooms are matched to it)
  if (ownVacuumAreas(house)) changed = true;
  const home = houseHome(hass, lang, house);
  if (fillShown(house, home).size) changed = true;
  const fresh = new Set(added);
  if (catalogNew(house, items.filter(([id]) => fresh.has(id)), lang).size) changed = true;
  // a device renamed in the home: its short name follows (not on the first open)
  const was = bag.names && typeof bag.names === "object" ? (bag.names as Record<string, unknown>) : null;
  const names = Object.fromEntries(items.map(([id]) => [id, home.entity(id).name]));
  for (const [id, name] of Object.entries(names)) {
    if (was && Object.hasOwn(was, id) && was[id] !== name && followEntityName(house, id, name, lang).length) changed = true;
  }
  if (JSON.stringify(was) !== JSON.stringify(names)) (bag.names = names), (changed = true);
  if (flagShortNames(house)) changed = true;
  return changed;
}

/** What the home tells the house's edits (core/house.ts HouseHome): each
 *  room's devices that can be tiles, Room Tiles' own tiles of `house`
 *  included; an entity's kind, name and room. */
export function houseHome(hass: HomeAssistant, lang: string, house?: Pick<House, "appliances" | "robots">): HouseHome {
  const roomOf = (id: string | null | undefined): string | null => {
    const e = id ? hass.entities?.[id] : undefined;
    return e?.area_id || (e?.device_id && hass.devices?.[e.device_id]?.area_id) || null;
  };
  return {
    // (defaults.py _area_items: own_tiles too - also those not registered yet, placed by their source's room)
    items(area) {
      const mine = homeItems(hass).filter(([, it, room]) => it && room === area.id).map(([, it]) => it!);
      const have = new Set(mine.map((it) => it[0]));
      for (const ap of house?.appliances ?? []) {
        const ent = applianceEntity(ap.id);
        if (!have.has(ent) && (roomOf(ent) || roomOf(ap.units[0]?.status)) === area.id) have.add(ent), mine.push([ent, "appliance", ap.name, false]);
      }
      for (const rb of house?.robots ?? []) {
        const ent = robotEntity(rb.id);
        if (!have.has(ent) && (roomOf(ent) || roomOf(rb.vacuum)) === area.id) have.add(ent), mine.push([ent, "vacuum", rb.name, false]);
      }
      // (Google Home has no "<Area> Lights" light of Room Tiles' own: no first tile)
      return [null, boardOrder(mine)];
    },
    entity(id) {
      const attrs = hass.states[id]?.attributes;
      const name = attrs?.friendly_name || id;
      return { kind: tileItem(id, attrs, name)?.[1] ?? null, name };
    },
    // (defaults.py entity_area: its own room, else its device's)
    area: roomOf,
    lang,
    word: (key) => token(key, lang),
    rooms: () => homeRooms(hass).map(([id, name, floor]) => ({ id, name, floor })),
    // (defaults.py _marker_entity: no "<Area> Lights" light of Room Tiles' own here - the room's one light)
    marker(area) {
      const lights = resolve(hass, area, lightsByArea(hass));
      return lights.length === 1 ? lights[0] : null;
    },
  };
}

/** What the home works out from the house (the integration's feed beside the
 *  shared data): each area's lights button, the devices found to set up,
 *  each vacuum's rooms (`raw`: each device as Google reports it). */
export function homeView(house: SharedDoc, hass: HomeAssistant, homeId = "", lang = "en", raw?: (entity: string) => GoogleDevice | undefined): Partial<RoomTilesDoc> {
  const found = foundAppliances(house, hass, lang);
  const robots = foundRobots(house, hass);
  return {
    area_lights: resolveAll(hass, house.areas),
    max_photos: MAX_PHOTOS,
    home_id: homeId,
    appliance_found: found.offered,
    robot_found: robots.offered as RoomTilesDoc["robot_found"],
    ignored_found: { appliances: found.ignored, pools: [], robots: robots.ignored as NonNullable<RoomTilesDoc["ignored_found"]>["robots"] },
    vacuums: homeVacuums(house, hass, raw),
  };
}

/** A Google home's vacuum areas are every vacuum's and stand for
 *  themselves: one drawn for one vacuum, or with a room (or none), becomes
 *  every vacuum's with an id of its own - a vacuum's rooms matched to its old
 *  id follow it. True if any changed. */
export function ownVacuumAreas(house: Pick<SharedDoc, "maps" | "robots">): boolean {
  let changed = false;
  const moved = new Map<string, string>();
  for (const m of (house.maps ?? []) as { zones?: { vacuum?: string | null; area: string | null }[] }[]) {
    for (const z of m.zones ?? []) {
      if (!z.vacuum || (z.vacuum === ANY_VACUUM && isVacuumArea(z.area))) continue;
      const old = z.area;
      const own = old && old.startsWith(`${z.vacuum}#`) ? old : null; // (its own id, one vacuum's)
      z.area = (own && moved.get(own)) || newVacuumArea();
      if (own) moved.set(own, z.area);
      z.vacuum = ANY_VACUUM;
      changed = true;
    }
  }
  for (const rb of house.robots ?? []) {
    for (const [seg, to] of Object.entries(rb.rooms ?? {})) if (moved.has(to)) rb.rooms![seg] = moved.get(to)!;
  }
  return changed;
}

/** Every vacuum in the home with rooms: its rooms matched to the home's
 *  rooms and its vacuum areas on the maps (google-vacuum.ts vacuumAreas - by
 *  its profile when set up). */
export function homeVacuums(house: Pick<SharedDoc, "robots" | "maps">, hass: HomeAssistant, raw?: (entity: string) => GoogleDevice | undefined): Record<string, VacuumAreas> {
  const rooms = Object.values(hass.areas ?? {}).map((a) => ({ id: a.area_id, name: a.name }));
  const zones = (house.maps ?? []).flatMap((m) => (m as { zones?: { vacuum?: string | null; area: string | null; name: string }[] }).zones ?? []);
  const out: Record<string, VacuumAreas> = {};
  for (const id of Object.keys(hass.states)) {
    const v = id.startsWith("vacuum.") ? raw?.(id)?.traits.vacuum : undefined;
    if (!v?.areas?.length) continue;
    const name = String(hass.states[id].attributes.friendly_name ?? id);
    // (on the maps for this vacuum: rooms, and its own vacuum areas - vacqueue.ts roomsOf)
    const mine = zones.filter((z) => !z.vacuum || vacuumOn(z.vacuum, id));
    const placed = new Set(mine.map((z) => z.area).filter((a): a is string => !!a));
    const drawn = new Map<string, string>();
    for (const z of mine) if (z.vacuum && isVacuumArea(z.area) && !drawn.has(z.area!)) drawn.set(z.area!, z.name || z.area!);
    const list = [...drawn].map(([zid, nm]) => ({ id: zid, name: nm })).sort((a, b) => a.name.localeCompare(b.name));
    out[id] = vacuumAreas(id, name, v, (house.robots ?? []).find((r) => r.vacuum === id), rooms, placed, list);
  }
  return out;
}

type Found = ApplianceProfile & { notes: [] };

/** The washers, dryers and dishwashers in the home not set up yet, for the
 *  Appliances page - as the integration finds them in HA
 *  (appliance_detect.py find_appliances): each on its own, except exactly one
 *  washer and one dryer, offered as one Laundry tile (the dryer on top).
 *  `ignored`: the ones the user ignored (ops.py device_keys: the units'
 *  status entities). */
export function foundAppliances(house: SharedDoc, hass: HomeAssistant, lang: string): { offered: Found[]; ignored: Found[] } {
  const word = (key: string) => token(key, lang);
  const known = new Set((house.appliances ?? []).flatMap((a) => a.units.map((u) => u.status)));
  const unit = (kind: string, status: string): ApplianceUnitProfile => ({
    id: kind,
    label: word(`names.${kind}`),
    appliance: kind as ApplianceUnitProfile["appliance"],
    preset: `matter_${kind}`,
    status,
    time: null,
    door: null,
    door_clears: true,
    finished: "done",
    clear: [],
    drawer: false,
    overrides: {},
  });
  const machines = Object.values(hass.states)
    .filter((st) => typeof st.attributes.machine === "string" && !known.has(st.entity_id))
    .sort((a, b) => (a.entity_id < b.entity_id ? -1 : a.entity_id > b.entity_id ? 1 : 0));
  let found: (Found & { device: string })[] = machines.map((st) => {
    const kind = String(st.attributes.machine);
    return { id: kind, name: word(`names.${kind}`), units: [unit(kind, st.entity_id)], notes: [], device: String(st.attributes.friendly_name ?? kind) };
  });
  const washers = found.filter((f) => f.units[0].appliance === "washer");
  const dryers = found.filter((f) => f.units[0].appliance === "dryer");
  if (washers.length === 1 && dryers.length === 1) {
    const washer = washers[0].units[0];
    washer.finished = "waiting";
    washer.clear = ["unit:dryer"];
    const laundry = { id: "laundry", name: word("names.laundry"), units: [dryers[0].units[0], washer], notes: [] as [], device: word("names.laundry") };
    found = [...found.filter((f) => f !== washers[0] && f !== dryers[0]), laundry];
  }
  // several of a kind: each (and its part on a shared tile) named after its
  // machine - two drawers read "Upper Drawer" / "Lower Drawer"; ids unique,
  // also against those set up
  const names = found.map((f) => f.name);
  const taken = new Set((house.appliances ?? []).map((a) => a.id));
  const out: Found[] = found.map(({ device, ...f }) => {
    if (names.filter((n) => n === f.name).length > 1) {
      f.name = device;
      if (f.units.length === 1) f.units[0].label = device;
    }
    let id = f.id;
    for (let n = 2; taken.has(id); n++) id = `${f.id}_${n}`;
    taken.add(id);
    return { ...f, id };
  });
  const ignored = new Set(house.ignored ?? []);
  const isIgnored = (f: Found) => f.units.every((u) => ignored.has(u.status));
  return { offered: out.filter((f) => !isIgnored(f)), ignored: out.filter(isIgnored) };
}
