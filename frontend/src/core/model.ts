// The house's model checks for the apps' own houses (Google Home; Apple Home
// once it comes): a map or a photo as the integration reads it (model.py
// Map.from_dict, Photo.from_dict: tidied numbers, defaults, refusals) and the
// whole house's cross-checks (RoomTilesData.validate) - run after every
// edit, as Home Assistant does.
//
// MIRRORED: custom_components/room_tiles/model.py (Map, Zone, Shape, Link,
// Layer, Marker, PhotoPin, PhotoTile, Photo from_dict / as_dict;
// RoomTilesData.validate) - a change on one side must be made on the other
// too (tests/vectors/house_maps.json and house_photos.json check both).
// Also the appliance profiles (ApplianceUnit, Appliance from_dict / as_dict;
// tests/vectors/house.json checks them).
// Python's own coercions are copied where they matter: float() of a number,
// a numeric text or a bool; bool() of anything (truthiness).

/* eslint-disable @typescript-eslint/no-explicit-any */

import { MAX_SHORT_NAME } from "./short-name";

/** An edit the house's rules refuse (model.py / ops.py ModelError): nothing changes. */
export class HouseError extends Error {}

const err = (m: string): never => {
  throw new HouseError(m);
};

export const MAX_MAPS = 8; // (const.py)
export const MAX_LAYERS = 6; // (const.py)
export const SHAPE_STYLES = ["floor", "water", "grass", "deck", "paving"]; // (const.py)
export const LAYER_HOUSE = "house"; // (model.py)
export const LAYOUT_SLOTS: Record<string, number> = { "5x2": 10, "6x3": 18 }; // (const.py LAYOUTS)
export const MAX_PHOTOS = 200; // (const.py)

/** Python's truthiness (bool(v)). */
export function pyBool(v: unknown): boolean {
  if (Array.isArray(v)) return v.length > 0;
  if (v && typeof v === "object") return Object.keys(v).length > 0;
  return Boolean(v);
}

const FLOAT_TEXT = /^\s*[+-]?(?:\d(?:_?\d)*(?:\.(?:\d(?:_?\d)*)?)?|\.\d(?:_?\d)*)(?:[eE][+-]?\d(?:_?\d)*)?\s*$/;

/** Python's float(v), or null where it raises (None, a list, bad text). */
export function pyFloat(v: unknown): number | null {
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "number") return v;
  if (typeof v === "string") {
    if (FLOAT_TEXT.test(v)) return Number(v.replace(/_/g, ""));
    if (/^\s*[+-]?(inf|infinity|nan)\s*$/i.test(v)) return NaN; // (refused as not finite)
  }
  return null;
}

/** Python's round(x): halves to even */
export function pyRound(x: number): number {
  const r = Math.round(x);
  return r - x === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

/** model.py _num: a number that is one (never NaN / infinity). */
export function num(v: unknown): number {
  const f = pyFloat(v);
  if (f === null) return err(`'${String(v)}' is not a number`);
  if (!Number.isFinite(f)) return err(`'${String(v)}' is not a finite number`);
  return f;
}

/** model.py _req(d, key, str) */
function req(d: Record<string, any>, key: string): string {
  if (!Object.hasOwn(d, key)) return err(`missing '${key}'`);
  const v = d[key];
  return typeof v === "string" ? v : err(`'${key}' has the wrong type`);
}

/** model.py _num(_req(d, key, (int, float))): a number (a bool is one in Python) */
function reqNum(d: Record<string, any>, key: string): number {
  if (!Object.hasOwn(d, key)) return err(`missing '${key}'`);
  const v = d[key];
  return typeof v === "number" || typeof v === "boolean" ? num(v) : err(`'${key}' has the wrong type`);
}

const get = (d: Record<string, any>, key: string, dflt?: unknown) => (Object.hasOwn(d, key) ? d[key] : dflt);

function pt(v: unknown): [number, number] {
  if (!(Array.isArray(v) && v.length === 2)) return err("a point must be [x, y]");
  return [num(v[0]), num(v[1])];
}

function pts(v: unknown, minimum: number): [number, number][] {
  if (!Array.isArray(v) || v.length < minimum) return err(`need at least ${minimum} points`);
  return v.map(pt);
}

function segs(v: unknown): number[][] {
  if (v == null) return [];
  if (!Array.isArray(v)) return err("segments must be a list");
  return v.map((s) => (Array.isArray(s) && s.length === 4 ? s.map(num) : err("a segment must be [x1, y1, x2, y2]")));
}

function objs(v: unknown, what: string): Record<string, any>[] {
  if (!pyBool(v)) return [];
  if (!Array.isArray(v)) return err(`${what} must be a list`);
  return v.map((x) => (x && typeof x === "object" && !Array.isArray(x) ? x : err(`a ${what} entry must be a dictionary`)));
}

function vacuum(v: unknown): string | null {
  if (v == null || v === "") return null;
  if (!(typeof v === "string" && v.startsWith("vacuum."))) return err(`'${String(v)}' is not a vacuum entity`);
  return v;
}

export function zoneFrom(d: Record<string, any>): Record<string, any> {
  return {
    id: req(d, "id"),
    name: req(d, "name"),
    points: pts(get(d, "points"), 3),
    area: get(d, "area", null),
    label: get(d, "label") != null ? pt(d.label) : null,
    outdoor: pyBool(get(d, "outdoor", false)),
    vacuum: vacuum(get(d, "vacuum")),
    label_vertical: pyBool(get(d, "label_vertical", false)),
  };
}

function shapeFrom(d: Record<string, any>): Record<string, any> {
  const style = req(d, "style");
  if (!SHAPE_STYLES.includes(style)) err(`unknown shape style '${style}'`);
  return { style, points: pts(get(d, "points"), 3) };
}

/** Python's str() of text, None, a bool or a number (a whole float: a
 *  JSON file can't tell 2.0 from 2 - the cases never send one). */
export function pyStr(v: unknown): string {
  if (typeof v === "string") return v;
  if (v === null) return "None";
  if (typeof v === "boolean") return v ? "True" : "False";
  if (typeof v === "number") return String(v);
  return err("a label must be text");
}

export function linkFrom(d: Record<string, any>): Record<string, any> {
  return { to: req(d, "to"), at: pt(get(d, "at")), label: pyStr(get(d, "label", "")) };
}

export function layerFrom(d: Record<string, any>): Record<string, any> {
  const z = num(get(d, "min_zoom", 1.0));
  if (z < 0) err("a layer's min_zoom can't be negative");
  const top = get(d, "max_zoom");
  const end = top == null ? null : num(top);
  if (end !== null && end <= z) err("a layer's max_zoom must be above its min_zoom");
  return { id: req(d, "id"), name: req(d, "name"), min_zoom: z, max_zoom: end };
}

/** A new map's one layer (model.py default_layers; `main`: its name in the house's language). */
export function defaultLayers(main: string): Record<string, any>[] {
  return [{ id: LAYER_HOUSE, name: main, min_zoom: 1, max_zoom: null }];
}

/** model.py Map.from_dict + as_dict: a map as kept, or HouseError. */
export function mapFrom(d: Record<string, any>, main: string): Record<string, any> {
  const b = get(d, "bounds");
  if (!(Array.isArray(b) && b.length === 4)) err("map bounds must be [x0, y0, x1, y1]");
  const [x0, y0, x1, y1] = (b as unknown[]).map(num);
  if (x1 <= x0 || y1 <= y0) err("map bounds are empty");
  const id = req(d, "id");
  const name = req(d, "name");
  const layers = pyBool(get(d, "layers"))
    ? objs(d.layers, "layer")
        .map(layerFrom)
        .map((l, i) => [l, i] as const)
        .sort((a, b2) => a[0].min_zoom - b2[0].min_zoom || a[1] - b2[1]) // (Python's sort: stable)
        .map(([l]) => l)
    : defaultLayers(main);
  return {
    id,
    name,
    bounds: [x0, y0, x1, y1],
    ha_floor: get(d, "ha_floor", null),
    generated: pyBool(get(d, "generated", false)),
    wall_width: num(get(d, "wall_width", 6.0)),
    walls: segs(get(d, "walls")),
    windows: segs(get(d, "windows")),
    openings: segs(get(d, "openings")),
    shapes: objs(get(d, "shapes"), "shape").map(shapeFrom),
    zones: objs(get(d, "zones"), "zone").map(zoneFrom),
    links: objs(get(d, "links"), "link").map(linkFrom),
    layers,
  };
}

// ---- photos (model.py Marker, PhotoPin, PhotoTile, Photo) ----------------------

/** Python's str(d.get(key) or dflt) */
const strOr = (d: Record<string, any>, key: string, dflt: string) => (pyBool(get(d, key)) ? pyStr(d[key]) : dflt);

/** model.py Marker.from_dict + as_dict */
export function markerFrom(d: Record<string, any>): Record<string, any> {
  return {
    id: req(d, "id"),
    map: req(d, "map"),
    entity: req(d, "entity"),
    x: reqNum(d, "x"),
    y: reqNum(d, "y"),
    layer: strOr(d, "layer", LAYER_HOUSE),
    show_name: pyBool(get(d, "show_name", false)),
  };
}

/** `for x in d.get(key) or []` over dictionaries (anything else - a text, a
 *  dictionary's keys: Python fails on it) */
function items(d: Record<string, any>, key: string): Record<string, any>[] {
  const v = get(d, key);
  if (!pyBool(v)) return [];
  const list = Array.isArray(v) ? v : err(`${key} must be a list`);
  return list.map((x: unknown) => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, any>) : err(`a ${key} entry must be a dictionary`)));
}

export const PHOTO_FILE = /^[a-z0-9_]+-[0-9a-f]{8}\.jpg$/; // (photos.py names them)
const isInt = (v: unknown) => Number.isInteger(v) || typeof v === "boolean"; // (Python: a bool is an int)

/** model.py Photo.from_dict + as_dict: a photo as kept, or HouseError. */
export function photoFrom(d: Record<string, any>): Record<string, any> {
  const pid = req(d, "id");
  const file = req(d, "file");
  if (!PHOTO_FILE.test(file)) err(`photo '${pid}' has a bad file name`);
  const size = get(d, "size");
  if (!(Array.isArray(size) && size.length === 2 && size.every((v) => isInt(v) && v > 0))) err(`photo '${pid}' needs a size [width, height]`);
  const crop = pyBool(get(d, "crop")) ? d.crop : [0, 0, 0, 0];
  if (
    !(
      Array.isArray(crop) &&
      crop.length === 4 &&
      crop.every((v) => Number.isInteger(v) && v >= 0) &&
      crop[0] + crop[2] <= size[0] &&
      crop[1] + crop[3] <= size[1] &&
      crop[2] > 0 === crop[3] > 0
    )
  )
    err(`photo '${pid}' has a crop outside its picture`);
  const name = req(d, "name").split(/\s+/).filter(Boolean).join(" ");
  if (!name) err("a photo needs a name");
  const markers = items(d, "markers").map((m) => markerFrom({ ...m, map: pid, layer: LAYER_HOUSE }));
  const links = items(d, "links").map(linkFrom);
  const pins = items(d, "pins").map((p) => ({ map: req(p, "map"), x: reqNum(p, "x"), y: reqNum(p, "y"), layer: strOr(p, "layer", LAYER_HOUSE), label: strOr(p, "label", "") }));
  const tiles = items(d, "tiles").map((t) => {
    const layout = req(t, "layout");
    if (!Object.hasOwn(LAYOUT_SLOTS, layout)) err(`unknown layout '${layout}'`);
    if (!Object.hasOwn(t, "slot") || !isInt(t.slot)) err("a tile slot must be a number");
    if (t.slot < 0) err("a tile slot can't be negative");
    return { area: req(t, "area"), layout, slot: t.slot };
  });
  // (crop: the frame - none set: the whole picture)
  const frame = crop[2] && crop[3] ? [...crop] : [0, 0, size[0], size[1]];
  return { id: pid, name, file, size: [size[0], size[1]], area: req(d, "area"), crop: frame, markers, links, pins, tiles };
}

// ---- appliance profiles (model.py ApplianceUnit, Appliance) --------------------

export const APPLIANCE_TYPES = ["washer", "dryer", "dishwasher"]; // (appliance.py)
export const FINISHED_PHASES = ["done", "waiting", "idle"]; // (model.py)

const isDict = (v: unknown): v is Record<string, any> => typeof v === "object" && v !== null && !Array.isArray(v);

/** model.py _short: a short name (none / "": refused), tidied, at most MAX_SHORT_NAME characters */
function shortOf(v: unknown, what: string): string {
  if (v == null || v === "") return err(`${what} needs a short name`);
  if (typeof v !== "string") return err(`${what}: short name must be text`);
  const s = v.split(/\s+/).filter(Boolean).join(" ");
  if ([...s].length > MAX_SHORT_NAME) err(`${what}: short name '${s}' is longer than ${MAX_SHORT_NAME} characters`);
  return s;
}

/** model.py _entity: none / "" -> null (refused when `required`); else text with a dot */
function entityOf(v: unknown, what: string, required = false): string | null {
  if (v == null || v === "") return required ? err(`${what} is required`) : null;
  if (typeof v !== "string" || !v.includes(".")) return err(`${what} must be an entity id`);
  return v;
}

/** model.py ApplianceUnit.from_dict + as_dict: one unit of an appliance tile, or HouseError. */
export function unitFrom(d: unknown): Record<string, any> {
  if (!isDict(d)) return err("an appliance unit must be a dictionary");
  const appliance = req(d, "appliance");
  if (!APPLIANCE_TYPES.includes(appliance)) err(`unknown appliance type '${appliance}'`);
  // (Python's str(d.get("finished") or "done"): any other value is no phase)
  const f = get(d, "finished");
  const finished = pyBool(f) ? (typeof f === "string" ? f : "") : "done";
  if (!FINISHED_PHASES.includes(finished)) err(`'finished' must be one of ${FINISHED_PHASES.join(", ")}`);
  const clear = pyBool(get(d, "clear")) ? d.clear : [];
  if (!Array.isArray(clear) || !clear.every((c) => typeof c === "string")) err("'clear' must be a list");
  const overrides = pyBool(get(d, "overrides")) ? d.overrides : {};
  if (!isDict(overrides)) err("'overrides' must be a mapping");
  return {
    id: req(d, "id"),
    label: shortOf(get(d, "label"), `appliance unit ${String(get(d, "id", null))}`),
    appliance,
    preset: req(d, "preset"),
    status: entityOf(get(d, "status"), "unit status", true),
    time: entityOf(get(d, "time"), "unit time"),
    door: entityOf(get(d, "door"), "unit door"),
    door_clears: pyBool(get(d, "door_clears", true)),
    finished,
    clear: [...clear],
    drawer: pyBool(get(d, "drawer", false)),
    // (a list or a dictionary as an answer: refused - Python would keep its repr)
    overrides: Object.fromEntries(Object.entries(overrides).map(([k, v]) => [k.toLowerCase(), isDict(v) || Array.isArray(v) ? err("an answer must be text") : pyStr(v)])),
    power_on_w: num(get(d, "power_on_w", 5.0)),
    power_off_min: num(get(d, "power_off_min", 3.0)),
  };
}

/** model.py Appliance.from_dict + as_dict: an appliance tile's profile (one
 *  or two units), or HouseError. */
export function applianceFrom(d: Record<string, any>): Record<string, any> {
  const raw = get(d, "units");
  // (`for u in d.get("units") or []`: anything but a list fails in Python)
  const units = (pyBool(raw) ? (Array.isArray(raw) ? raw : err("units must be a list")) : []).map(unitFrom);
  if (units.length < 1 || units.length > 2) err(`appliance '${String(get(d, "id", null))}' needs one or two units`);
  return { id: req(d, "id"), name: req(d, "name"), units };
}

// ---- robot vacuum profiles (model.py RobotProfile) ------------------------------

export const ROBOT_ANSWERS = ["attention", "error", "none"]; // (model.py)

/** model.py RobotProfile.from_dict + as_dict: a robot vacuum's profile, or HouseError. */
export function robotFrom(d: Record<string, any>): Record<string, any> {
  const vacuum = entityOf(get(d, "vacuum"), "robot vacuum", true)!;
  if (!vacuum.startsWith("vacuum.")) err("a robot vacuum profile needs a vacuum entity");
  const raw = pyBool(get(d, "overrides")) ? d.overrides : {};
  if (!isDict(raw) || Object.values(raw).some((v) => !ROBOT_ANSWERS.includes(v as string))) err(`a robot vacuum's answers are ${[...ROBOT_ANSWERS].sort().join(", ")}`);
  const rooms = pyBool(get(d, "rooms")) ? d.rooms : {};
  if (!isDict(rooms) || Object.entries(rooms).some(([k, v]) => !k || typeof v !== "string" || !v)) err("a robot vacuum's rooms are its room ids, each to a room, zone or none");
  const out: Record<string, any> = {
    id: req(d, "id"),
    name: req(d, "name"),
    vacuum,
    error: entityOf(get(d, "error"), "robot error sensor"),
    preset: pyBool(get(d, "preset")) ? pyStr(d.preset) : "vacuum",
  };
  const overrides = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k.trim().toLowerCase(), v as string]));
  if (Object.keys(overrides).length) out.overrides = overrides;
  if (Object.keys(rooms).length) out.rooms = { ...rooms };
  return out;
}

// ---- the whole house (model.py RoomTilesData.validate) -------------------------

function unique(ids: unknown[], what: string): void {
  const seen = new Set<unknown>();
  for (const i of ids) {
    if (seen.has(i)) err(`duplicate ${what} id '${String(i)}'`);
    seen.add(i);
  }
}

/** A photo as a view markers sit on: one layer (model.py Photo.layers). */
export const PHOTO_LAYERS = [{ id: LAYER_HOUSE, name: "", min_zoom: 1, max_zoom: null }];

/** Cross-checks: unique ids, references that point somewhere (HouseError). */
export function validateHouse(h: { areas: any[]; maps?: any[]; markers?: any[]; photos?: any[]; appliances?: any[]; pools?: any[]; robots?: any[] }): void {
  const maps = h.maps ?? [], markers = h.markers ?? [], photos = h.photos ?? [];
  unique(h.areas.map((a) => a.id), "area");
  unique([...maps.map((m) => m.id), ...photos.map((p) => p.id)], "map or photo");
  unique([...markers.map((m) => m.id), ...photos.flatMap((p) => (p.markers ?? []).map((m: any) => m.id))], "marker");
  unique((h.appliances ?? []).map((a) => a.id), "appliance");
  unique((h.pools ?? []).map((p) => p.id), "pool");
  unique((h.robots ?? []).map((r) => r.id), "robot vacuum");
  for (const ap of h.appliances ?? []) {
    const units: any[] = ap.units ?? [];
    unique(units.map((u) => u.id), `unit in appliance '${ap.id}'`);
    const ids = new Set(units.map((u) => u.id));
    for (const u of units) {
      for (const c of u.clear ?? []) {
        if (typeof c === "string" && c.startsWith("unit:") && (!ids.has(c.slice(5)) || c.slice(5) === u.id)) err(`unit '${u.id}' is cleared by unknown unit '${c.slice(5)}'`);
      }
    }
  }
  const areaIds = new Set(h.areas.map((a) => a.id));
  const mapIds = new Set(maps.map((m) => m.id));
  for (const m of maps) {
    unique(m.zones.map((z: any) => z.id), `zone in map '${m.id}'`);
    // (a vacuum zone can be one of its vacuum's own rooms that has no room: "<vacuum entity>#<its id>")
    for (const z of m.zones) if (z.area != null && !areaIds.has(z.area) && !(z.vacuum != null && String(z.area).startsWith(`${z.vacuum}#`))) err(`zone '${z.id}' links to unknown area '${z.area}'`);
    for (const lk of m.links) if (!mapIds.has(lk.to)) err(`link in map '${m.id}' goes to unknown map '${lk.to}'`);
  }
  const byId = new Map(maps.map((m) => [m.id, m]));
  for (const m of maps) {
    unique(m.layers.map((l: any) => l.id), `layer in map '${m.id}'`);
    if (!m.layers.length) err(`map '${m.id}' needs at least one layer`);
  }
  for (const mk of markers) {
    if (!mapIds.has(mk.map)) err(`marker '${mk.id}' is on unknown map '${mk.map}'`);
    if (!byId.get(mk.map).layers.some((l: any) => l.id === mk.layer)) err(`marker '${mk.id}' is on unknown layer '${mk.layer}'`);
  }
  const views = new Set([...mapIds, ...photos.map((p) => p.id)]);
  for (const p of photos) {
    if (!areaIds.has(p.area)) err(`photo '${p.id}' is in unknown area '${p.area}'`);
    for (const lk of p.links ?? []) if (!mapIds.has(lk.to)) err(`link in photo '${p.id}' goes to unknown map '${lk.to}'`);
    unique((p.pins ?? []).map((pin: any) => pin.map), `link to photo '${p.id}' on a map or photo`);
    for (const pin of p.pins ?? []) {
      if (!views.has(pin.map) || pin.map === p.id) err(`link to photo '${p.id}' is on unknown map or photo '${pin.map}'`);
      const on = byId.get(pin.map);
      const layers = on ? on.layers.map((l: any) => l.id) : [LAYER_HOUSE];
      if (!layers.includes(pin.layer)) err(`link to photo '${p.id}' is on unknown layer '${pin.layer}'`);
    }
    for (const t of p.tiles ?? []) {
      if (!areaIds.has(t.area)) err(`photo '${p.id}' has a tile in unknown area '${t.area}'`);
      if (t.slot >= LAYOUT_SLOTS[t.layout]) err(`photo '${p.id}' has a tile past the end of the ${t.layout} board`);
    }
  }
  const places = photos.flatMap((p) => (p.tiles ?? []).map((t: any) => `${t.area}\u0000${t.layout}\u0000${t.slot}`));
  if (places.length !== new Set(places).size) err("two photo tiles in one slot");
}

/** A Google home's vacuum areas are every vacuum's: drawn in any vacuum's
 *  view, shown in all of them; each vacuum's rooms are matched to them in its
 *  settings (Home Assistant's vacuum zones are one vacuum's - its entity id). */
export const ANY_VACUUM = "vacuum.*";

/** Is a zone with this `vacuum` in `vacuum`'s view (its own, or every vacuum's)? */
export function vacuumOn(zoneVacuum: string | null | undefined, vacuum: string | null | undefined): boolean {
  return !!zoneVacuum && (zoneVacuum === vacuum || zoneVacuum === ANY_VACUUM);
}

/** Is `area` a vacuum area of a Google home (one that stands for itself)? */
export function isVacuumArea(area: string | null | undefined): boolean {
  return !!area && area.startsWith(`${ANY_VACUUM}#`);
}

/** A new vacuum area's own id (the map editor, when one is drawn). */
export function newVacuumArea(): string {
  return `${ANY_VACUUM}#${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}
