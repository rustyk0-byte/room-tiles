// Room Tiles' data for a Google home, made in the app (there is no HA
// integration to keep it). A new home's starting data by the integration's
// own rules (core/boards.ts, core/kinds.ts, core/short-name.ts - each a
// MIRRORED twin of the Python, checked against the same cases): rooms in
// Room Tiles' order, automatic boards, short names, the catalog. Not yet
// (porting plan G4): the document kept and edited in the app, maps, photos.

import { areaOrder, boardItems, boardOrder, defaultBoard, LAYOUTS, startLayout, tileItem, type Item } from "../core/boards";
import { suggest } from "../core/short-name";
import { language } from "../i18n";
import { PAYLOAD_SCHEMA, type Area, type CatalogEntry, type FeedMessage, type HomeAssistant, type Layout, type RoomTilesDoc } from "../types";


/** The starting data for a Google home (already shaped as HA: google-home.ts).
 *  `lang`: the language short names are suggested in (Home Assistant: its
 *  own language; here: the app's). */
export function starterDoc(hass: HomeAssistant, lang = language()): RoomTilesDoc {
  // each room's tiles (defaults.py area_tiles: the entity's own room, else its device's)
  const inRoom = new Map<string, Item[]>();
  for (const [id, e] of Object.entries(hass.entities ?? {})) {
    const attrs = hass.states[id]?.attributes;
    const it = tileItem(id, attrs, attrs?.friendly_name || id);
    const room = e.area_id || (e.device_id && hass.devices?.[e.device_id]?.area_id);
    if (it && room) inRoom.set(room, [...(inRoom.get(room) ?? []), it]);
  }
  // (defaults.py fill_defaults: what's on a board joins the catalog)
  const catalog = new Map<string, CatalogEntry>();
  const rooms = areaOrder(Object.values(hass.areas ?? {}).map((a) => ({ id: a.area_id, name: a.name, floor: (a as { floor_id?: string | null }).floor_id ?? null })));
  const areas: Area[] = rooms.map((a) => {
    const items = boardOrder(inRoom.get(a.id) ?? []);
    const tiles = {} as Record<Layout, ReturnType<typeof defaultBoard>>;
    for (const [layout, count] of Object.entries(LAYOUTS) as [Layout, number][]) {
      tiles[layout] = defaultBoard(null, items, count);
      for (const [entity, kind, full] of boardItems(null, items, count)) {
        if (catalog.has(entity)) continue;
        const [short_name, review] = suggest(full, lang);
        catalog.set(entity, { entity, kind, short_name, review, auto: false });
      }
    }
    const [short_name, review] = suggest(a.name, lang);
    return {
      id: a.id,
      name: a.name,
      floor: a.floor,
      short_name,
      review,
      // Home Assistant: the areas the user ticks at setup. Here, until the
      // app asks: the rooms with something Room Tiles can show.
      hidden: !items.length,
      lights: null,
      lights_exclude: [],
      light_entity: false, // (no "<Area> Lights" light outside Home Assistant)
      layout: items.length ? startLayout(null, items) : null,
      edited: [],
      tiles,
    };
  });
  return {
    areas,
    maps: [],
    markers: [],
    photos: [],
    catalog: { entries: [...catalog.values()], hidden: [] },
    settings: { auto_add_areas: false },
    area_lights: {},
  };
}

/** The doc as the feed's first message (the integration's payload shape). */
export function starterFeed(hass: HomeAssistant): FeedMessage {
  return { type: "full", schema: PAYLOAD_SCHEMA, data: starterDoc(hass) };
}
