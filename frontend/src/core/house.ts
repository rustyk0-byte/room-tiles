// The house rules a stored house follows as the home changes and as it's
// edited, for the app's homes that keep their own house (Google Home; Apple
// Home once it comes): rooms in step with the home, a room's default tiles
// once, new devices into the tile list, and the edits' rules.
//
// MIRRORED: custom_components/room_tiles/ sync.py sync_area_list, defaults.py
// fill_area + catalog_new_items + place_new_items, ops.py (the edits: boards,
// catalog, areas, short names, maps and markers, photos, appliances) +
// services.py schemas and appliance actions, model.py client_dict - a change
// on one side must be made on the other too
// (tests/vectors/house.json, house_maps.json and house_photos.json, written
// from the Python, check them all).
import type { ApplianceProfile, ApplianceUnitProfile, Area, CatalogEntry, Layout, RobotProfile, RoomTilesDoc, Tile, TileKind } from "../types";
import { PRESETS } from "./appliance-states";
import { LAYOUTS, boardItems, boardOrder, byCodePoint, defaultBoard, startLayout, type Item } from "./boards";
import { HOME_MAP_ID, OTHER_MAP_ID, floorOrder, placeMarker, placeRoomMarkers, squareMap, type AreaInfo, type FloorInfo } from "./mapgen";
import { addBackup, dropMapBackups, ofMap, same, snapshot, summary, utcStamp, type HouseSide } from "./map-backups";
import { HouseError, MAX_LAYERS, MAX_MAPS, MAX_PHOTOS, PHOTO_LAYERS, applianceFrom, mapFrom, photoFrom, pyBool, pyFloat, pyStr, robotFrom, validateHouse } from "./model";
import { MAX_SHORT_NAME, fits, suggest } from "./short-name";

/** The part of the house these rules work on. */
export type House = Pick<RoomTilesDoc, "areas" | "catalog" | "settings"> &
  Partial<Pick<RoomTilesDoc, "maps" | "markers" | "photos" | "appliances" | "pools" | "robots" | "ignored">>;

/** A home's room: id, name, floor (in areaOrder). */
export type HomeArea = [string, string, string | null];

export { HouseError };

// const.py TILE_KINDS minus NO_ENTITY_KINDS: what a catalog entry can be
const ENTITY_KINDS: ReadonlySet<string> = new Set([
  "onoff_light", "dimmable_light", "color_light", "switch", "fan", "cover", "lock", "climate", "appliance", "vacuum", "water", "scene", "script", "weather", "music",
]);

// MIRRORED: defaults.py HOME_KINDS - kinds for the whole home, not a room's
// devices: their entities join the catalog whatever their area (weather
// entities usually have none)
export const HOME_KINDS: ReadonlySet<string> = new Set(["weather"]);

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
 *  each still-empty board gets the automatic one (with the area's first
 *  photo's tile), what's placed joins the catalog; the changed sections. */
export function fillArea(house: House, area: Area, first: Item | null, items: Item[], lang: string): Set<string> {
  const sections = new Set(["areas"]);
  const placed = new Map<string, Item>();
  const photo = Boolean(house.photos?.some((p) => p.area === area.id)); // (an area shown again may have photos)
  for (const layout of LAYOUT_LIST) {
    const photoTile = (house.photos ?? []).some((p) => p.tiles.some((t) => t.area === area.id && t.layout === layout));
    if (area.tiles[layout].every((t) => !t || t.kind === "blank") && !photoTile) {
      area.tiles[layout] = defaultBoard(first, items, LAYOUTS[layout], photo);
      for (const it of boardItems(first, items, LAYOUTS[layout], photo)) placed.set(it[0], it);
      for (const s of placePhoto(house, area, layout, first, items)) sections.add(s);
    }
  }
  // it starts on 6x3 when 5x2 can't hold all of it
  if (placed.size && area.layout == null) area.layout = startLayout(first, items, photo);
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
    if (!it || (!HOME_KINDS.has(it[1]) && (!area || !shown.has(area)))) continue;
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
  /** the house's wording in its language (e.g. "names.layer_main": a new map's layer) */
  word(key: string): string;
  /** the light an area's map marker switches (defaults.py _marker_entity), if any */
  marker?(area: Area): string | null;
  /** a new marker's id (none: a random one - uuid4().hex) */
  newId?(): string;
  /** the home's areas, in area order (none: the house's own) - starting maps over */
  rooms?(): AreaInfo[];
  /** the home's floors (none: no floors) */
  floors?(): FloorInfo[];
  /** now, as a backup's time says it (none: the clock - utcStamp) */
  now?(): string;
  /** the area an entity is in - its own, else its device's (defaults.py
   *  entity_area); null: none, or the home can't tell (none: no entity's) -
   *  where a new appliance's tile goes */
  area?(entityId: string): string | null;
}

/** An edit's outcome: the changed sections (none: nothing changed), whether
 *  what the house keeps beside them changed (its map backups), its answer. */
export interface EditResult {
  sections: string[];
  side?: boolean;
  answer?: Record<string, unknown>;
}
export type { HouseSide };

// ---- the services' input checks (services.py schemas: voluptuous + HA's cv) ----

type Check = (v: unknown) => unknown;
const invalid = (what: string): never => {
  throw new HouseError(what);
};
/** cv.string: anything but None / a list / a dict, as text (Python's str()) */
const vStr: Check = (v) => (v == null || typeof v === "object" ? invalid("not text") : pyStr(v));
/** vol.Any(None, cv.string) */
const vStrOrNone: Check = (v) => (v === null ? v : vStr(v));
/** voluptuous `object`: anything (checked by the model) */
const vAny: Check = (v) => v;
/** services.py _COORD: vol.Coerce(float), finite */
const vCoord: Check = (v) => {
  const f = pyFloat(v);
  return f === null ? invalid("not a number") : Number.isFinite(f) ? f : invalid("must be a finite number");
};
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
/** cv.boolean */
const vBool: Check = (v) => {
  if (typeof v === "boolean") return v;
  if (typeof v === "string") {
    const t = v.toLowerCase().trim();
    if (["1", "true", "yes", "on", "enable"].includes(t)) return true;
    if (["0", "false", "no", "off", "disable"].includes(t)) return false;
  } else if (typeof v === "number") return v !== 0;
  return invalid(`invalid boolean value ${String(v)}`);
};
/** vol.All(cv.ensure_list, [check]) */
const vList = (check: Check): Check => (v) => (v == null ? [] : Array.isArray(v) ? v : [v]).map(check);
/** [check]: a list, each item checked */
const vListOf = (check: Check): Check => (v) => (Array.isArray(v) ? v.map(check) : invalid("expected a list"));
/** cv.entity_domain(domain): an entity id of that domain */
const vDomain = (domain: string): Check => (v) => {
  const s = vEntity(v) as string;
  return s.split(".")[0] === domain ? s : invalid(`Entity ID '${s}' does not belong to domain '${domain}'`);
};
/** vol.Any(None, "", cv.entity_id) */
const vEntityOrNone: Check = (v) => (v === null || v === "" ? v : vEntity(v));

/** vol.Schema: required / optional keys, nothing else (`dropExtra`: vol.REMOVE_EXTRA - others dropped) */
function schema<T extends Record<string, unknown>>(data: Record<string, unknown>, req: Record<string, Check>, opt: Record<string, Check> = {}, dropExtra = false): T {
  if (typeof data !== "object" || data === null || Array.isArray(data)) invalid("not a dictionary");
  const out: Record<string, unknown> = {};
  if (!dropExtra) for (const k of Object.keys(data)) if (!Object.hasOwn(req, k) && !Object.hasOwn(opt, k)) invalid(`extra key '${k}'`);
  for (const [k, check] of Object.entries(req)) {
    if (!Object.prototype.hasOwnProperty.call(data, k)) invalid(`'${k}' is required`);
    out[k] = check(data[k]);
  }
  for (const [k, check] of Object.entries(opt)) if (Object.prototype.hasOwnProperty.call(data, k)) out[k] = check(data[k]);
  return out as T;
}

// const.py TILE_KINDS (+ KIND_PHOTO: a photo's tile)
const TILE_KINDS = ["blank", ...ENTITY_KINDS, "map", "calendar"];
// const.py MAX_TILE_CALENDARS
export const MAX_TILE_CALENDARS = 6;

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

/** ops.py set_tile: a photo's tile is kept in the photo (the board's slot left empty). */
// MIRRORED: model.py calendar_list - a change here must be made there too.
/** A calendar tile's calendars, checked: calendar entities, each once, at most MAX_TILE_CALENDARS. */
export function calendarList(v: unknown): string[] {
  if (!Array.isArray(v) || !v.every((c) => typeof c === "string")) throw new HouseError("'calendars' must be a list of calendar entities");
  const out: string[] = [];
  for (const c of v as string[]) {
    if (!c.startsWith("calendar.") || c.length <= "calendar.".length) throw new HouseError(`'${c}' is not a calendar`);
    if (!out.includes(c)) out.push(c);
  }
  if (out.length > MAX_TILE_CALENDARS) throw new HouseError(`a calendar tile has at most ${MAX_TILE_CALENDARS} calendars`);
  return out;
}

function setTile(
  house: House, areaId: string, layout: Layout, slot: number, entity?: string, kind?: string, name?: string, photo?: string,
  calendars?: string[], showNames?: boolean,
): string[] {
  const [area, g] = grid(house, areaId, layout);
  slotOf(g, slot);
  if (kind === "photo") {
    const p = photoOf(house, photo || "");
    if (!p) throw new HouseError(`no photo '${photo}'`);
    dropPhotoTiles(house, areaId, layout, slot);
    g[slot] = null;
    p.tiles.push({ area: areaId, layout, slot });
    edited(area, layout);
    return ["areas", "photos"];
  }
  const dropped = dropPhotoTiles(house, areaId, layout, slot);
  if (kind !== undefined && !TILE_KINDS.includes(kind)) throw new HouseError(`unknown tile kind '${kind}'`);
  const nm = name ? name.split(/\s+/).filter(Boolean).join(" ") || null : null;
  if (nm && [...nm].length > MAX_SHORT_NAME) throw new HouseError(`tile name '${nm}' is longer than ${MAX_SHORT_NAME} characters`);
  if ((kind === undefined || kind === "blank") && !entity) g[slot] = null;
  else if (kind === "calendar") {
    const cals = calendarList(calendars ?? []);
    g[slot] = { kind: "calendar", ...(nm ? { name: nm } : {}), ...(cals.length ? { calendars: cals } : {}), ...(showNames === false ? { show_names: false } : {}) } as Tile;
  } else if (kind === "blank" || kind === "map") g[slot] = tile(kind, null, nm);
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

// ---- rooms and short names ------------------------------------------------------

/** Every shown area not filled yet gets its default tiles (defaults.py
 *  fill_shown - Home Assistant runs it after every area change). */
export function fillShown(house: House, home: HouseHome): Set<string> {
  const todo = house.areas.filter((a) => !a.filled && !a.hidden);
  const sections = new Set<string>();
  if (!todo.length) return sections;
  sections.add("areas");
  for (const area of todo) {
    const [first, items] = home.items(area);
    for (const s of fillArea(house, area, first, items, home.lang)) sections.add(s);
    // its lights marker in its square on a generated map (defaults.py place_marker)
    const lights = home.marker?.(area);
    if (lights) for (const s of placeMarker(house, area, lights, () => newId(home))) sections.add(s);
    // its board's tiles on a generated map's Rooms layer (defaults.py place_room_markers)
    for (const s of placeRoomMarkers(house, area, () => newId(home))) sections.add(s);
  }
  return sections;
}

/** Short names too wide for a tile flagged for review (ops.py flag_short_names). */
export function flagShortNames(house: House): boolean {
  let changed = false;
  for (const it of [...house.areas.filter((a) => !a.hidden), ...house.catalog.entries]) {
    if (!it.review && !fits(it.short_name)) (it.review = true), (changed = true);
  }
  return changed;
}

/** Area Lights choices of lights that are gone (arealights.py prune_lights):
 *  exclusions of lights no longer in the area, overrides whose entity is gone
 *  - the areas whose override was dropped ("<name> (<entity>)"). */
export function pruneLights(house: House, index: Record<string, string[]>, exists: (entity: string) => boolean): string[] {
  const dropped: string[] = [];
  for (const a of house.areas) {
    const here = new Set(Object.hasOwn(index, a.id) ? index[a.id] : []);
    const kept = a.lights_exclude.filter((e) => here.has(e));
    if (kept.length !== a.lights_exclude.length) a.lights_exclude = kept;
    if (a.lights && !exists(a.lights)) {
      dropped.push(`${a.name} (${a.lights})`);
      a.lights = null;
    }
  }
  return dropped;
}

/** A renamed device: its catalog entry's short name suggested from the new
 *  name (ops.py follow_entity_name); the changed sections. */
export function followEntityName(house: House, entity: string, fullName: string, lang: string): string[] {
  const entry = house.catalog.entries.find((e) => e.entity === entity);
  if (!entry) return [];
  const [short, review] = suggest(fullName || entity, lang);
  if (short === entry.short_name && review === entry.review) return [];
  entry.short_name = short;
  entry.review = review;
  return ["catalog"];
}

/** ops.py accept_short_names: the waiting short names confirmed as they are
 *  (all, or just `entities`); one too wide stays waiting. */
function acceptShortNames(house: House, entities: string[] | undefined): [string[], string[]] {
  const left: string[] = [];
  const sections = new Set<string>();
  if (entities === undefined) {
    for (const a of house.areas) {
      if (a.review && !a.hidden) {
        if (fits(a.short_name)) (a.review = false), sections.add("areas");
        else left.push(a.id);
      }
    }
  }
  let changed = false;
  for (const e of house.catalog.entries) {
    if (!e.review || (entities !== undefined && !entities.includes(e.entity))) continue;
    if (fits(e.short_name)) (e.review = false), (changed = true);
    else left.push(e.entity);
  }
  if (changed) sections.add("catalog");
  return [sorted(sections), left];
}

/** An edit by name, then what Home Assistant does after it: the house's
 *  cross-checks (refused: HouseError), a shown area not filled yet gets its
 *  tiles (__init__.py areas_changed). */
export function applyEdit(house: House, name: string, data: Record<string, any>, home: HouseHome, side: HouseSide = { map_backups: [] }): EditResult {
  const rule = Object.hasOwn(EDIT_RULES, name) ? EDIT_RULES[name] : undefined;
  if (!rule) throw new HouseUnsupported(`'${name}': not in this home yet`);
  const done = rule(house, data, home, side);
  validateHouse(house); // (services.py _edit: the whole house's cross-checks)
  if (done.sections.includes("areas")) done.sections = sorted(new Set([...done.sections, ...fillShown(house, home)]));
  return done;
}

function areaOf(house: House, id: unknown): Area {
  const area = typeof id === "string" ? house.areas.find((a) => a.id === id) : undefined;
  if (!area) throw new HouseError(`no area '${String(id)}'`);
  return area;
}

// ---- maps and markers (ops.py; the map editor) ------------------------------------

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = Record<string, any>;
type MapJson = Json & { id: string; layers: Json[] };

/** Python's " ".join(s.split()) */
const tidy = (s: string) => s.split(/\s+/).filter(Boolean).join(" ");

const mapOf = (house: House, id: unknown) => (house.maps as MapJson[] | undefined)?.find((m) => m.id === id);
const photoOf = (house: House, id: unknown) => house.photos?.find((p) => p.id === id);
/** data.view: a map or a photo - what markers sit on */
function viewOf(house: House, id: unknown): { id: string; layers: Json[] } | undefined {
  const p = mapOf(house, id) ? undefined : photoOf(house, id);
  return mapOf(house, id) ?? (p && { id: p.id, layers: PHOTO_LAYERS });
}
const layerIds = (v: { layers: Json[] }) => new Set(v.layers.map((l) => l.id));
/** the maps' markers and the photos' (each photo keeps its own) */
const allMarkers = (house: House): Json[] => [...((house.markers ?? []) as Json[]), ...(house.photos ?? []).flatMap((p) => p.markers)];
const newId = (home: HouseHome) => home.newId?.() ?? crypto.randomUUID().replace(/-/g, "");

// MIRRORED: ops.py _set_photo_links - the photo links on a map / photo
// (set_markers' `photos`): each linked photo's pin there, the others' pins there gone
function setPhotoLinks(house: House, viewId: string, links: Json[]): string[] {
  const view = viewOf(house, viewId);
  if (!view) invalid(`no map '${viewId}'`);
  const layers = layerIds(view!);
  const want = new Map<string, Json>();
  for (const item of links) {
    const pid = item.photo || "";
    if (!photoOf(house, pid) || pid === viewId) invalid(`no photo '${pid}' to link to`);
    if (want.has(pid)) invalid(`photo '${pid}' is linked twice on '${viewId}'`);
    const layer = item.layer || view!.layers[0].id;
    if (!layers.has(layer)) invalid(`'${viewId}' has no layer '${layer}'`);
    want.set(pid, { map: viewId, x: item.x, y: item.y, layer, label: tidy(item.label || "") });
  }
  const key = (pins: Json[]) => JSON.stringify(pins.map((p) => [p.map, p.x, p.y, p.layer, p.label ?? ""]));
  let changed = false;
  for (const p of house.photos ?? []) {
    const pins = [...p.pins.filter((pin) => pin.map !== viewId), ...(want.has(p.id) ? [want.get(p.id) as PhotoPin] : [])];
    if (key(pins) !== key(p.pins)) (p.pins = pins), (changed = true);
  }
  return changed ? ["photos"] : [];
}
type PhotoPin = NonNullable<House["photos"]>[number]["pins"][number];

/** ops.py _fix_pin_layers: photo links on a layer the map no longer has go to its first */
function fixPinLayers(house: House, mapId: string): boolean {
  const m = mapOf(house, mapId);
  if (!m) return false;
  const layers = layerIds(m);
  let moved = false;
  for (const p of house.photos ?? []) {
    for (const pin of p.pins) if (pin.map === mapId && !layers.has(pin.layer)) (pin.layer = m.layers[0].id), (moved = true);
  }
  return moved;
}

/** ops.py _map_id: from the name (letters and digits; the rest "_"), unique among the maps */
function mapId(house: House, name: string): string {
  const base = [...name.toLowerCase()].map((c) => (/^[\p{L}\p{N}]$/u.test(c) ? c : "_")).join("").replace(/^_+|_+$/g, "") || "map";
  let id = base;
  for (let n = 2; mapOf(house, id); n++) id = `${base}_${n}`;
  return id;
}

/** Python's str(v or ""): "" for anything empty */
const strOr = (v: unknown) => (pyBool(v) ? pyStr(v) : "");

/** Python's float(v) (refused where it raises) */
function pyNum(v: unknown): number {
  const f = pyFloat(v);
  return f === null ? invalid(`'${String(v)}' is not a number`) : f;
}

// MIRRORED: ops.py set_markers - ALL of a map's (or photo's) markers in one
// step: each item entity, x, y, layer (default: the first), show_name, id
// (kept when given and free, else a new one). `photos` (given: ALL the photo
// links on it): photo, x, y, layer, label. The changed sections.
function setMarkers(house: House, viewId: string, markers: Json[], photos: Json[] | undefined, home: HouseHome): string[] {
  const view = viewOf(house, viewId);
  if (!view) invalid(`no map '${viewId}'`);
  const sections = photos !== undefined ? setPhotoLinks(house, viewId, photos) : [];
  const layers = layerIds(view!);
  const photo = photoOf(house, viewId);
  const others = ((house.markers ?? []) as Json[]).filter((m) => m.map !== viewId);
  const used = new Set(allMarkers(house).filter((m) => m.map !== viewId).map((m) => m.id));
  const fresh = markers.map((item) => {
    const entity = strOr(item.entity);
    if (!entity.includes(".")) invalid(`marker entity '${entity}' is not an entity id`);
    const layer = item.layer || view!.layers[0].id;
    if (!layers.has(layer)) invalid(`map '${viewId}' has no layer '${layer}'`);
    let id = strOr(item.id) || newId(home);
    while (used.has(id)) id = newId(home);
    used.add(id);
    return { id, map: viewId, entity, x: pyNum(item.x), y: pyNum(item.y), layer, show_name: pyBool(item.show_name ?? false) };
  });
  if (photo) {
    photo.markers = fresh;
    return ["photos"];
  }
  house.markers = [...others, ...fresh];
  return sorted(new Set(["markers", ...sections]));
}

// MIRRORED: ops.py set_map - a map's drawing in one step (the map editor's
// Save): any of MAP_FIELDS, the rest kept. Edited: no longer `generated`
// (its bounds and layers alone aren't an edit of the drawing). Markers on
// a layer that went move to the map's first. The changed sections.
function setMap(house: House, id: string, fields: Json, home: HouseHome): string[] {
  const unknown = Object.keys(fields).filter((f) => !MAP_FIELDS.includes(f));
  if (unknown.length) invalid(`unknown map field(s): ${unknown.sort(byCodePoint).join(", ")}`);
  const old = mapOf(house, id);
  if (!old) invalid(`no map '${id}'`);
  const d: Json = { ...old, ...fields, id };
  if (Object.keys(fields).some((f) => f !== "bounds" && f !== "layers")) d.generated = false;
  if (typeof d.name === "string" ? !d.name.trim() : !pyBool(d.name)) invalid("a map needs a name");
  if (!pyBool(d.layers)) invalid(`map '${id}' needs at least one layer`);
  if (pyLen(d.layers) > MAX_LAYERS) invalid(`at most ${MAX_LAYERS} layers on a map`);
  const map = mapFrom(d, home.word("names.layer_main")) as MapJson;
  house.maps = (house.maps as Json[]).map((m) => (m.id === id ? map : m));
  const layers = layerIds(map);
  const sections = new Set(["maps"]);
  for (const mk of (house.markers ?? []) as Json[]) {
    if (mk.map === id && !layers.has(mk.layer)) (mk.layer = map.layers[0].id), sections.add("markers");
  }
  if (fixPinLayers(house, id)) sections.add("photos");
  return sorted(sections);
}

/** Python's len(): a list's, a text's, a dictionary's (anything else: refused) */
function pyLen(v: unknown): number {
  if (typeof v === "string") return [...v].length;
  if (Array.isArray(v)) return v.length;
  if (v && typeof v === "object") return Object.keys(v).length;
  return invalid("has no length");
}

// what set_map may change; id / generated / the markers are not part of it (ops.py MAP_FIELDS)
const MAP_FIELDS = ["name", "bounds", "ha_floor", "wall_width", "walls", "windows", "openings", "shapes", "zones", "links", "layers"];

const MARKER_ITEM: Check = (v) =>
  schema(v as Json, { entity: vEntity, x: vCoord, y: vCoord }, { id: vStr, layer: vStr, show_name: vBool }, true);
const PHOTO_LINK_ITEM: Check = (v) => schema(v as Json, { photo: vStr, x: vCoord, y: vCoord }, { layer: vStr, label: vStr }, true);

// ---- photos (ops.py; a new photo comes with its picture: SharedData.addPhoto) ----

/** Python's str.casefold() (near enough: "ß" -> "ss", final sigma...) */
const casefold = (s: string) => s.toUpperCase().toLowerCase();

// MIRRORED: ops.py check_photo_name - a new or changed photo name, tidied: 1
// to MAX_SHORT_NAME characters, no other photo's (any case)
export function checkPhotoName(house: House, name: unknown, photoId?: string): string {
  const n = tidy(strOr(name));
  if (!n) invalid("a photo needs a name");
  if ([...n].length > MAX_SHORT_NAME) invalid(`a photo name is at most ${MAX_SHORT_NAME} characters`);
  const k = casefold(n);
  if ((house.photos ?? []).some((p) => p.id !== photoId && casefold(p.name) === k)) invalid(`another photo is called '${n}'`);
  return n;
}

// MIRRORED: ops.py check_new_photo - refused before the picture is processed
function checkNewPhoto(house: House, name: unknown, area: unknown): void {
  checkPhotoName(house, name);
  if ((house.photos?.length ?? 0) >= MAX_PHOTOS) invalid(`at most ${MAX_PHOTOS} photos`);
  if (!area || !house.areas.some((a) => a.id === area)) invalid(`no area '${String(area)}'`);
}

// MIRRORED: photos.py PhotoUploadView - why a new photo is refused before its
// picture is processed: "full" (MAX_PHOTOS already), "area" (no such area),
// "name" (empty, too long, another photo's); "": it isn't
export function photoRefusal(house: House, name: unknown, area: unknown): string {
  const why = (house.photos?.length ?? 0) >= MAX_PHOTOS ? "full" : !house.areas.some((a) => a.id === area) ? "area" : "";
  try {
    checkNewPhoto(house, name, area);
    return "";
  } catch (e) {
    if (e instanceof HouseError) return why || "name";
    throw e;
  }
}

// MIRRORED: ops.py add_photo - a new photo (its picture already kept as
// `file`; `crop` its frame, none: the whole picture), the last of its area's
export function addPhoto(
  house: House,
  p: { id: string; name: unknown; file: string; size: readonly (number | boolean)[]; area: unknown; crop?: readonly number[] | null },
): string[] {
  checkNewPhoto(house, p.name, p.area);
  if (viewOf(house, p.id)) invalid(`'${p.id}' already exists`);
  const size = p.size.map((v) => Math.trunc(Number(v))); // (Python's int())
  const photo = photoFrom({ id: p.id, name: p.name, file: p.file, size, area: p.area, crop: p.crop ? [...p.crop] : [0, 0, 0, 0] });
  (house.photos ??= []).push(photo as Photo);
  return ["photos"];
}
type Photo = NonNullable<House["photos"]>[number];

// what set_photo may change; id / file / size / markers are not part of it (ops.py PHOTO_FIELDS)
const PHOTO_FIELDS = ["name", "area", "crop", "links", "pins"];

// ---- appliances (ops.py; services.py's appliance actions) -----------------------

type Appliance = ApplianceProfile;
type Unit = ApplianceUnitProfile;
const isDict = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
/** voluptuous `dict`: a dictionary */
const vDict: Check = (v) => (isDict(v) ? v : invalid("expected a dictionary"));

/** An appliance's sensor entity (services.py _appliance_entity: the id Home
 *  Assistant falls back to - the app's homes always use it). */
export function applianceEntity(applianceId: string): string {
  return `sensor.room_tiles_${applianceId}`;
}

/** MIRRORED: services.py _robot_entity - a robot vacuum's sensor (the app's homes: always this). */
export function robotEntity(robotId: string): string {
  return `sensor.room_tiles_${robotId}`;
}

// MIRRORED: ops.py set_appliance - add an appliance profile, or replace the
// one with the same id (model.py Appliance.from_dict; known presets only)
function setAppliance(house: House, ap: Json): string[] {
  const made = applianceFrom(ap) as Appliance;
  for (const u of made.units) if (!Object.hasOwn(PRESETS, u.preset)) invalid(`unknown appliance preset '${u.preset}'`);
  const list = (house.appliances ??= []);
  const i = list.findIndex((a) => a.id === made.id);
  if (i < 0) list.push(made);
  else list[i] = made;
  return ["appliances"];
}

// MIRRORED: ops.py remove_appliance
function removeAppliance(house: House, id: string): string[] {
  const list = house.appliances ?? [];
  if (!list.some((a) => a.id === id)) invalid(`no appliance '${id}'`);
  house.appliances = list.filter((a) => a.id !== id);
  dropApplianceRules(house, id);
  return ["appliances"];
}

// MIRRORED: ops.py _drop_appliance_rules - an appliance went: nothing waits for it to start any more
function dropApplianceRules(house: House, id: string): void {
  for (const ap of house.appliances ?? []) for (const u of ap.units) u.clear = u.clear.filter((c) => c !== `appliance:${id}`);
}

// MIRRORED: ops.py _replace_entity - tiles and markers using `old` point at
// `now` (an appliance merged into another); `old`'s catalog entry goes
function replaceEntity(house: House, old: string, now: string): Set<string> {
  const sections = new Set<string>();
  for (const a of house.areas) {
    // (a board already showing `now`: the `old` tile goes - one tile, not two alike)
    for (const g of Object.values(a.tiles)) {
      let shown = g.some((t) => t?.entity === now);
      g.forEach((t, i) => {
        if (t?.entity !== old) return;
        if (shown) g[i] = null;
        else (t.entity = now), (shown = true);
        sections.add("areas");
      });
    }
  }
  for (const m of allMarkers(house)) if (m.entity === old) (m.entity = now), sections.add(photoOf(house, m.map) ? "photos" : "markers");
  if (house.catalog.entries.some((e) => e.entity === old)) {
    house.catalog.entries = house.catalog.entries.filter((e) => e.entity !== old);
    sections.add("catalog");
  }
  return sections;
}

// MIRRORED: ops.py _pair_rules - a washer sharing a tile with a dryer waits
// for it (switch over until the dryer starts), as setup pairs them
function pairRules(units: Unit[]): void {
  const dryer = units.find((u) => u.appliance === "dryer");
  for (const u of units) {
    u.clear = u.clear.filter((c) => !c.startsWith("appliance:")); // (now on this tile)
    if (u.appliance === "washer" && dryer && u.finished !== "idle" && !u.clear.includes(`unit:${dryer.id}`)) {
      u.finished = "waiting";
      u.clear = [...u.clear, `unit:${dryer.id}`];
    }
  }
}

// MIRRORED: ops.py combine_appliances - two one-unit appliances on one tile:
// `second`'s unit joins `first` (a dryer always on top), `second` goes; its
// tiles / markers move to `first`'s sensor. Named "Laundry" / "Dishwashers"
// (the house's wording), else "<first> + <second>" - unless `name` is given.
function combineAppliances(house: House, first: string, second: string, name: string | undefined, home: HouseHome): string[] {
  const list = house.appliances ?? [];
  const a = list.find((x) => x.id === first);
  const b = list.find((x) => x.id === second);
  if (!a || !b || a === b) return invalid("pick two different appliances");
  if (a.units.length !== 1 || b.units.length !== 1) invalid("only two single appliances can share a tile");
  const unit = b.units[0];
  if (unit.id === a.units[0].id) unit.id = `${unit.id}_2`;
  unit.clear = unit.clear.filter((c) => !c.startsWith("unit:") && !c.startsWith("appliance:"));
  a.units.push(unit);
  // a dryer always goes above its washer (Swap order changes it later)
  const rank = (u: Unit) => (u.appliance === "dryer" ? 0 : 1);
  a.units.sort((x, y) => rank(x) - rank(y));
  pairRules(a.units);
  const kinds = new Set<string>(a.units.map((u) => u.appliance));
  const laundry = kinds.size === 2 && kinds.has("washer") && kinds.has("dryer");
  const dishes = kinds.size === 1 && kinds.has("dishwasher");
  const before = a.name;
  a.name = (name ?? "").trim() || (laundry ? home.word("names.laundry") : dishes ? home.word("names.dishwashers") : `${a.name} + ${b.name}`);
  house.appliances = list.filter((x) => x.id !== second);
  dropApplianceRules(house, second);
  const moved = replaceEntity(house, applianceEntity(second), applianceEntity(first));
  // its tile takes the new name, as a rename does
  return sorted(new Set(["appliances", ...moved, ...followApplianceName(house, applianceEntity(first), before, a.name, home.lang)]));
}

// MIRRORED: ops.py split_appliance - one unit of a two-unit appliance gets its
// own tile: a new appliance named after the unit (the tiles stay with the
// other unit) -> [sections, the new appliance's id]
function splitAppliance(house: House, id: string, unitId: string): [string[], string] {
  const list = (house.appliances ??= []);
  const a = list.find((x) => x.id === id);
  if (!a) return invalid(`no appliance '${id}'`);
  const unit = a.units.find((u) => u.id === unitId);
  if (!unit || a.units.length !== 2) return invalid("only a unit of a two-unit appliance can be split off");
  a.units = a.units.filter((u) => u.id !== unitId);
  const taken = new Set(list.map((x) => x.id));
  let newId = unit.id;
  for (let n = 1; taken.has(newId); ) newId = `${unit.id}_${++n}`;
  // a washer keeps its Switch Over: now emptied by the dryer's own tile starting
  const all = [...a.units, unit];
  const tileOf = (u: Unit) => (u !== unit ? a.id : newId);
  const dryer = all.find((u) => u.appliance === "dryer");
  for (const u of all) {
    const wasWaiting = u.finished === "waiting" && dryer !== undefined && u !== dryer;
    u.clear = u.clear.filter((c) => !c.startsWith("unit:"));
    if (wasWaiting) u.clear.push(`appliance:${tileOf(dryer!)}`);
    else if (u.finished === "waiting") u.finished = "done";
  }
  list.push({ id: newId, name: unit.label, units: [unit] });
  return [["appliances"], newId];
}

// MIRRORED: ops.py follow_appliance_name - a renamed appliance: its catalog
// entry (what tiles show) takes a short name suggested from the new name
function followApplianceName(house: House, entity: string, old: string | null, now: string, lang: string): string[] {
  const entry = house.catalog.entries.find((e) => e.entity === entity);
  if (!entry || old === null || old === now) return [];
  [entry.short_name, entry.review] = suggest(now, lang);
  return ["catalog"];
}

// MIRRORED: ops.py remove_pool
function removePool(house: House, id: string): string[] {
  const list = house.pools ?? [];
  if (!list.some((p) => p.id === id)) invalid(`no pool '${id}'`);
  house.pools = list.filter((p) => p.id !== id);
  return ["pools"];
}

// MIRRORED: ops.py set_robot - add / replace a robot vacuum profile (an edit
// without its answers or rooms keeps the ones it had)
function setRobot(house: House, robot: Json): string[] {
  const made = robotFrom(robot) as RobotProfile;
  const list = (house.robots ??= []);
  const i = list.findIndex((r) => r.id === made.id);
  if (i >= 0 && !Object.hasOwn(robot, "overrides") && list[i].overrides && Object.keys(list[i].overrides!).length) made.overrides = { ...list[i].overrides };
  if (i >= 0 && !Object.hasOwn(robot, "rooms") && list[i].rooms && Object.keys(list[i].rooms!).length) made.rooms = { ...list[i].rooms };
  if (i < 0) list.push(made);
  else list[i] = made;
  return ["robots"];
}

// MIRRORED: ops.py remove_robot
function removeRobot(house: House, id: string): string[] {
  const list = house.robots ?? [];
  if (!list.some((r) => r.id === id)) invalid(`no robot vacuum '${id}'`);
  house.robots = list.filter((r) => r.id !== id);
  return ["robots"];
}

/** `profile.get(key) or {}`-style: a dictionary, or {} when empty (anything else fails in Python) */
function dictOr(v: unknown): Json {
  if (!pyBool(v)) return {};
  return isDict(v) ? v : invalid("expected a dictionary");
}

// MIRRORED: ops.py device_keys - the entities that identify a found / set-up
// device: an appliance's unit status entities, a pool's water temperature (or
// heater) per body, a vacuum's entity. (One that isn't text: refused - Python
// would keep it.)
function deviceKeys(kind: string, profile: Json): string[] {
  let keys: unknown[];
  if (kind === "appliance") {
    const units = pyBool(profile.units) ? profile.units : [];
    if (!Array.isArray(units)) invalid("units must be a list");
    keys = (units as unknown[]).map((u) => (isDict(u) ? u : invalid("a unit must be a dictionary"))).filter((u) => pyBool(u.status)).map((u) => u.status);
  } else if (kind === "pool") {
    keys = [];
    for (const b of ["pool", "spa"]) {
      const body = dictOr(profile[b]);
      if (pyBool(body.temp) || pyBool(body.heater)) keys.push(pyBool(body.temp) ? body.temp : body.heater);
    }
  } else if (kind === "robot") {
    keys = pyBool(profile.vacuum) ? [profile.vacuum] : [];
  } else return invalid(`unknown kind '${kind}'`);
  return keys.map((k) => (typeof k === "string" ? k : invalid("a device's entities are entity ids")));
}

// MIRRORED: ops.py ignore_device - a device ignored: it leaves Room Tiles if it
// was set up (`setUpId`) and waits under Ignored
function ignoreDevice(house: House, kind: string, entities: string[], setUpId: string | undefined): string[] {
  const sections = new Set(["appliances"]); // (the found lists are worked out again)
  if (setUpId !== undefined) {
    const remove = kind === "appliance" ? removeAppliance : kind === "pool" ? removePool : removeRobot;
    for (const s of remove(house, setUpId)) sections.add(s);
  }
  const ignored = (house.ignored ??= []);
  for (const e of entities) if (!ignored.includes(e)) ignored.push(e);
  return sorted(sections);
}

// MIRRORED: ops.py unignore - set up again: its entities leave the ignored list
function unignore(house: House, entities: string[]): void {
  if (house.ignored) house.ignored = house.ignored.filter((e) => !entities.includes(e));
}

// MIRRORED: defaults.py place_new_items - new Room Tiles tiles (an appliance
// just set up), each with the entity it's made from (its area is the tile's -
// home.area): the area's boards the user never changed are worked out again
// with it (home.items: the area's tiles, the new ones join them); the areas
// whose changed boards don't have it come back - the dashboard asks about
// those. (Areas not filled yet get it when they're filled.)
export function placeNew(house: House, made: [Item, string | null][], home: HouseHome): [Set<string>, string[]] {
  const areaOf = (e: string | null) => (e ? (home.area?.(e) ?? null) : null);
  const byArea = new Map<string, Item[]>();
  for (const [item, source] of made) {
    const aid = areaOf(item[0]) || areaOf(source); // (tile_area: its sensor's area, else its source's)
    if (aid) byArea.set(aid, [...(byArea.get(aid) ?? []), item]);
  }
  const sections = new Set<string>();
  const ask: string[] = [];
  for (const [aid, extra] of byArea) {
    const area = house.areas.find((a) => a.id === aid);
    if (!area || area.hidden || !area.filled) continue;
    const [first, own] = home.items(area);
    const have = new Set(own.map((it) => it[0]));
    const items = [...own];
    for (const it of extra) if (!have.has(it[0])) have.add(it[0]), items.push(it);
    const ordered = boardOrder(items);
    const edited = area.edited ?? [];
    // still all automatic: it starts on 6x3 when 5x2 can't hold it now
    if (!edited.length) area.layout = startLayout(first, ordered, Boolean(house.photos?.some((p) => p.area === area.id)));
    for (const layout of LAYOUT_LIST) {
      if (!edited.includes(layout)) for (const s of fillBoard(house, area, layout, first, ordered, home.lang)) sections.add(s);
      else if (!extra.every((it) => area.tiles[layout].some((t) => t?.entity === it[0])) && !ask.includes(aid)) ask.push(aid);
    }
  }
  return [sections, ask];
}

/** model.py client_dict: the house as the dashboard gets it - each photo tile
 *  on its board, where the board's own slot is empty. (`doc` isn't changed.) */
export function clientDoc<T extends Pick<House, "areas" | "photos">>(doc: T): T {
  if (!doc.photos?.some((p) => p.tiles.length)) return doc;
  const areas = new Map(doc.areas.map((a) => [a.id, { ...a, tiles: { ...a.tiles } }]));
  for (const p of doc.photos) {
    for (const t of p.tiles) {
      const a = areas.get(t.area);
      const g = a?.tiles[t.layout as Layout];
      if (a && g && t.slot < g.length && g[t.slot] === null) {
        const copy = [...g];
        copy[t.slot] = { kind: "photo", photo: p.id };
        a.tiles[t.layout as Layout] = copy;
      }
    }
  }
  return { ...doc, areas: doc.areas.map((a) => areas.get(a.id) as Area) };
}

/** The edits a stored house carries out itself, by their services.py name:
 *  the edit's data as the dashboard sends it (checked as the service's
 *  schema checks it) -> what changed. HouseError: refused (nothing changes);
 *  HouseUnsupported: not in this home yet. */
export const EDIT_RULES: Record<string, (house: House, data: Record<string, any>, home: HouseHome, side: HouseSide) => EditResult> = {
  // Area Lights: `entity` = one entity (e.g. a group); none = every light in
  // the area. `exclude` (absent = unchanged) replaces the exclude list.
  set_area_lights(house, data) {
    const d = schema<{ area: string; entity?: string | null; exclude?: string[] }>(data, { area: vStr }, { entity: vEntityOrNone, exclude: vList(vEntity) });
    const area = areaOf(house, d.area);
    area.lights = d.entity || null;
    if (d.exclude !== undefined) area.lights_exclude = [...new Set(d.exclude.filter(Boolean))].sort(byCodePoint);
    return { sections: ["areas"] };
  },
  // whether Room Tiles makes its "<Area> Lights" light for the area
  set_area_light_entity(house, data) {
    const d = schema<{ area: string; enabled: boolean }>(data, { area: vStr, enabled: vBool });
    areaOf(house, d.area).light_entity = d.enabled;
    return { sections: ["areas"] };
  },
  // show / hide an area, or move it to `position` (0 = first) in the order
  set_area(house, data) {
    const d = schema<{ area: string; hidden?: boolean; position?: number }>(data, { area: vStr }, { hidden: vBool, position: vSlot });
    const area = areaOf(house, d.area);
    if (d.hidden !== undefined) area.hidden = d.hidden;
    if (d.position !== undefined) {
      const rest = house.areas.filter((a) => a.id !== d.area);
      const pos = Math.max(0, Math.min(rest.length, d.position));
      house.areas = [...rest.slice(0, pos), area, ...rest.slice(pos)];
    }
    return { sections: ["areas"] };
  },
  // set (and confirm) the short name of an area or a catalog entity
  set_short_name(house, data) {
    const d = schema<{ short_name: string; area?: string; entity?: string }>(data, { short_name: vStr }, { area: vStr, entity: vEntity });
    if ((d.area === undefined) === (d.entity === undefined)) invalid("give either an area or an entity");
    const short = d.short_name.split(/\s+/).filter(Boolean).join(" ");
    if (!short) throw new HouseError("the short name can't be empty");
    if ([...short].length > MAX_SHORT_NAME) throw new HouseError(`'${short}' is longer than ${MAX_SHORT_NAME} characters`);
    if (!fits(short)) throw new HouseError(`'${short}': due to font width, this is still too wide. Try fewer or narrower characters.`);
    if (d.area !== undefined) {
      const area = areaOf(house, d.area);
      area.short_name = short;
      area.review = false;
      return { sections: ["areas"] };
    }
    const entry = house.catalog.entries.find((e) => e.entity === d.entity);
    if (!entry) throw new HouseError(`'${d.entity}' is not in the catalog`);
    entry.short_name = short;
    entry.review = false;
    return { sections: ["catalog"] };
  },
  // catalog entities' short names back to what Room Tiles suggests from
  // their full names - every entity's, or just `entities`
  reset_short_names(house, data, home) {
    const d = schema<{ entities?: string[] }>(data, {}, { entities: vList(vEntity) });
    let changed = 0;
    for (const e of house.catalog.entries) {
      if (d.entities !== undefined && !d.entities.includes(e.entity)) continue;
      const [short, review] = suggest(home.entity(e.entity).name, home.lang);
      if (short !== e.short_name || review !== e.review) (e.short_name = short), (e.review = review), changed++;
    }
    return { sections: changed ? ["catalog"] : [], answer: { changed } };
  },
  // the waiting short names confirmed as they are; those too wide stay
  accept_short_names(house, data) {
    const d = schema<{ entities?: string[] }>(data, {}, { entities: vList(vEntity) });
    const [sections, left] = acceptShortNames(house, d.entities);
    return { sections, answer: { left } };
  },
  // (the whole home's - "" weather = the home's first; "" temperature = the forecast's; calendars in order, each once)
  set_settings(house, data) {
    const d = schema<{ auto_add_areas?: boolean; auto_update_panels?: boolean; idle_weather?: string; idle_calendars?: string[]; idle_times_only?: boolean; home_temperature?: string }>(
      data,
      {},
      {
        auto_add_areas: vBool,
        auto_update_panels: vBool,
        idle_weather: (v) => (v === "" ? v : vDomain("weather")(v)),
        idle_calendars: vList(vDomain("calendar")),
        idle_times_only: vBool,
        home_temperature: (v) => (v === "" ? v : vDomain("sensor")(v)),
      },
    );
    if (d.auto_add_areas !== undefined) house.settings.auto_add_areas = d.auto_add_areas;
    if (d.auto_update_panels !== undefined) house.settings.auto_update_panels = d.auto_update_panels;
    if (d.idle_weather !== undefined) house.settings.idle_weather = d.idle_weather;
    if (d.idle_calendars !== undefined) house.settings.idle_calendars = [...new Set(d.idle_calendars)];
    if (d.idle_times_only !== undefined) house.settings.idle_times_only = d.idle_times_only;
    if (d.home_temperature !== undefined) house.settings.home_temperature = d.home_temperature;
    return { sections: ["settings"] };
  },

  // a tile in a slot: with only `entity`, the kind comes from the catalog;
  // `name` overrides the catalog's short name for this tile only
  set_tile(house, data) {
    const d = schema<{ area: string; layout: Layout; slot: number; entity?: string; kind?: string; name?: string; photo?: string; calendars?: string[]; show_names?: boolean }>(
      data,
      { area: vStr, layout: vLayout, slot: vSlot },
      { entity: vEntity, kind: vIn([...TILE_KINDS, "photo"]), name: vStr, photo: vStr, calendars: vListOf(vStr), show_names: vBool },
    );
    return { sections: sorted(setTile(house, d.area, d.layout, d.slot, d.entity, d.kind, d.name, d.photo, d.calendars, d.show_names)) };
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
  // MIRRORED: ops.py add_marker (+ services.py ADD_MARKER_SCHEMA) - an entity on
  // a map layer (default: the map's first), or on a photo; answer: its id
  add_marker(house, data, home) {
    const d = schema<{ map: string; entity: string; x: number; y: number; layer?: string; show_name?: boolean }>(
      data,
      { map: vStr, entity: vEntity, x: vCoord, y: vCoord },
      { layer: vStr, show_name: vBool },
    );
    const view = viewOf(house, d.map);
    if (!view) invalid(`no map '${d.map}'`);
    const layer = d.layer || view!.layers[0].id;
    if (!layerIds(view!).has(layer)) invalid(`map '${d.map}' has no layer '${layer}'`);
    const id = newId(home);
    if (allMarkers(house).some((m) => m.id === id)) invalid(`marker '${id}' already exists`);
    const marker = { id, map: d.map, entity: d.entity, x: d.x, y: d.y, layer, show_name: d.show_name ?? false };
    const photo = photoOf(house, d.map);
    if (photo) photo.markers.push(marker);
    else house.markers = [...(house.markers ?? []), marker];
    return { sections: [photo ? "photos" : "markers"], answer: { marker: id } };
  },
  // MIRRORED: ops.py update_marker - a marker's position / map / layer / name shown
  update_marker(house, data) {
    const { marker: id, ...changes } = schema<{ marker: string; map?: string; x?: number; y?: number; layer?: string; show_name?: boolean }>(
      data,
      { marker: vStr },
      { map: vStr, x: vCoord, y: vCoord, layer: vStr, show_name: vBool },
    );
    const marker = allMarkers(house).find((m) => m.id === id);
    if (!marker) invalid(`no marker '${id}'`);
    const onPhoto = Boolean(photoOf(house, marker!.map));
    if (onPhoto && (changes.map ?? marker!.map) !== marker!.map) invalid("a photo's marker stays on its photo");
    if (changes.map !== undefined && !mapOf(house, changes.map) && !onPhoto) invalid(`no map '${changes.map}'`);
    const target = viewOf(house, changes.map ?? marker!.map)!;
    if (!layerIds(target).has(changes.layer ?? marker!.layer)) {
      if (changes.layer !== undefined) invalid(`map '${target.id}' has no layer '${changes.layer}'`);
      changes.layer = target.layers[0].id; // (moved to a map without that layer)
    }
    Object.assign(marker!, changes);
    return { sections: [onPhoto ? "photos" : "markers"] };
  },
  // MIRRORED: ops.py remove_marker
  remove_marker(house, data) {
    const d = schema<{ marker: string }>(data, { marker: vStr });
    const markers = (house.markers ?? []) as Json[];
    if (markers.some((m) => m.id === d.marker)) {
      house.markers = markers.filter((m) => m.id !== d.marker);
      return { sections: ["markers"] };
    }
    for (const p of house.photos ?? []) {
      if (p.markers.some((m) => m.id === d.marker)) {
        p.markers = p.markers.filter((m) => m.id !== d.marker);
        return { sections: ["photos"] };
      }
    }
    return invalid(`no marker '${d.marker}'`);
  },
  // services.py SET_MARKERS_SCHEMA, then setMarkers (the map editor's Save)
  set_markers(house, data, home) {
    const d = schema<{ map: string; markers: Json[]; photos?: Json[] }>(data, { map: vStr, markers: vListOf(MARKER_ITEM) }, { photos: vListOf(PHOTO_LINK_ITEM) });
    return { sections: setMarkers(house, d.map, d.markers, d.photos, home) };
  },
  // services.py SET_MAP_SCHEMA, then setMap (the map editor's Save)
  set_map(house, data, home) {
    const { map: id, ...fields } = schema<Json>(data, { map: vStr }, Object.fromEntries(MAP_FIELDS.map((f) => [f, vAny])));
    return { sections: setMap(house, id, fields, home) };
  },
  // MIRRORED: ops.py add_map - a new, empty map at the end; answer: its id
  add_map(house, data, home) {
    const d = schema<{ name: string; ha_floor?: string | null }>(data, { name: vStr }, { ha_floor: vStrOrNone });
    const name = tidy(d.name);
    if (!name) invalid("a map needs a name");
    const maps = (house.maps ?? []) as Json[];
    if (maps.length >= MAX_MAPS) invalid(`at most ${MAX_MAPS} maps`);
    const id = mapId(house, name);
    house.maps = [...maps, mapFrom({ id, name, bounds: [0, 0, 1000, 600], ha_floor: d.ha_floor || null }, home.word("names.layer_main"))];
    return { sections: ["maps"], answer: { map: id } };
  },
  // MIRRORED: ops.py remove_map - a map with its markers; links to it go too.
  // The last map can't go.
  remove_map(house, data, _home, side) {
    const d = schema<{ map: string }>(data, { map: vStr });
    const maps = (house.maps ?? []) as Json[];
    if (!mapOf(house, d.map)) invalid(`no map '${d.map}'`);
    if (maps.length === 1) invalid("the last map can't be deleted");
    house.maps = maps.filter((m) => m.id !== d.map);
    for (const m of house.maps as Json[]) m.links = m.links.filter((lk: Json) => lk.to !== d.map);
    house.markers = ((house.markers ?? []) as Json[]).filter((mk) => mk.map !== d.map);
    for (const p of house.photos ?? []) {
      p.links = p.links.filter((lk) => lk.to !== d.map);
      p.pins = p.pins.filter((pin) => pin.map !== d.map);
    }
    // (services.py _remove_map: its backups go too)
    return { sections: ["maps", "markers", "photos"], side: dropMapBackups(side, d.map) };
  },
  // MIRRORED: ops.py order_maps - every map exactly once
  order_maps(house, data) {
    const d = schema<{ order: string[] }>(data, { order: vListOf(vStr) });
    const maps = (house.maps ?? []) as Json[];
    const ids = maps.map((m) => m.id as string);
    if (JSON.stringify([...d.order].sort(byCodePoint)) !== JSON.stringify(ids.sort(byCodePoint))) invalid("the order must list every map exactly once");
    const byId = new Map(maps.map((m) => [m.id, m]));
    house.maps = d.order.map((i) => byId.get(i));
    return { sections: ["maps"] };
  },

  // ---- map backups (Map settings > Backups) and starting maps over

  // MIRRORED: services.py _backup_map - the map as it is now; answer: the backup's id
  backup_map(house, data, home, side) {
    const d = schema<{ map: string }>(data, { map: vStr });
    const b = backupOf(house, d.map, home);
    if (!b) invalid(`no map '${d.map}'`);
    addBackup(side, b!);
    return { sections: [], side: true, answer: { backup: b!.id } };
  },
  // MIRRORED: services.py _restore_map_backup - the backup back on its map.
  // `backup_first` (on by default): the map as it was is backed up first
  // (answer: its id) - unless it's already one of its backups.
  restore_map_backup(house, data, home, side) {
    const d = schema<{ backup: string; backup_first?: boolean }>(data, { backup: vStr }, { backup_first: vBool });
    const b = side.map_backups.find((x) => x.id === d.backup);
    if (!b) invalid(`no map backup '${d.backup}'`);
    if (!mapOf(house, b!.map)) invalid(`no map '${b!.map}'`);
    const before = backupOf(house, b!.map, home, true)!;
    const keep = (d.backup_first ?? true) && !ofMap(side, b!.map).some((old) => same(before, old));
    const sections = restoreBackup(house, b!, home);
    if (keep) addBackup(side, before);
    return { sections, side: keep, answer: { before: keep ? before.id : null } };
  },
  // MIRRORED: services.py _delete_map_backup
  delete_map_backup(house, data, _home, side) {
    const d = schema<{ backup: string }>(data, { backup: vStr });
    if (!side.map_backups.some((b) => b.id === d.backup)) invalid(`no map backup '${d.backup}'`);
    side.map_backups = side.map_backups.filter((b) => b.id !== d.backup);
    return { sections: [], side: true };
  },
  // MIRRORED: services.py _regenerate_maps - new starter maps: each map with
  // a floor, and the starter "Home" / "Other" maps, gets the drawing a new
  // house gets, in place, with a lights marker per room; each backed up
  // first ("Before new starter maps"). `maps`: only these.
  regenerate_maps(house, data, home, side) {
    const d = schema<{ maps?: string[] }>(data, {}, { maps: vList(vStr) });
    const shown = new Set(house.areas.filter((a) => !a.hidden).map((a) => a.id));
    const rooms = (home.rooms?.() ?? house.areas.map((a) => ({ id: a.id, name: a.name, floor: a.floor ?? null }))).filter((a) => shown.has(a.id));
    const before = new Map(((house.maps ?? []) as Json[]).map((m) => [m.id, backupOf(house, m.id, home, true, "start_over")!]));
    const [sections, redone, added] = startOverMaps(house, rooms, home.floors?.() ?? [], d.maps ?? null, home);
    if (!sections.length) return { sections: [], answer: { maps: [], new: [] } };
    const done = new Set([...redone, ...added]);
    const out = new Set(sections);
    for (const area of house.areas) {
      const lights = area.hidden ? null : home.marker?.(area);
      if (lights) for (const s of placeMarker(house, area, lights, () => newId(home), done)) out.add(s);
      if (!area.hidden) for (const s of placeRoomMarkers(house, area, () => newId(home), done)) out.add(s);
    }
    for (const mid of redone) addBackup(side, before.get(mid)!);
    return { sections: sorted(out), side: redone.length > 0, answer: { maps: redone.map((mid) => ({ map: mid, backup: before.get(mid)!.id })), new: added } };
  },
  // a photo's name, area (it becomes that area's last), crop (x, y, width,
  // height in the picture's pixels), links or pins
  set_photo(house, data) {
    const d = schema<Json>(data, { photo: vStr }, Object.fromEntries(PHOTO_FIELDS.map((f) => [f, vAny])));
    const photo = photoOf(house, d.photo);
    if (!photo) invalid(`no photo '${d.photo}'`);
    const fields: Json = { ...d };
    delete fields.photo;
    if ("name" in fields && tidy(strOr(fields.name)) !== photo!.name) fields.name = checkPhotoName(house, fields.name, d.photo);
    const fresh = photoFrom({ ...photo, ...fields }) as Photo;
    const photos = house.photos!;
    const i = photos.indexOf(photo!);
    if (fresh.area !== photo!.area) photos.splice(i, 1), photos.push(fresh);
    else photos[i] = fresh;
    return { sections: ["photos"] };
  },
  // a photo with its markers, tiles and the links to it (other photos' on it
  // too) - its picture goes once the house no longer has it
  remove_photo(house, data) {
    const d = schema<{ photo: string }>(data, { photo: vStr });
    if (!photoOf(house, d.photo)) invalid(`no photo '${d.photo}'`);
    house.photos = house.photos!.filter((p) => p.id !== d.photo);
    for (const p of house.photos) p.pins = p.pins.filter((pin) => pin.map !== d.photo);
    return { sections: ["photos"] };
  },
  // the photos in this order (an area's are swiped through in it): every photo once
  order_photos(house, data) {
    const d = schema<{ order: string[] }>(data, { order: vListOf(vStr) });
    const photos = house.photos ?? [];
    const key = (ids: string[]) => JSON.stringify([...ids].sort());
    if (key(d.order) !== key(photos.map((p) => p.id))) invalid("the order must list every photo exactly once");
    const byId = new Map(photos.map((p) => [p.id, p]));
    house.photos = d.order.map((id) => byId.get(id) as Photo);
    return { sections: ["photos"] };
  },

  // ---- appliances (services.py's appliance actions; clear_appliance needs a
  // running appliance's memory: Home Assistant only)

  // MIRRORED: services.py _set_appliance - add / replace an appliance profile;
  // it's offered in the tile picker at once, a renamed one's tile follows its
  // name, a new one goes on its area's automatic boards. Answer: its sensor
  // entity, the areas whose own boards lack it (the dashboard asks).
  set_appliance(house, data, home) {
    const ap = schema<{ appliance: Json }>(data, { appliance: vDict }).appliance;
    const entity = applianceEntity(typeof ap.id === "string" ? ap.id : "");
    const isNew = !(house.appliances ?? []).some((a) => a.id === ap.id);
    const before = (house.appliances ?? []).find((a) => a.id === ap.id)?.name ?? null;
    const sections = new Set(setAppliance(house, ap));
    unignore(house, deviceKeys("appliance", ap));
    const name = pyBool(ap.name) ? pyStr(ap.name) : entity;
    for (const s of catalogAdd(house, entity, "appliance", name, null, false, home.lang)[0]) sections.add(s);
    for (const s of followApplianceName(house, entity, before, name, home.lang)) sections.add(s);
    let ask: string[] = [];
    if (isNew) {
      const made = house.appliances!.find((a) => a.id === ap.id)!;
      const [placed, areas] = placeNew(house, [[[entity, "appliance", name, false], made.units[0]?.status ?? null]], home);
      for (const s of placed) sections.add(s);
      ask = areas;
    }
    return { sections: sorted(sections), answer: { entity, ask } };
  },
  // MIRRORED: services.py _set_robot - add / replace a robot vacuum; a new one
  // is offered in the tile picker at once. Answer: its sensor entity, the
  // areas whose own boards lack its new tile.
  set_robot(house, data, home) {
    const rb = { ...schema<{ robot: Json }>(data, { robot: vDict }).robot };
    delete rb.notes;
    delete rb.clean_area;
    const entity = robotEntity(typeof rb.id === "string" ? rb.id : "");
    const isNew = !(house.robots ?? []).some((r) => r.id === rb.id);
    const sections = new Set(setRobot(house, rb));
    unignore(house, deviceKeys("robot", rb));
    const name = pyBool(rb.name) ? pyStr(rb.name) : entity;
    for (const s of catalogAdd(house, entity, "vacuum", name, null, false, home.lang)[0]) sections.add(s);
    let ask: string[] = [];
    if (isNew) {
      const [placed, areas] = placeNew(house, [[[entity, "vacuum", name, false], typeof rb.vacuum === "string" ? rb.vacuum : null]], home);
      for (const s of placed) sections.add(s);
      ask = areas;
    }
    return { sections: sorted(sections), answer: { entity, ask } };
  },
  // MIRRORED: services.py _remove_appliance
  remove_appliance(house, data) {
    const d = schema<{ appliance: string }>(data, { appliance: vStr });
    return { sections: removeAppliance(house, d.appliance) };
  },
  // MIRRORED: services.py _combine_appliances - two single appliances on one tile (the first on top)
  combine_appliances(house, data, home) {
    const d = schema<{ appliance: string; with: string; name?: string }>(data, { appliance: vStr, with: vStr }, { name: vStr });
    return { sections: combineAppliances(house, d.appliance, d.with, d.name, home) };
  },
  // MIRRORED: services.py _split_appliance - one unit of a two-unit appliance
  // gets its own tile, offered in the tile picker at once. Answer: the new
  // appliance and its sensor entity.
  split_appliance(house, data, home) {
    const d = schema<{ appliance: string; unit: string }>(data, { appliance: vStr, unit: vStr });
    const [done, newId] = splitAppliance(house, d.appliance, d.unit);
    const ap = house.appliances!.find((a) => a.id === newId)!;
    const [added] = catalogAdd(house, applianceEntity(newId), "appliance", ap.name, null, false, home.lang);
    return { sections: sorted(new Set([...done, ...added])), answer: { appliance: newId, entity: applianceEntity(newId) } };
  },
  // MIRRORED: services.py _ignore_device - ignore a found device (or a set-up
  // one: it leaves Room Tiles); it waits under Ignored on the Appliances page
  ignore_device(house, data) {
    const d = schema<{ kind: string; device: Json; set_up_id?: string }>(data, { kind: vIn(["appliance", "pool", "robot"]), device: vDict }, { set_up_id: vStr });
    return { sections: ignoreDevice(house, d.kind, deviceKeys(d.kind, d.device), d.set_up_id) };
  },
};

/** Questions about the house (an answer, nothing changes), by their services.py name. */
export const QUERY_RULES: Record<string, (house: House, data: Record<string, any>, home: HouseHome, side: HouseSide) => Record<string, unknown>> = {
  // MIRRORED: services.py _map_backups - a map's backups, newest first; and
  // whether the map as it is now is one of them (restoring loses nothing)
  map_backups(house, data, home, side) {
    const d = schema<{ map: string }>(data, { map: vStr });
    const backups = ofMap(side, d.map);
    const now = backupOf(house, d.map, home);
    return { backups: backups.map(summary), backed_up: now !== null && backups.some((b) => same(now, b)) };
  },
};

/** A question by name (HouseUnsupported: not in this home yet; HouseError: refused). */
export function applyQuery(house: House, name: string, data: Record<string, any>, home: HouseHome, side: HouseSide): Record<string, unknown> {
  const rule = Object.hasOwn(QUERY_RULES, name) ? QUERY_RULES[name] : undefined;
  if (!rule) throw new HouseUnsupported(`'${name}': not in this home yet`);
  return rule(house, data, home, side);
}

/** map_backups.py snapshot: a new backup of the map (null: no such map) */
function backupOf(house: House, mapId: string, home: HouseHome, auto = false, reason?: string): Json | null {
  return mapOf(house, mapId) ? snapshot(house, mapId, newId(home), home.now?.() ?? utcStamp(new Date()), auto, reason) : null;
}

// MIRRORED: map_backups.py restore - a backup back on its map (links to maps
// gone since are left out). The changed sections.
function restoreBackup(house: House, backup: Json, home: HouseHome): string[] {
  const mapId = backup.map;
  const fields: Json = { ...backup.drawing };
  const maps = new Set(((house.maps ?? []) as Json[]).map((m) => m.id));
  fields.links = (pyBool(fields.links) ? (fields.links as Json[]) : []).filter((lk) => {
    if (!lk || typeof lk !== "object" || Array.isArray(lk)) invalid("a link must be a dictionary");
    return maps.has(lk.to) && lk.to !== mapId;
  });
  const sections = new Set(setMap(house, mapId, fields, home));
  for (const s of setMarkers(house, mapId, pyBool(backup.markers) ? backup.markers : [], undefined, home)) sections.add(s);
  return sorted(sections);
}

// MIRRORED: ops.py start_over_maps - each map with a floor of the home, and
// the starter "Home" / "Other" maps, gets a starter drawing in place (name and
// floor stay) and is `generated` again; its markers go. A floor with areas but
// no map gets a new one (not when `only` names maps). Maps without a floor
// stay as they are. -> the sections, the maps started over, the new maps.
function startOverMaps(house: House, areas: AreaInfo[], floors: FloorInfo[], only: string[] | null, home: HouseHome): [string[], string[], string[]] {
  const main = home.word("names.layer_main");
  const floorIds = new Set<unknown>(floors.map((f) => f.id));
  if (only !== null) for (const mid of only) if (!mapOf(house, mid)) invalid(`no map '${mid}'`);
  // a floor's map: the first map on it
  const byFloor = new Map<unknown, string>();
  for (const m of (house.maps ?? []) as Json[]) if (floorIds.has(m.ha_floor) && !byFloor.has(m.ha_floor)) byFloor.set(m.ha_floor, m.id);
  const added: string[] = [];
  if (only === null) {
    for (const f of [...floors].sort(floorOrder)) {
      if (byFloor.has(f.id) || !areas.some((a) => a.floor === f.id)) continue;
      if ((house.maps ?? []).length >= MAX_MAPS) break; // (its areas go on "Home" / "Other", if there is one)
      const mid = mapOf(house, f.id) ? mapId(house, f.name) : f.id;
      house.maps = [...(house.maps ?? []), mapFrom({ id: mid, name: f.name, bounds: [0, 0, 1, 1], ha_floor: f.id }, main)];
      byFloor.set(f.id, mid);
      added.push(mid);
    }
  }
  const rest = areas.filter((a) => !byFloor.has(a.floor));
  const targets: string[] = [];
  let restTaken = false;
  for (const m of [...((house.maps ?? []) as Json[])]) {
    if (only !== null && !only.includes(m.id)) continue;
    let mine: AreaInfo[];
    if (floorIds.has(m.ha_floor)) {
      if (byFloor.get(m.ha_floor) !== m.id) continue; // (a second map on the same floor: drawn by hand, left alone)
      mine = areas.filter((a) => a.floor === m.ha_floor);
    } else if (m.ha_floor === null && (m.id === HOME_MAP_ID || m.id === OTHER_MAP_ID)) {
      mine = restTaken ? [] : rest;
      restTaken = true;
    } else continue;
    const fresh = squareMap(m.id, m.name, mine, m.ha_floor, (key) => home.word(key));
    if (!mine.length) fresh.bounds = [0, 0, 400, 240];
    house.maps = (house.maps as Json[]).map((x) => (x.id === m.id ? fresh : x));
    targets.push(m.id);
  }
  if (!targets.length) return [[], [], []];
  // (links on other maps to these stay: the maps keep their ids)
  house.markers = ((house.markers ?? []) as Json[]).filter((mk) => !targets.includes(mk.map));
  // (photo links on them stay, on the new drawing's first layer if theirs went)
  const pins = targets.map((t) => fixPinLayers(house, t));
  return [["maps", "markers", ...(pins.some(Boolean) ? ["photos"] : [])], targets.filter((t) => !added.includes(t)), added];
}
