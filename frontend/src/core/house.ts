// The house rules a stored house follows as the home changes and as it's
// edited, for the app's homes that keep their own house (Google Home; Apple
// Home once it comes): rooms in step with the home, a room's default tiles
// once, new devices into the tile list, and the edits' rules.
//
// MIRRORED: custom_components/room_tiles/ sync.py sync_area_list, defaults.py
// fill_area + catalog_new_items, ops.py catalog_add + set_area_lights +
// set_area_light_entity - a change on one side must be made on the other too
// (tests/vectors/house.json, written from the Python, checks both).
import type { Area, CatalogEntry, Layout, RoomTilesDoc, Tile, TileKind } from "../types";
import { LAYOUTS, boardItems, byCodePoint, defaultBoard, startLayout, type Item } from "./boards";
import { MAX_SHORT_NAME, suggest } from "./short-name";

/** The part of the house these rules work on. */
export type House = Pick<RoomTilesDoc, "areas" | "catalog" | "settings"> & Partial<Pick<RoomTilesDoc, "maps" | "photos">>;

/** A home's room: id, name, floor (in areaOrder). */
export type HomeArea = [string, string, string | null];

/** An edit the house's rules refuse (ops.py ModelError). */
export class HouseError extends Error {}

// const.py TILE_KINDS minus NO_ENTITY_KINDS: what a catalog entry can be
const ENTITY_KINDS: ReadonlySet<string> = new Set([
  "onoff_light", "dimmable_light", "color_light", "switch", "fan", "cover", "lock", "climate", "appliance", "vacuum", "water", "scene", "script",
]);

const LAYOUT_LIST = Object.keys(LAYOUTS) as Layout[];

function newArea(id: string, name: string, floor: string | null, hidden: boolean, shortName: string, review: boolean): Area {
  const tiles = Object.fromEntries(LAYOUT_LIST.map((l) => [l, Array<Tile | null>(LAYOUTS[l]).fill(null)])) as Record<Layout, (Tile | null)[]>;
  return {
    id, name, floor, short_name: shortName, review, hidden, lights: null, lights_exclude: [], tiles,
    filled: false, light_entity: true, layout: null, edited: [],
  };
}

/** The areas in line with the home's (`home`, in areaOrder): removed,
 *  renamed / moved, new. `firstSetup`: the first start's choice (only for a
 *  house with no areas yet). */
export function syncAreaList(
  house: House,
  home: HomeArea[],
  firstSetup: { areas?: string[] | null; auto_add_areas?: boolean } | null,
  lang: string,
): { changed: boolean; added: Area[] } {
  let changed = false;
  const byId = new Map(home.map((h) => [h[0], h]));

  const fresh = house.areas.length === 0;
  let chosen: Set<string> | null = null;
  if (fresh && firstSetup) {
    house.settings.auto_add_areas = Boolean(firstSetup.auto_add_areas ?? false);
    chosen = new Set(firstSetup.areas?.length ? firstSetup.areas : byId.keys());
    changed = true;
  }

  // removed in the home
  const gone = new Set(house.areas.filter((a) => !byId.has(a.id)).map((a) => a.id));
  if (gone.size) {
    house.areas = house.areas.filter((a) => !gone.has(a.id));
    for (const m of (house.maps ?? []) as { zones?: { area?: string | null }[] }[]) {
      for (const z of m.zones ?? []) if (z.area && gone.has(z.area)) z.area = null;
    }
    if (house.photos) {
      // (an area's photos go with it)
      house.photos = house.photos.filter((p) => !gone.has(p.area));
      const views = new Set([...((house.maps ?? []) as { id: string }[]).map((m) => m.id), ...house.photos.map((p) => p.id)]);
      for (const p of house.photos) {
        p.tiles = p.tiles.filter((t) => !gone.has(t.area));
        p.pins = p.pins.filter((pin) => views.has(pin.map));
      }
    }
    changed = true;
  }

  // renamed / moved to another floor
  for (const a of house.areas) {
    const [, name, floor] = byId.get(a.id)!;
    if (a.name !== name || a.floor !== floor) {
      // renamed: a short name suggested from the new name - also one edited by hand
      if (a.name !== name) [a.short_name, a.review] = suggest(name, lang);
      a.name = name;
      a.floor = floor;
      changed = true;
    }
  }

  // new in the home
  const known = new Set(house.areas.map((a) => a.id));
  const added: Area[] = [];
  for (const [id, name, floor] of home) {
    if (known.has(id)) continue;
    const visible = chosen ? chosen.has(id) : fresh || house.settings.auto_add_areas;
    const [short, review] = suggest(name, lang);
    const area = newArea(id, name, floor, !visible, short, review);
    house.areas.push(area);
    added.push(area);
    changed = true;
  }
  return { changed, added };
}

/** Offer an entity in the tile picker; [changed sections, its entry]. Short
 *  name: the given one (checked), else suggested from its full name (review
 *  if shortened). One already in the catalog comes back unchanged; one the
 *  user removed is un-hidden. `auto`: added by Room Tiles itself. */
export function catalogAdd(
  house: Pick<House, "catalog">,
  entity: string,
  kind: TileKind | string,
  fullName: string,
  shortName: string | null = null,
  auto = false,
  lang = "en",
): [string[], CatalogEntry] {
  if (!ENTITY_KINDS.has(kind)) throw new HouseError(`'${kind}' is not a tile kind for an entity`);
  const existing = house.catalog.entries.find((e) => e.entity === entity);
  if (existing) return [[], existing];
  let short: string;
  let review: boolean;
  if (shortName) {
    short = shortName.split(/\s+/).filter(Boolean).join(" ");
    if ([...short].length > MAX_SHORT_NAME) throw new HouseError(`'${short}' is longer than ${MAX_SHORT_NAME} characters`);
    review = false;
  } else {
    [short, review] = suggest(fullName || entity, lang);
  }
  const entry: CatalogEntry = { entity, kind: kind as TileKind, short_name: short, review, auto };
  house.catalog.entries.push(entry);
  house.catalog.hidden = house.catalog.hidden.filter((h) => h !== entity);
  return [["catalog"], entry];
}

/** An area's default tiles, once (`first`, `items`: what can be its tiles):
 *  each still-empty board gets the automatic one, what's placed joins the
 *  catalog; the changed sections. (Photos: not here yet - the Python's
 *  photo tile comes with the apps' photos.) */
export function fillArea(house: House, area: Area, first: Item | null, items: Item[], lang: string): Set<string> {
  const sections = new Set(["areas"]);
  const placed = new Map<string, Item>();
  for (const layout of LAYOUT_LIST) {
    if (area.tiles[layout].every((t) => !t || t.kind === "blank")) {
      area.tiles[layout] = defaultBoard(first, items, LAYOUTS[layout]);
      for (const it of boardItems(first, items, LAYOUTS[layout])) placed.set(it[0], it);
    }
  }
  // it starts on 6x3 when 5x2 can't hold all of it
  if (placed.size && area.layout == null) area.layout = startLayout(first, items);
  for (const [eid, kind, name] of placed.values()) for (const s of catalogAdd(house, eid, kind, name, null, false, lang)[0]) sections.add(s);
  area.filled = true;
  return sections;
}

/** New devices into the catalog by themselves: [entity, its tile item (null:
 *  can't be a tile), its area]. Only one not in the catalog, not removed
 *  from it by the user, in an area Room Tiles shows; the changed sections. */
export function catalogNew(house: House, found: [string, Item | null, string | null][], lang: string): Set<string> {
  const shown = new Set(house.areas.filter((a) => !a.hidden).map((a) => a.id));
  const sections = new Set<string>();
  for (const [eid, it, area] of [...found].sort((a, b) => byCodePoint(a[0], b[0]))) {
    if (!it || !area || !shown.has(area)) continue;
    if (house.catalog.entries.some((e) => e.entity === eid) || house.catalog.hidden.includes(eid)) continue;
    for (const s of catalogAdd(house, eid, it[1], it[2], null, true, lang)[0]) sections.add(s);
  }
  return sections;
}

function areaOf(house: House, id: unknown): Area {
  const area = typeof id === "string" ? house.areas.find((a) => a.id === id) : undefined;
  if (!area) throw new HouseError(`no area '${String(id)}'`);
  return area;
}

/** The edits a stored house carries out itself, by their services.py name:
 *  the edit's data as the dashboard sends it -> the changed sections. */
export const EDIT_RULES: Record<string, (house: House, data: Record<string, any>) => string[]> = {
  // Area Lights: `entity` = one entity (e.g. a group); none = every light in
  // the area. `exclude` (absent = unchanged) replaces the exclude list.
  set_area_lights(house, data) {
    const area = areaOf(house, data.area);
    const entity: string | null = data.entity || null;
    if (entity !== null && (typeof entity !== "string" || !entity.includes("."))) {
      throw new HouseError("entity must be an entity id like light.kitchen_lights");
    }
    area.lights = entity;
    if (data.exclude != null) {
      const list: unknown[] = Array.isArray(data.exclude) ? data.exclude : [data.exclude];
      area.lights_exclude = [...new Set(list.filter((e): e is string => typeof e === "string" && e !== ""))].sort(byCodePoint);
    }
    return ["areas"];
  },
  // whether Room Tiles makes its "<Area> Lights" light for the area
  set_area_light_entity(house, data) {
    areaOf(house, data.area).light_entity = Boolean(data.enabled);
    return ["areas"];
  },
};
