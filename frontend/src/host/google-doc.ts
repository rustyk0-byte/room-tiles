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
import { MAX_PHOTOS } from "../core/model";
import { areaOrder, boardOrder, tileItem, type Item } from "../core/boards";
import { catalogNew, fillShown, flagShortNames, followEntityName, pruneLights, syncAreaList, applianceEntity, type HomeArea, type House, type HouseHome } from "../core/house";
import type { SharedDoc } from "../data/shared-data";
import type { HomeBag } from "../data/local-shared";
import type { ApplianceProfile, ApplianceUnitProfile, HomeAssistant, RoomTilesDoc } from "../types";
import { token } from "../words";
import { entityIds, type GoogleDevice } from "./google-home";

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
    return [id, tileItem(id, attrs, attrs?.friendly_name || id), room];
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
export function houseHome(hass: HomeAssistant, lang: string, house?: Pick<House, "appliances">): HouseHome {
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
 *  shared data): each area's lights button. */
export function homeView(house: SharedDoc, hass: HomeAssistant, homeId = "", lang = "en"): Partial<RoomTilesDoc> {
  const found = foundAppliances(house, hass, lang);
  return {
    area_lights: resolveAll(hass, house.areas),
    max_photos: MAX_PHOTOS,
    home_id: homeId,
    appliance_found: found.offered,
    ignored_found: { appliances: found.ignored, pools: [], robots: [] },
  };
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
