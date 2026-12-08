// MIRRORED: custom_components/room_tiles/defaults.py (ORDER, SHARES, PLACES,
// share, pick, board_order, board_items, default_board, start_layout, and
// tile_item's rule for what can be on a board) and sync.py area_order - a
// change here must be made
// there too, and the other way round. Both are checked against the same
// cases: tests/vectors/boards.json (written by tests/test_board_vectors.py,
// read by core/boards.test.ts).
// Who uses each side: Home Assistant - the integration (Python); the app's
// Google Home - this file (host/google-doc.ts). (Apple Home: this file too,
// once it comes.)
//
// A room's automatic boards: what a new home starts with. Grouped by kind -
// lights (groups first, then color / dimmable / on-off), thermostats, fans,
// covers, locks, switches, then Room Tiles' own tiles (vacuums, appliances,
// pool / spa) - each by name. When they don't all fit, the slots are first
// dealt out over the kinds (one each before any kind gets a second), so a
// room with 15 lights still shows its fans and locks.

import type { Layout, Tile, TileKind } from "../types";
import { inferKind } from "./kinds";

export const LAYOUTS: Record<Layout, number> = { "5x2": 10, "6x3": 18 }; // (const.py LAYOUTS)

export const ORDER: TileKind[] = ["water", "appliance", "vacuum", "climate", "color_light", "dimmable_light", "onoff_light", "fan", "cover", "lock", "switch"];
/** what an entity's domain must be to be on a board (scenes and scripts: tiles, never on an automatic board) */
export const TILE_DOMAINS = new Set(["light", "switch", "input_boolean", "fan", "cover", "lock", "climate", "vacuum"]);
const LIGHT_KINDS: string[] = ["color_light", "dimmable_light", "onoff_light"];
/** when a board can't hold everything, its slots are dealt out over these in turn (lights - all three kinds - are one share) */
export const SHARES: string[] = ["water", "appliance", "vacuum", "climate", "light", "fan", "cover", "lock", "switch"];
/** where the chosen tiles sit: lights first, Room Tiles' own tiles last */
export const PLACES: string[] = ["light", "climate", "fan", "cover", "lock", "switch", "vacuum", "appliance", "water"];

/** [entity, kind, full name, is a light group] (defaults.py Item) */
export type Item = [string, TileKind, string, boolean];

export const share = (kind: string): string => (LIGHT_KINDS.includes(kind) ? "light" : kind);

/** What fits in `slots`, in the items' order: everything if it fits; else
 *  the slots are dealt out over the kinds in turn (SHARES order). */
export function pick(items: Item[], slots: number): Item[] {
  if (items.length <= slots) return [...items];
  const by = new Map<string, Item[]>();
  for (const it of items) {
    const k = share(it[1]);
    by.set(k, [...(by.get(k) ?? []), it]);
  }
  const take = new Map([...by.keys()].map((k) => [k, 0]));
  let left = slots;
  while (left) {
    let dealt = false;
    for (const k of SHARES) {
      if (left && by.has(k) && take.get(k)! < by.get(k)!.length) {
        take.set(k, take.get(k)! + 1);
        left--;
        dealt = true;
      }
    }
    if (!dealt) break;
  }
  const chosen = new Set([...by].flatMap(([k, its]) => its.slice(0, take.get(k)).map((it) => it[0])));
  return items.filter((it) => chosen.has(it[0]));
}

// Python's str.lower() and sorted() on strings (by code point - not localeCompare)
export const byCodePoint = (a: string, b: string): number => {
  const x = [...a].map((c) => c.codePointAt(0)!);
  const y = [...b].map((c) => c.codePointAt(0)!);
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i];
  return x.length - y.length;
};

/** Where tiles sit: by kind (PLACES), lights: groups first, then color /
 *  dimmable / on-off; each by name. */
export function boardOrder(items: Item[]): Item[] {
  const key = (t: Item): [number, number, number, string] => [PLACES.indexOf(share(t[1])), t[3] ? 0 : 1, ORDER.indexOf(t[1]), t[2].toLowerCase()];
  return [...items].sort((a, b) => {
    const [x, y] = [key(a), key(b)];
    for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return (x[i] as number) - (y[i] as number);
    return byCodePoint(x[3], y[3]);
  });
}

/** What one entity is as a tile of its room's board, or null if a board
 *  never shows it (defaults.py tile_item - the part every smart home has:
 *  Room Tiles' own entities, appliances' own controls and hidden / disabled /
 *  settings entities are Home Assistant's alone). Light groups: lights with
 *  their members listed (`entity_id`). */
export function tileItem(entityId: string, attrs: Record<string, any> | null | undefined, fullName: string): Item | null {
  const a = attrs ?? {};
  const domain = entityId.split(".", 1)[0];
  if (domain === "sensor" ? !("tile" in a) : !TILE_DOMAINS.has(domain)) return null;
  const kind = inferKind(entityId, a);
  if (!kind || !ORDER.includes(kind)) return null;
  return [entityId, kind, fullName, domain === "light" && Array.isArray(a.entity_id)];
}

/** What a `count`-slot board shows: the area's lights (`first`), then what
 *  fits of the rest (pick) - one slot kept for a Photo tile when the area
 *  has a photo. */
export function boardItems(first: Item | null, items: Item[], count: number, photo = false): Item[] {
  const slots = count - (first ? 1 : 0) - (photo ? 1 : 0);
  return [...(first ? [first] : []), ...pick(items, slots)];
}

/** `count` slots: boardItems, then empty slots. */
export function defaultBoard(first: Item | null, items: Item[], count: number, photo = false): (Tile | null)[] {
  const grid: (Tile | null)[] = boardItems(first, items, count, photo).map((it) => ({ kind: it[1], entity: it[0] }));
  return [...grid, ...Array<null>(count - grid.length).fill(null)];
}

/** The layout an area starts on: 6x3 when 5x2 can't hold all of it. */
export function startLayout(first: Item | null, items: Item[], photo = false): Layout {
  return (first ? 1 : 0) + items.length + (photo ? 1 : 0) <= LAYOUTS["5x2"] ? "5x2" : "6x3";
}

/** Areas in Room Tiles' order: by floor (none last), then by name (sync.py area_order). */
export function areaOrder<A extends { name: string; floor?: string | null }>(areas: A[]): A[] {
  return [...areas].sort((a, b) => byCodePoint(a.floor || "\uffff", b.floor || "\uffff") || byCodePoint(a.name.toLowerCase(), b.name.toLowerCase()));
}
