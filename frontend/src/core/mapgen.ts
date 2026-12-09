// Generated maps for the apps' own houses (Google Home; Apple Home once it
// comes): one per floor, a square room per area, packed edge to edge like a
// floor plan - shared walls, an outer wall, doorways between neighbors and a
// front door; outdoor areas beside the house, filled by kind. Also: a new
// area's square on a generated map, and a room's lights marker in its square.
//
// MIRRORED: custom_components/room_tiles/mapgen.py (all of it), sync.py
// sync_maps, defaults.py place_area_marker - a change on one side must be made
// on the other too (tests/vectors/house_maps.json, written from the Python,
// checks both). Maps here are as stored (model.py Map.as_dict).

/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Area } from "../types";
import { MAX_MAPS, mapFrom, pyRound } from "./model";
import { byCodePoint } from "./boards";

type Json = Record<string, any>;
type Pt = [number, number];
type Seg = [number, number, number, number];

/** what the generator needs to know about an area (mapgen.py AreaInfo) */
export interface AreaInfo {
  id: string;
  name: string;
  floor: string | null;
}
/** a floor; `level` orders floors (lower first), null last (mapgen.py FloorInfo) */
export interface FloorInfo {
  id: string;
  name: string;
  level: number | null;
}

// Map units of a generated map. A square room is CELL x CELL; rooms touch
// (GAP 0: shared walls). Maps generated before walls had a 12 unit gap.
const CELL = 100;
const GAP = 0;
const OLD_GAP = 12;
const MARGIN = 24;
const DOOR = 30;
const OUT_GAP = 40;
const BAY_IN = 25;
const BAY_SLANT = 10;
const BAY_DEPTH = 18;
const CUT = 35;
const BAY_WORDS = ["living", "lounge", "family", "sitting", "den", "salon", "wohnzimmer", "soggiorno", "sala", "woonkamer"];

const OUTDOOR_WORDS: [string, string[]][] = [
  ["water", ["pool", "spa", "hot tub", "piscina", "piscine", "zwembad", "schwimmbad"]],
  ["paving", ["driveway", "parking", "carport", "entrada", "allée", "einfahrt", "vialetto", "oprit"]],
  [
    "deck",
    [
      "patio", "deck", "decking", "porch", "veranda", "terrace", "balcony", "lanai",
      "terraza", "porche", "balcón", "terrasse", "balcon", "balkon", "terrazza", "balcone",
      "varanda", "terraço", "sacada", "terras", "veranda",
    ],
  ],
  [
    "grass",
    [
      "yard", "backyard", "front yard", "garden", "lawn", "courtyard", "outside", "outdoor",
      "jardín", "jardin", "garten", "hof", "giardino", "cortile", "jardim", "quintal", "tuin", "gazon",
    ],
  ],
];
const escape = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// (Python's \w: letters, digits, "_" - any script)
const OUTDOOR_RES = OUTDOOR_WORDS.map(([kind, words]) => [kind, words.map((w) => new RegExp(`(?<![\\p{L}\\p{N}_])${escape(w)}(?![\\p{L}\\p{N}_])`, "u"))] as const);

/** "water" / "paving" / "deck" / "grass" for an outdoor area's name, else
 *  null (a room). The first match in that order wins ("Pool Deck": water). */
export function outdoorKind(name: string): string | null {
  const low = ` ${name.toLowerCase()} `;
  for (const [kind, res] of OUTDOOR_RES) if (res.some((re) => re.test(low))) return kind;
  return null;
}

/** Python's round(x, 1) (halves to even on the exact value) */
function pyRound1(x: number): number {
  const t = x * 10;
  const r = Math.round(t);
  return (r - t === 0.5 && r % 2 !== 0 ? r - 1 : r) / 10;
}

const minX = (pts: Pt[]) => Math.min(...pts.map((p) => p[0]));
const minY = (pts: Pt[]) => Math.min(...pts.map((p) => p[1]));
const maxX = (pts: Pt[]) => Math.max(...pts.map((p) => p[0]));
const maxY = (pts: Pt[]) => Math.max(...pts.map((p) => p[1]));

function outdoorShapes(kind: string, x0: number, y0: number, x1: number, y1: number): Json[] {
  [x0, y0, x1, y1] = [x0 + 3, y0 + 3, x1 - 3, y1 - 3];
  const box: Pt[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  if (kind === "water") {
    // paving round an octagonal pool
    const i = CELL * 0.18, c = CELL * 0.12;
    const [a0, b0, a1, b1] = [x0 + i, y0 + i, x1 - i, y1 - i];
    const pool: Pt[] = [[a0 + c, b0], [a1 - c, b0], [a1, b0 + c], [a1, b1 - c], [a1 - c, b1], [a0 + c, b1], [a0, b1 - c], [a0, b0 + c]];
    return [{ style: "paving", points: box }, { style: "water", points: pool }];
  }
  return [{ style: kind, points: box }];
}

/** the room that gets the bay window: in the top row, a living room if there is one, else the middle one */
function bayRoom(m: Json): Json | null {
  const top = (m.zones as Json[])
    .filter((z) => !z.outdoor && minY(z.points) < MARGIN + 1)
    .map((z, i) => [z, i] as const)
    .sort((a, b) => minX(a[0].points) - minX(b[0].points) || a[1] - b[1])
    .map(([z]) => z);
  if (!top.length) return null;
  return top.find((z) => BAY_WORDS.some((w) => z.name.toLowerCase().includes(w))) ?? top[Math.floor((top.length - 1) / 2)];
}

function addBay(z: Json): void {
  const x0 = minX(z.points), y0 = minY(z.points);
  const x1 = x0 + CELL, y1 = y0 + CELL;
  const a = x0 + BAY_IN, b = x1 - BAY_IN, top = y0 - BAY_DEPTH;
  z.points = [[x0, y0], [a, y0], [a + BAY_SLANT, top], [b - BAY_SLANT, top], [b, y0], [x1, y0], [x1, y1], [x0, y1]];
}

/** the first lawn gets a cut corner (its grass too) */
function cutLawn(m: Json): void {
  for (const z of m.zones as Json[]) {
    if (z.outdoor && outdoorKind(z.name) === "grass") {
      const x0 = minX(z.points), y0 = minY(z.points);
      const x1 = x0 + CELL, y1 = y0 + CELL;
      z.points = [[x0, y0], [x1 - CUT, y0], [x1, y0 + CUT], [x1, y1], [x0, y1]];
      for (const s of m.shapes as Json[]) {
        if (s.style === "grass" && minX(s.points) > x0 && minY(s.points) > y0 && maxX(s.points) < x1 && maxY(s.points) < y1) {
          s.points = [[x0 + 3, y0 + 3], [x1 - CUT - 1, y0 + 3], [x1 - 3, y0 + CUT + 1], [x1 - 3, y1 - 3], [x0 + 3, y1 - 3]];
          break;
        }
      }
      return;
    }
  }
}

// Panels and most tablets are landscape (1024x600); pack the grid toward it.
const TARGET_ASPECT = 1024 / 600;
export const OTHER_MAP_ID = "other";
export const HOME_MAP_ID = "home";

/** columns and rows for `count` equal squares, closest to `aspect` */
export function gridShape(count: number, aspect = TARGET_ASPECT): [number, number] {
  if (count <= 0) return [1, 1];
  let best: [number, number, number] | null = null;
  for (let cols = 1; cols <= count; cols++) {
    const rows = Math.ceil(count / cols);
    const w = cols * CELL + (cols - 1) * GAP;
    const h = rows * CELL + (rows - 1) * GAP;
    // prefer the aspect match, then fewer empty cells
    const score = Math.abs(Math.log(w / h / aspect)) + 0.01 * (cols * rows - count);
    if (best === null || score < best[0]) best = [score, cols, rows];
  }
  return [best![1], best![2]];
}

/** a new map as model.py Map(...) makes it (`main`: its layer's name) */
function newMap(id: string, name: string, bounds: number[], haFloor: string | null, main: string): Json {
  return mapFrom({ id, name, bounds, ha_floor: haFloor, generated: true }, main);
}

/** A starter map: the rooms edge to edge behind an outer wall (row by row in
 *  the given order, doorways between them), and the outdoor areas beside the
 *  house - open, filled with grass, decking, paving or water. */
export function squareMap(mapId: string, name: string, areas: AreaInfo[], haFloor: string | null, word: (key: string) => string): Json {
  const indoor = areas.filter((a) => outdoorKind(a.name) === null);
  const outdoor = areas.filter((a) => outdoorKind(a.name) !== null);
  const [cols, rows] = indoor.length ? gridShape(indoor.length) : [0, 0];
  const m = newMap(mapId, name, [0, 0, 1, 1], haFloor, word("names.layer_main"));
  m.layers = generatedLayers(word);
  indoor.forEach((a, i) => addRoom(m, a, MARGIN + (i % cols) * CELL, MARGIN + Math.floor(i / cols) * CELL));
  const height = Math.max(rows, 2);
  const ox = MARGIN + cols * CELL + (cols ? OUT_GAP : 0);
  outdoor.forEach((a, i) => addRoom(m, a, ox + Math.floor(i / height) * CELL, MARGIN + (i % height) * CELL));
  const bay = bayRoom(m);
  if (bay) addBay(bay);
  cutLawn(m);
  fitBounds(m);
  buildWalls(m);
  return m;
}

// A starter map's two marker layers: the main one (a lights marker per room)
// up to ROOMS_ZOOM, then "Rooms" - each room's first board tiles in a ring
// (roomSpots; placeRoomMarkers).
export const ROOMS_ZOOM = 2;
/** the most markers a room gets on "Rooms": a 5x2 board's tiles */
export const ROOM_MARKERS = 10;
// markers sized for a panel's map view at ROOMS_ZOOM (map.ts MARKER_PX; the
// 1024x600 screen less its top bar) - smaller where a room is too small
const MARKER_PX = 40;
const VIEW_W = 1024, VIEW_H = 552;
/** Neighbours keep half a marker's diameter between them: centres this
 *  many diameters apart (the editor's Add too - arrange.ts). */
const RING_GAP = 1.5;
// a starter room's name: near its top (map units below its top wall), so the
// Rooms ring fits under it (plan-draw.ts LABEL_PX: the name's on-screen size)
const LABEL_DOWN = 15;
const LABEL_PX = 15;
/** the ring keeps this far (map units) from the walls and under the name */
const ROOM_PAD = 4;

/** A starter map's layers: main from 1x up to ROOMS_ZOOM, Rooms from it on. */
export function generatedLayers(word: (key: string) => string): Json[] {
  return [
    { id: "house", name: word("names.layer_main"), min_zoom: 1, max_zoom: ROOMS_ZOOM },
    { id: "rooms", name: word("names.layer_rooms"), min_zoom: ROOMS_ZOOM, max_zoom: null },
  ];
}

/** How many markers ring k (1, 2, ...) holds: chord 2r sin(pi/m) >= gap. */
export const ringFits = (k: number): number => Math.max(1, Math.floor(Math.PI / Math.asin(Math.min(1, 1 / (2 * k))) + 1e-9));

/** Where `n` markers go: the first on (cx, cy), the rest in rings around it.
 *  `d` = a marker's diameter; neighbours keep at least half a diameter
 *  between them (centres 1.5d apart): ring k sits k * 1.5d out and holds as
 *  many as fit (6, 12, 18, 25, ...), evenly spaced from the top; the last
 *  ring spaces what's left evenly. */
export function ringLayout(n: number, cx: number, cy: number, d: number): [number, number][] {
  const out: [number, number][] = [];
  if (n <= 0) return out;
  out.push([cx, cy]);
  for (let k = 1; out.length < n; k++) {
    const r = k * RING_GAP * d;
    const m = Math.min(ringFits(k), n - out.length);
    for (let i = 0; i < m; i++) {
      const a = -Math.PI / 2 + (2 * Math.PI * i) / m;
      out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
  }
  return out;
}

/** Where `n` markers go in a room's square on the Rooms layer: a ring under
 *  the room's name, centered in the room's space below it, markers the size
 *  they show at ROOMS_ZOOM - smaller when the ring wouldn't fit. */
export function roomSpots(m: Json, zone: Json, n: number): [number, number][] {
  const width = m.bounds[2] - m.bounds[0], height = m.bounds[3] - m.bounds[1];
  const scale = Math.min(VIEW_W / width, VIEW_H / height) * ROOMS_ZOOM;
  let d = MARKER_PX / scale;
  const xs = zone.points.map((p: Pt) => p[0]), ys = zone.points.map((p: Pt) => p[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), x1 = Math.max(...xs), y1 = Math.max(...ys);
  const [lx, ly] = zone.label ?? [(x0 + x1) / 2, (y0 + y1) / 2];
  const top = Math.max(y0, ly + LABEL_PX / 2 / scale) + ROOM_PAD;
  const bottom = y1 - ROOM_PAD;
  const cx = Math.min(Math.max(lx, x0 + ROOM_PAD), x1 - ROOM_PAD);
  const half = Math.min(cx - x0 - ROOM_PAD, x1 - ROOM_PAD - cx, (bottom - top) / 2);
  let rings = 0, held = 1;
  while (held < n) held += ringFits(++rings);
  d = Math.max(0, Math.min(d, half / (RING_GAP * rings + 0.5)));
  const cy = (top + bottom) / 2;
  return ringLayout(n, cx, cy, d).map(([x, y]) => [pyRound1(x), pyRound1(y)]);
}

function addRoom(m: Json, a: AreaInfo, x0: number, y0: number): void {
  const x1 = x0 + CELL, y1 = y0 + CELL;
  let zoneId = a.id;
  while ((m.zones as Json[]).some((z) => z.id === zoneId)) zoneId += "_";
  const kind = outdoorKind(a.name);
  m.zones.push({
    id: zoneId,
    name: a.name,
    points: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]],
    area: a.id,
    label: [(x0 + x1) / 2, y0 + LABEL_DOWN],
    outdoor: kind !== null,
    vacuum: null,
    label_vertical: false,
  });
  if (kind !== null) m.shapes.push(...outdoorShapes(kind, x0, y0, x1, y1));
}

function fitBounds(m: Json): void {
  const pts: Pt[] = (m.zones as Json[]).flatMap((z) => z.points);
  const xs = pts.length ? pts.map((p) => p[0]) : [0];
  const ys = pts.length ? pts.map((p) => p[1]) : [0];
  m.bounds = [0, 0, Math.max(m.bounds[2], Math.max(...xs) + MARGIN), Math.max(m.bounds[3], Math.max(...ys) + MARGIN)];
}

const cellKey = (c: number, r: number) => `${c},${r}`;

/** grid cells of the rooms (or, `outdoor`, of the outdoor areas) */
function cells(m: Json, pitch: number, outdoor = false): Map<string, [number, number]> {
  const out = new Map<string, [number, number]>();
  for (const z of m.zones as Json[]) {
    if (z.vacuum || z.outdoor !== outdoor) continue;
    const c = pyRound((minX(z.points) - MARGIN) / pitch), r = pyRound((minY(z.points) - MARGIN) / pitch);
    out.set(cellKey(c, r), [c, r]);
  }
  return out;
}

/** a wall with a doorway in its middle: the two wall pieces, and the doorway */
function withDoor(x0: number, y0: number, x1: number, y1: number): [Seg[], Seg[]] {
  const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
  const length = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  const hx = ((x1 - x0) / length) * DOOR / 2, hy = ((y1 - y0) / length) * DOOR / 2;
  return [
    [
      [x0, y0, mx - hx, my - hy],
      [mx + hx, my + hy, x1, y1],
    ],
    [[mx - hx, my - hy, mx + hx, my + hy]],
  ];
}

/** The walls and doorways of a generated map, from its rooms (redone whenever a room is added). */
export function buildWalls(m: Json): void {
  const cs = cells(m, CELL + GAP);
  const has = (c: number, r: number) => cs.has(cellKey(c, r));
  const walls: Seg[] = [], openings: Seg[] = [], windows: Seg[] = [];
  // rooms whose outline steps out above their square: a bay window there
  const bays = new Set(
    (m.zones as Json[])
      .filter((z) => !z.outdoor && !z.vacuum && z.points.length > 4)
      .map((z) => cellKey(pyRound((minX(z.points) - MARGIN) / CELL), pyRound((minY(z.points) + BAY_DEPTH - MARGIN) / CELL))),
  );
  const byRow = new Map<number, number[]>();
  for (const [c, r] of cs.values()) byRow.set(r, [...(byRow.get(r) ?? []), c]);
  // one doorway from each row into the next, in the middle of what they share
  const down = new Map<number, number>();
  for (const [r, row] of byRow) {
    const next = new Set(byRow.get(r + 1) ?? []);
    const shared = [...new Set(row)].filter((c) => next.has(c)).sort((a, b) => a - b);
    if (shared.length) down.set(r, shared[Math.floor((shared.length - 1) / 2)]);
  }
  const last = byRow.size ? Math.max(...byRow.keys()) : 0;
  const front = [...(byRow.get(last) ?? [])].sort((a, b) => a - b);
  const frontDoor = front.length ? front[Math.floor((front.length - 1) / 2)] : null;

  const edge = (x0: number, y0: number, x1: number, y1: number, door: boolean) => {
    if (door) {
      const [w, o] = withDoor(x0, y0, x1, y1);
      walls.push(...w);
      openings.push(...o);
    } else walls.push([x0, y0, x1, y1]);
  };

  for (const [c, r] of [...cs.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1])) {
    const x0 = MARGIN + c * CELL, y0 = MARGIN + r * CELL;
    const x1 = x0 + CELL, y1 = y0 + CELL;
    // top: an outer wall when there's no room above - with the bay window, if this room has it
    if (!has(c, r - 1)) {
      if (bays.has(cellKey(c, r))) {
        const a = x0 + BAY_IN, b = x1 - BAY_IN, top = y0 - BAY_DEPTH;
        walls.push([x0, y0, a, y0], [b, y0, x1, y0]);
        windows.push([a, y0, a + BAY_SLANT, top], [a + BAY_SLANT, top, b - BAY_SLANT, top], [b - BAY_SLANT, top, b, y0]);
      } else edge(x0, y0, x1, y0, false);
    }
    // left: an outer wall when there's no room to the left
    if (!has(c - 1, r)) edge(x0, y0, x0, y1, false);
    // right: shared with the next room in the row (a doorway), or outer
    edge(x1, y0, x1, y1, has(c + 1, r));
    // bottom: shared with the room below (a doorway in one place per row),
    // or outer (the front door in the middle of the last row)
    if (has(c, r + 1)) edge(x0, y1, x1, y1, down.get(r) === c);
    else edge(x0, y1, x1, y1, r === last && c === frontDoor);
  }
  m.walls = walls;
  m.openings = openings;
  m.windows = windows;
}

/** floors in order: by level (none last), then name */
export const floorOrder = (a: FloorInfo, b: FloorInfo) =>
  Number(a.level === null) - Number(b.level === null) || (a.level ?? 0) - (b.level ?? 0) || byCodePoint(a.name.toLowerCase(), b.name.toLowerCase());

/** One generated map per floor that has areas, in floor order; areas without
 *  a floor go on an "Other" map. With no floors at all, a single "Home" map
 *  holds every area. `word`: the house's wording. */
export function generateMaps(areas: AreaInfo[], floors: FloorInfo[], word: (key: string) => string): Json[] {
  const main = word("names.layer_main");
  if (!areas.length) return [newMap(HOME_MAP_ID, word("names.map_home"), [0, 0, 400, 240], null, main)];
  const floorIds = new Set(floors.map((f) => f.id));
  if (!areas.some((a) => a.floor !== null && floorIds.has(a.floor))) return [squareMap(HOME_MAP_ID, word("names.map_home"), areas, null, word)];
  const ordered = [...floors].sort(floorOrder);
  const withAreas = ordered.filter((f) => areas.some((a) => a.floor === f.id));
  // MAX_MAPS: the floors past it share "Other" (always room for that one)
  const own = withAreas.length <= MAX_MAPS ? withAreas : withAreas.slice(0, MAX_MAPS - 1);
  const ownIds = new Set(own.map((f) => f.id));
  const maps = own.map((f) => squareMap(f.id, f.name, areas.filter((a) => a.floor === f.id), f.id, word));
  const rest = areas.filter((a) => a.floor === null || !ownIds.has(a.floor));
  if (rest.length) maps.push(squareMap(OTHER_MAP_ID, word("names.map_other"), rest, null, word));
  return maps;
}

/** Give a GENERATED map a square for one more area: a room in the house's
 *  next free slot (walls and doorways redrawn), an outdoor area in the next
 *  free slot beside it. Existing squares never move; the house grows by a row
 *  when full. Drawn maps are left alone. */
export function addAreaZone(m: Json, area: AreaInfo): void {
  if (!m.generated || (m.zones as Json[]).some((z) => z.area === area.id)) return;
  if (!m.walls.length && !(m.zones as Json[]).some((z) => z.outdoor)) {
    addLegacy(m, area); // (a map generated before walls)
    return;
  }
  const rooms = cells(m, CELL);
  const max = (vs: number[]) => (vs.length ? Math.max(...vs) : -1); // (Python's max(..., default=-1))
  const cols = max([...rooms.values()].map(([c]) => c)) + 1;
  const rows = max([...rooms.values()].map(([, r]) => r)) + 1;
  const ox = MARGIN + cols * CELL + (cols ? OUT_GAP : 0);
  if (outdoorKind(area.name) === null) {
    if (!cols) {
      // the first room of a map of outdoor areas only: beside them
      const outX = (m.zones as Json[]).flatMap((z) => z.points.map((p: Pt) => p[0]));
      addRoom(m, area, outX.length ? Math.max(...outX) + OUT_GAP : MARGIN, MARGIN);
    } else {
      let i = 0;
      while (rooms.has(cellKey(i % cols, Math.floor(i / cols)))) i++;
      addRoom(m, area, MARGIN + (i % cols) * CELL, MARGIN + Math.floor(i / cols) * CELL);
    }
  } else {
    const height = Math.max(rows, 2);
    const taken = new Set((m.zones as Json[]).filter((z) => z.outdoor).map((z) => cellKey(pyRound(minX(z.points)), pyRound(minY(z.points)))));
    let i = 0;
    while (taken.has(cellKey(pyRound(ox + Math.floor(i / height) * CELL), pyRound(MARGIN + (i % height) * CELL)))) i++;
    addRoom(m, area, ox + Math.floor(i / height) * CELL, MARGIN + (i % height) * CELL);
  }
  fitBounds(m);
  buildWalls(m);
}

/** maps generated before walls: separate squares with a gap */
function addLegacy(m: Json, area: AreaInfo): void {
  const pitch = CELL + OLD_GAP;
  const width = m.bounds[2] - m.bounds[0];
  const cols = Math.max(1, pyRound((width - 2 * MARGIN + OLD_GAP) / pitch));
  const taken = cells(m, pitch);
  let i = 0;
  while (taken.has(cellKey(i % cols, Math.floor(i / cols)))) i++;
  const x0 = MARGIN + (i % cols) * pitch, y0 = MARGIN + Math.floor(i / cols) * pitch;
  let zoneId = area.id;
  while ((m.zones as Json[]).some((z) => z.id === zoneId)) zoneId += "_";
  m.zones.push({
    id: zoneId,
    name: area.name,
    points: [[x0, y0], [x0 + CELL, y0], [x0 + CELL, y0 + CELL], [x0, y0 + CELL]],
    area: area.id,
    label: [x0 + CELL / 2, y0 + CELL / 2],
    outdoor: false,
    vacuum: null,
    label_vertical: false,
  });
  m.bounds = [m.bounds[0], m.bounds[1], Math.max(m.bounds[2], x0 + CELL + MARGIN), Math.max(m.bounds[3], y0 + CELL + MARGIN)];
}

/** The maps after the areas changed (`added`: the new ones; sync.py
 *  sync_maps): starter maps when there are none, else a new shown area gets
 *  a square on its floor's generated map. True when maps were made. */
export function syncMaps(house: { areas: Area[]; maps?: unknown[] }, added: Area[], floors: FloorInfo[], word: (key: string) => string): boolean {
  if (!house.maps?.length) {
    house.maps = generateMaps(
      house.areas.filter((a) => !a.hidden).map((a) => ({ id: a.id, name: a.name, floor: a.floor ?? null })),
      floors,
      word,
    );
    return true;
  }
  for (const area of added) {
    if (area.hidden) continue;
    const target = (house.maps as Json[]).find((m) => m.generated && m.ha_floor === (area.floor ?? null));
    if (target) addAreaZone(target, { id: area.id, name: area.name, floor: area.floor ?? null });
  }
  return false;
}

/** A marker for `entity` in the area's square on a generated map (the first
 *  that has one; `maps`: only these) - unless that map has one for it
 *  (defaults.py place_area_marker; Room Tiles' own "<Area> Lights" light:
 *  Home Assistant only). The changed sections. */
export function placeMarker(
  house: { maps?: unknown[]; markers?: unknown[] },
  area: Area,
  entity: string,
  newId: () => string,
  maps?: Set<string>,
): string[] {
  for (const m of (house.maps ?? []) as Json[]) {
    if (!m.generated || (maps && !maps.has(m.id))) continue;
    const zone = (m.zones as Json[]).find((z) => z.area === area.id && !z.vacuum);
    const markers = (house.markers ?? []) as Json[];
    if (!zone || markers.some((mk) => mk.map === m.id && mk.entity === entity)) continue;
    const xs = zone.points.map((p: Pt) => p[0]), ys = zone.points.map((p: Pt) => p[1]);
    // below the middle: the room's name sits in the middle
    const x = (Math.min(...xs) + Math.max(...xs)) / 2;
    const y = Math.min(...ys) + (Math.max(...ys) - Math.min(...ys)) * 0.68;
    house.markers = [...markers, { id: newId(), map: m.id, entity, x: pyRound1(x), y: pyRound1(y), layer: m.layers[0].id, show_name: false }];
    return ["markers"];
  }
  return [];
}

// MIRRORED: defaults.py place_room_markers - a change here must be made there
// too (tests/vectors/house_maps.json checks both).
/** The area's first 5x2 board tiles as markers on the Rooms layer of the
 *  generated map with its square (the first that has one; `maps`: only
 *  these), in a ring about the room's middle (roomSpots) - those not on that
 *  layer already. The changed sections. */
export function placeRoomMarkers(
  house: { maps?: unknown[]; markers?: unknown[] },
  area: Area,
  newId: () => string,
  maps?: Set<string>,
): string[] {
  const wanted: string[] = [];
  for (const tile of (area.tiles?.["5x2"] ?? []) as ({ entity?: string | null } | null)[]) {
    if (tile?.entity && !wanted.includes(tile.entity)) wanted.push(tile.entity);
  }
  wanted.splice(ROOM_MARKERS);
  for (const m of (house.maps ?? []) as Json[]) {
    if (!m.generated || (maps && !maps.has(m.id)) || !(m.layers as Json[]).some((l) => l.id === "rooms")) continue;
    const zone = (m.zones as Json[]).find((z) => z.area === area.id && !z.vacuum);
    if (!zone) continue;
    const markers = (house.markers ?? []) as Json[];
    const there = new Set(markers.filter((mk) => mk.map === m.id && mk.layer === "rooms").map((mk) => mk.entity));
    const todo = wanted.filter((e) => !there.has(e));
    if (!todo.length) return [];
    const spots = roomSpots(m, zone, todo.length);
    house.markers = [...markers, ...todo.map((entity, i) => ({ id: newId(), map: m.id, entity, x: spots[i][0], y: spots[i][1], layer: "rooms", show_name: false }))];
    return ["markers"];
  }
  return [];
}
