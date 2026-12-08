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

/** An edit this home can't make (yet). */
export class HouseUnsupported extends Error {}

/** What the home tells the edits that depend on it. */
export interface HouseHome {
  /** what can be an area's tiles: [its lights (first), the rest in board order] (defaults.py _area_items) */
  items(area: Area): [Item | null, Item[]];
  /** an entity the dashboard adds: its tile kind (null: the home can't tell) and full name */
  entity(entityId: string): { kind: string | null; name: string };
  /** short names' language */
  lang: string;
}

/** An edit's outcome: the changed sections (none: nothing changed) and its answer. */
export interface EditResult {
  sections: string[];
  answer?: Record<string, unknown>;
}

// ---- the services' input checks (services.py schemas: voluptuous + HA's cv) ----

type Check = (v: unknown) => unknown;
const invalid = (what: string): never => {
  throw new HouseError(what);
};
/** cv.string: anything but None / a list / a dict, as text */
const vStr: Check = (v) => (v == null || typeof v === "object" ? invalid("not text") : String(v));
/** cv.entity_id (HA's VALID_ENTITY_ID), lower-cased */
const ENTITY_ID = /^(?!.+__)(?!_)[\da-z_]+(?<!_)\.(?!_)[\da-z_]+(?<!_)$/;
const vEntity: Check = (v) => {
  const s = (vStr(v) as string).toLowerCase();
  return ENTITY_ID.test(s) ? s : invalid(`'${s}' is not an entity id`);
};
const vIn = (choices: readonly string[]): Check => (v) => (typeof v === "string" && choices.includes(v) ? v : invalid(`not one of ${choices.join(", ")}`));
const vLayout = vIn(LAYOUT_LIST);
/** vol.Coerce(int) + Range(min=0) */
const vSlot: Check = (v) => {
  const n = typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : typeof v === "string" && /^\s*[+-]?\d+\s*$/.test(v) ? parseInt(v, 10) : invalid("not a number");
  return (n as number) >= 0 ? n : invalid("below 0");
};
/** vol.Schema: required / optional keys, nothing else */
function schema<T extends Record<string, unknown>>(data: Record<string, unknown>, req: Record<string, Check>, opt: Record<string, Check> = {}): T {
  if (typeof data !== "object" || data === null || Array.isArray(data)) invalid("not a dictionary");
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(data)) if (!(k in req) && !(k in opt)) invalid(`extra key '${k}'`);
  for (const [k, check] of Object.entries(req)) {
    if (!Object.prototype.hasOwnProperty.call(data, k)) invalid(`'${k}' is required`);
    out[k] = check(data[k]);
  }
  for (const [k, check] of Object.entries(opt)) if (Object.prototype.hasOwnProperty.call(data, k)) out[k] = check(data[k]);
  return out as T;
}

// const.py TILE_KINDS (+ KIND_PHOTO: a photo's tile)
const TILE_KINDS = ["blank", ...ENTITY_KINDS, "map"];

// ---- boards (ops.py) ------------------------------------------------------------

function grid(house: House, areaId: string, layout: Layout): [Area, (Tile | null)[]] {
  const area = areaOf(house, areaId);
  if (!LAYOUT_LIST.includes(layout)) throw new HouseError(`layout must be one of ${LAYOUT_LIST.join(", ")}`);
  return [area, area.tiles[layout]];
}

/** ops.py _edited: the user changed this board - it's theirs now */
function edited(area: Area, layout: Layout): void {
  const was = area.edited ?? [];
  if (!was.includes(layout)) area.edited = LAYOUT_LIST.filter((x) => x === layout || was.includes(x));
}

function slotOf(g: unknown[], slot: number): number {
  if (!(slot >= 0 && slot < g.length)) throw new HouseError(`slot must be 0-${g.length - 1}`);
  return slot;
}

/** ops.py _drop_photo_tiles: photo tiles in that slot (null: anywhere on the board) go */
function dropPhotoTiles(house: House, areaId: string, layout: Layout, slot: number | null = null): boolean {
  let gone = false;
  for (const p of house.photos ?? []) {
    const keep = p.tiles.filter((t) => !(t.area === areaId && t.layout === layout && (slot === null || t.slot === slot)));
    if (keep.length !== p.tiles.length) (p.tiles = keep), (gone = true);
  }
  return gone;
}

/** A tile as kept (model.py Tile.as_dict: blank = null; no empty fields). */
function tile(kind: string, entity?: string | null, name?: string | null): Tile | null {
  if (kind === "blank") return null;
  return { kind: kind as TileKind, ...(entity ? { entity } : {}), ...(name ? { name } : {}) } as Tile;
}

/** ops.py set_tile (photo tiles: not here yet). */
function setTile(house: House, areaId: string, layout: Layout, slot: number, entity?: string, kind?: string, name?: string): string[] {
  const [area, g] = grid(house, areaId, layout);
  slotOf(g, slot);
  if (kind === "photo") throw new HouseUnsupported("photo tiles: not in this home yet");
  const dropped = dropPhotoTiles(house, areaId, layout, slot);
  if (kind !== undefined && !TILE_KINDS.includes(kind)) throw new HouseError(`unknown tile kind '${kind}'`);
  const nm = name ? name.split(/\s+/).filter(Boolean).join(" ") || null : null;
  if (nm && [...nm].length > MAX_SHORT_NAME) throw new HouseError(`tile name '${nm}' is longer than ${MAX_SHORT_NAME} characters`);
  if ((kind === undefined || kind === "blank") && !entity) g[slot] = null;
  else if (kind === "blank" || kind === "map") g[slot] = tile(kind, null, nm);
  else {
    if (!entity) throw new HouseError(`a '${kind}' tile needs an entity`);
    let k = kind;
    if (k === undefined) {
      const entry = house.catalog.entries.find((e) => e.entity === entity);
      if (!entry) throw new HouseError(`'${entity}' is not in the catalog - give its kind`);
      k = entry.kind;
    }
    g[slot] = tile(k, entity, nm);
  }
  edited(area, layout);
  return dropped ? ["areas", "photos"] : ["areas"];
}

/** defaults.py place_photo: an automatic board's Photo tile - the area's first photo, right after its tiles. */
function placePhoto(house: House, area: Area, layout: Layout, first: Item | null, items: Item[]): string[] {
  const photo = house.photos?.find((p) => p.area === area.id);
  const gone = dropPhotoTiles(house, area.id, layout);
  if (!photo) return gone ? ["photos"] : [];
  photo.tiles.push({ area: area.id, layout, slot: boardItems(first, items, LAYOUTS[layout], true).length });
  return ["photos"];
}

/** Make `layout` the area's automatic board (defaults.py fill_board). */
export function fillBoard(house: House, area: Area, layout: Layout, first: Item | null, items: Item[], lang: string): Set<string> {
  const count = LAYOUTS[layout];
  const photo = Boolean(house.photos?.some((p) => p.area === area.id));
  area.tiles[layout] = defaultBoard(first, items, count, photo);
  area.edited = (area.edited ?? []).filter((x) => x !== layout);
  const sections = new Set(["areas", ...placePhoto(house, area, layout, first, items)]);
  for (const [eid, kind, name] of boardItems(first, items, count, photo)) for (const s of catalogAdd(house, eid, kind, name, null, false, lang)[0]) sections.add(s);
  return sections;
}

const sorted = (s: Iterable<string>): string[] => [...s].sort();

function areaOf(house: House, id: unknown): Area {
  const area = typeof id === "string" ? house.areas.find((a) => a.id === id) : undefined;
  if (!area) throw new HouseError(`no area '${String(id)}'`);
  return area;
}

/** The edits a stored house carries out itself, by their services.py name:
 *  the edit's data as the dashboard sends it (checked as the service's
 *  schema checks it) -> what changed. HouseError: refused (nothing changes);
 *  HouseUnsupported: not in this home yet. */
export const EDIT_RULES: Record<string, (house: House, data: Record<string, any>, home: HouseHome) => EditResult> = {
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
    return { sections: ["areas"] };
  },
  // whether Room Tiles makes its "<Area> Lights" light for the area
  set_area_light_entity(house, data) {
    areaOf(house, data.area).light_entity = Boolean(data.enabled);
    return { sections: ["areas"] };
  },

  // a tile in a slot: with only `entity`, the kind comes from the catalog;
  // `name` overrides the catalog's short name for this tile only
  set_tile(house, data) {
    const d = schema<{ area: string; layout: Layout; slot: number; entity?: string; kind?: string; name?: string; photo?: string }>(
      data,
      { area: vStr, layout: vLayout, slot: vSlot },
      { entity: vEntity, kind: vIn([...TILE_KINDS, "photo"]), name: vStr, photo: vStr },
    );
    return { sections: sorted(setTile(house, d.area, d.layout, d.slot, d.entity, d.kind, d.name)) };
  },
  clear_tile(house, data) {
    const d = schema<{ area: string; layout: Layout; slot: number }>(data, { area: vStr, layout: vLayout, slot: vSlot });
    return { sections: sorted(setTile(house, d.area, d.layout, d.slot)) };
  },
  // two slots swap (onto an empty one: a move) - photo tiles too
  move_tile(house, data) {
    const d = schema<{ area: string; layout: Layout; from_slot: number; to_slot: number }>(data, { area: vStr, layout: vLayout, from_slot: vSlot, to_slot: vSlot });
    const [area, g] = grid(house, d.area, d.layout);
    const a = slotOf(g, d.from_slot), b = slotOf(g, d.to_slot);
    [g[a], g[b]] = [g[b], g[a]];
    let moved = false;
    for (const p of house.photos ?? []) {
      for (const t of p.tiles) {
        if (t.area === d.area && t.layout === d.layout && (t.slot === a || t.slot === b)) (t.slot = t.slot === a ? b : a), (moved = true);
      }
    }
    edited(area, d.layout);
    return { sections: moved ? ["areas", "photos"] : ["areas"] };
  },
  // "Auto configure": boards get their automatic tiles again, automatic from
  // now on. One board, both of an area's (no layout), or every area's (no area).
  auto_board(house, data, home) {
    const d = schema<{ area?: string; layout?: Layout }>(data, {}, { area: vStr, layout: vLayout });
    const areas = d.area === undefined ? house.areas.filter((a) => !a.hidden && a.filled) : [areaOf(house, d.area)];
    const sections = new Set(["areas"]);
    for (const area of areas) {
      const [first, items] = home.items(area);
      for (const lay of d.layout ? [d.layout] : LAYOUT_LIST) for (const s of fillBoard(house, area, lay, first, items, home.lang)) sections.add(s);
      // every board automatic: it starts on 6x3 when 5x2 can't hold all of it
      if (!area.edited?.length) area.layout = startLayout(first, items, Boolean(house.photos?.some((p) => p.area === area.id)));
    }
    return { sections: sorted(sections) };
  },

  // offer an entity in the tile picker: kind from the home when not given
  catalog_add(house, data, home) {
    const d = schema<{ entity: string; kind?: string; short_name?: string }>(data, { entity: vEntity }, { kind: vIn([...ENTITY_KINDS]), short_name: vStr });
    const told = home.entity(d.entity);
    const kind = d.kind ?? told.kind;
    if (!kind) throw new HouseError(`Room Tiles has no tile for '${d.entity}' - give its kind`);
    const [sections, entry] = catalogAdd(house, d.entity, kind, told.name, d.short_name ?? null, false, home.lang);
    return { sections: [...sections], answer: { entity: d.entity, kind: entry.kind, short_name: entry.short_name, review: entry.review } };
  },
  // out of the tile picker (tiles already using it stay); one Room Tiles
  // added by itself stays out
  catalog_remove(house, data) {
    const d = schema<{ entity: string }>(data, { entity: vEntity });
    const entry = house.catalog.entries.find((e) => e.entity === d.entity);
    if (!entry) throw new HouseError(`'${d.entity}' is not in the catalog`);
    house.catalog.entries = house.catalog.entries.filter((e) => e.entity !== d.entity);
    if (entry.auto && !house.catalog.hidden.includes(d.entity)) house.catalog.hidden.push(d.entity);
    return { sections: ["catalog"] };
  },
};
