// Room Tiles' data for a Google home, made in the app (there is no HA
// integration to keep it). FIRST STEP ONLY: one board per room with its
// devices in Google's order, every device in the catalog, no maps or photos,
// nothing saved - enough to try a Google home. Next (porting plan G2/G4): the
// integration's own rules (defaults.py: board order, area lights, short
// names) ported with test vectors from the Python, and the document kept and
// edited in the app.

import { PAYLOAD_SCHEMA, type Area, type CatalogEntry, type FeedMessage, type HomeAssistant, type RoomTilesDoc, type TileKind } from "../types";

const LAYOUT_SIZE = { "5x2": 10, "6x3": 18 } as const;
const MAX_SHORT_NAME = 15; // (const.py)

// MIRRORED: custom_components/room_tiles/kinds.py infer_kind - a change here must be made there too.
const COLOR_MODES = new Set(["hs", "xy", "rgb", "rgbw", "rgbww", "color_temp"]);
/** The tile kind for an entity (undefined: Room Tiles has no tile for it). */
export function inferKind(entityId: string, attrs: Record<string, any> = {}): TileKind | undefined {
  const domain = entityId.split(".", 1)[0];
  if (domain === "light") {
    const modes: string[] = attrs.supported_color_modes ?? [];
    if (modes.some((m) => COLOR_MODES.has(m))) return "color_light";
    return modes.includes("brightness") ? "dimmable_light" : "onoff_light";
  }
  return ({ switch: "switch", input_boolean: "switch", fan: "fan", cover: "cover", lock: "lock", climate: "climate", vacuum: "vacuum", scene: "scene", script: "script" } as Record<string, TileKind>)[domain];
}

/** The starting data for a Google home (already shaped as HA: google-home.ts). */
export function starterDoc(hass: HomeAssistant): RoomTilesDoc {
  const entries: CatalogEntry[] = [];
  const inRoom = new Map<string, string[]>();
  for (const [id, e] of Object.entries(hass.entities ?? {})) {
    const kind = inferKind(id, hass.states[id]?.attributes);
    if (!kind) continue;
    const name = hass.states[id]?.attributes?.friendly_name ?? id;
    entries.push({ entity: id, kind, short_name: name.slice(0, MAX_SHORT_NAME).trim(), review: name.length > MAX_SHORT_NAME, auto: true });
    const room = (e.device_id && hass.devices?.[e.device_id]?.area_id) || e.area_id;
    if (room) inRoom.set(room, [...(inRoom.get(room) ?? []), id]);
  }
  const kindOf = new Map(entries.map((e) => [e.entity, e.kind]));
  const areas: Area[] = Object.values(hass.areas ?? {})
    .filter((a) => inRoom.has(a.area_id))
    .map((a) => {
      const ids = inRoom.get(a.area_id)!;
      const board = (n: number) => Array.from({ length: n }, (_, i) => (ids[i] ? { entity: ids[i], kind: kindOf.get(ids[i])! } : null));
      return {
        id: a.area_id,
        name: a.name,
        floor: null,
        short_name: a.name.slice(0, MAX_SHORT_NAME).trim(),
        review: false,
        hidden: false,
        lights: null,
        lights_exclude: [],
        light_entity: false,
        layout: null,
        edited: [],
        tiles: { "5x2": board(LAYOUT_SIZE["5x2"]), "6x3": board(LAYOUT_SIZE["6x3"]) },
      } as Area;
    });
  return {
    areas,
    maps: [],
    markers: [],
    photos: [],
    catalog: { entries, hidden: [] },
    settings: { auto_add_areas: false },
    area_lights: {},
  };
}

/** The doc as the feed's first message (the integration's payload shape). */
export function starterFeed(hass: HomeAssistant): FeedMessage {
  return { type: "full", schema: PAYLOAD_SCHEMA, data: starterDoc(hass) };
}
