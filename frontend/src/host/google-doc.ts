// Room Tiles' data for a Google home, made in the app (there is no HA
// integration to keep it). A new home's starting data by the integration's
// own rules (core/boards.ts, core/kinds.ts, core/short-name.ts - each a
// MIRRORED twin of the Python, checked against the same cases): rooms in
// Room Tiles' order, automatic boards, short names, the catalog - plus the
// user's own choices kept by the app (AreaChoices: each area's lights
// button). Not yet (porting plan G4): the whole document kept and edited in
// the app, maps, photos.

import { resolveAll } from "../core/area-lights";
import { areaOrder, boardItems, boardOrder, defaultBoard, LAYOUTS, startLayout, tileItem, type Item } from "../core/boards";
import { suggest } from "../core/short-name";
import { language } from "../i18n";
import { PAYLOAD_SCHEMA, type Area, type CatalogEntry, type FeedMessage, type HomeAssistant, type Layout, type RoomTilesDoc } from "../types";


/** What the user chose for an area, kept by the app (per home): its lights
 *  button (Area lights: all its lights but `lights_exclude`, one entity -
 *  `lights`, e.g. a light group - or none: `light_entity` false). */
export type AreaChoices = Record<string, Partial<Pick<Area, "lights" | "lights_exclude" | "light_entity">>>;

/** An Area lights edit (the integration's services set_area_lights /
 *  set_area_light_entity - ops.py, the same checks): the new choices. */
export function chooseAreaLights(doc: RoomTilesDoc, choices: AreaChoices, service: string, data: Record<string, any>): AreaChoices {
  const area = doc.areas.find((a) => a.id === data.area);
  if (!area) throw new Error(`no area '${data.area}'`);
  // (the doc's area already has the earlier choices)
  const now = { lights: area.lights, lights_exclude: area.lights_exclude, light_entity: area.light_entity };
  if (service === "set_area_lights") {
    const entity = data.entity || null;
    if (entity !== null && !String(entity).includes(".")) throw new Error("entity must be an entity id like light.kitchen_lights");
    now.lights = entity;
    if (data.exclude) now.lights_exclude = [...new Set((data.exclude as string[]).filter(Boolean))].sort();
  } else if (service === "set_area_light_entity") now.light_entity = Boolean(data.enabled);
  else throw new Error(`'${service}' isn't for Area lights`);
  return { ...choices, [area.id]: now };
}

/** The starting data for a Google home (already shaped as HA: google-home.ts)
 *  with the user's `choices`. `lang`: the language short names are suggested
 *  in (Home Assistant: its own language; here: the app's). */
export function starterDoc(hass: HomeAssistant, choices: AreaChoices = {}, lang = language()): RoomTilesDoc {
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
      // the lights button: all the room's lights unless the user chose
      // (Google Home has no "<Area> Lights" light of Room Tiles' own - the
      // button switches the lights themselves)
      lights: null,
      lights_exclude: [],
      light_entity: true,
      ...choices[a.id],
      layout: items.length ? startLayout(null, items) : null,
      edited: [],
      tiles,
    };
  });
  return {
    areas,
    area_lights: resolveAll(hass, areas),
    maps: [],
    markers: [],
    photos: [],
    catalog: { entries: [...catalog.values()], hidden: [] },
    settings: { auto_add_areas: false },
  };
}

/** The doc as the feed's first message (the integration's payload shape). */
export function starterFeed(hass: HomeAssistant, choices: AreaChoices = {}): FeedMessage {
  return { type: "full", schema: PAYLOAD_SCHEMA, data: starterDoc(hass, choices) };
}
