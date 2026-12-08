// Map backups for the apps' own houses (Map settings > Backups): a map's
// drawing, layers and markers saved as they are. Restore puts them back; the
// map as it is then is backed up first, so a restore can be undone too.
// Kept beside the house's data in its file (Home Assistant: their own file) -
// never in exports. MAX_PER_MAP per map, the oldest going first; a map's
// backups go when the map does.
//
// MIRRORED: custom_components/room_tiles/map_backups.py (snapshot, same,
// is_backed_up, restore, summary, MapBackups) - a change on one side must be
// made on the other too (tests/vectors/house_maps.json checks both).

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = Record<string, any>;

export const MAX_PER_MAP = 10;
// what a backup holds and a restore puts back: the drawing and its layers
// (the map's name and floor are its settings - they stay)
const DRAWING = ["bounds", "wall_width", "walls", "windows", "openings", "shapes", "zones", "links", "layers"];

/** What a house keeps beside its data: its map backups (oldest first). */
export interface HouseSide {
  map_backups: Json[];
}

/** "2026-12-08T10:00:00+00:00" (Python's utcnow().isoformat(timespec="seconds")) */
export const utcStamp = (d: Date) => `${d.toISOString().slice(0, 19)}+00:00`;

/** A backup of the map as it is now (`id`: a new id; `at`: when). An
 *  automatic one says what it was made before: `reason` "start_over", else a
 *  restore. Null: no such map. */
export function snapshot(house: { maps?: unknown[]; markers?: unknown[] }, mapId: string, id: string, at: string, auto = false, reason?: string): Json | null {
  const m = (house.maps as Json[] | undefined)?.find((x) => x.id === mapId);
  if (!m) return null;
  return {
    id: id.slice(0, 12),
    map: mapId,
    at,
    auto,
    ...(reason ? { reason } : {}),
    drawing: Object.fromEntries(DRAWING.filter((k) => Object.hasOwn(m, k)).map((k) => [k, structuredClone(m[k])])),
    markers: ((house.markers ?? []) as Json[])
      .filter((mk) => mk.map === mapId)
      .map((mk) => ({ entity: mk.entity, x: mk.x, y: mk.y, layer: mk.layer, show_name: mk.show_name })),
  };
}

/** Python's == on JSON values (dictionaries: any key order) */
export function pyEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => pyEqual(v, b[i]));
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && pyEqual((a as Json)[k], (b as Json)[k]));
  }
  return false;
}

/** Python's < on what markers sort by (text, numbers; None never comes) */
const cmp = (a: unknown, b: unknown) => (a === b ? 0 : (a as any) < (b as any) ? -1 : 1);

/** what a backup holds, comparable: the drawing and the markers (in any order) */
function content(b: Json): [Json, Json[]] {
  const markers = [...(Array.isArray(b.markers) ? b.markers : [])].sort(
    (x, y) => cmp(x.entity, y.entity) || cmp(x.layer, y.layer) || cmp(x.x, y.x) || cmp(x.y, y.y),
  );
  return [b.drawing || {}, markers];
}

/** Do two backups hold the same map? */
export function same(a: Json, b: Json): boolean {
  return pyEqual(content(a), content(b));
}

/** A backup as the list shows it (no drawing). */
export function summary(b: Json): Json {
  const drawing = b.drawing || {};
  return {
    id: b.id,
    at: b.at,
    auto: Boolean(b.auto),
    reason: b.reason ?? null,
    layers: (drawing.layers || []).length,
    markers: (b.markers || []).length,
  };
}

/** A map's backups, newest first. */
export function ofMap(side: HouseSide, mapId: string): Json[] {
  return side.map_backups.filter((b) => b.map === mapId).reverse();
}

/** One more backup (its map's oldest past MAX_PER_MAP go). */
export function addBackup(side: HouseSide, backup: Json): void {
  side.map_backups.push(backup);
  const keep = new Set(ofMap(side, backup.map).slice(0, MAX_PER_MAP).map((b) => b.id));
  side.map_backups = side.map_backups.filter((b) => b.map !== backup.map || keep.has(b.id));
}

/** The map is gone: its backups too. True when it had some. */
export function dropMapBackups(side: HouseSide, mapId: string): boolean {
  if (!side.map_backups.some((b) => b.map === mapId)) return false;
  side.map_backups = side.map_backups.filter((b) => b.map !== mapId);
  return true;
}

/** The backups a house file keeps (map_backups.py MapBackups.async_load: the readable ones). */
export function readBackups(raw: unknown): Json[] {
  return (Array.isArray(raw) ? raw : []).filter(
    (b) => b && typeof b === "object" && !Array.isArray(b) && b.id && b.map && b.drawing && typeof b.drawing === "object" && !Array.isArray(b.drawing),
  );
}
