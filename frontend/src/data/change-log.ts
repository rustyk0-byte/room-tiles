// What changed a house's maps and markers, and why - kept in the house file
// beside the data (never shared, never in an export), so a map that lost its
// markers can be traced afterwards. Home Assistant writes the same to its log
// (store.py RoomTilesStore._log_marker_change).

/** one change: when, why (the edits by name, "import", "from Drive (saved
 *  on <device>)", "home" = the smart home's own rules...), and each map /
 *  photo whose number of markers changed: [before, after] */
export interface ChangeLogEntry {
  at: string;
  why: string;
  markers?: Record<string, [number, number]>;
  /** maps added (+id) and removed (-id) */
  maps?: string[];
}

/** the most entries a house keeps (the oldest go) */
export const LOG_MAX = 200;

type Doc = { maps?: readonly unknown[]; markers?: readonly unknown[]; photos?: readonly unknown[] };
type Item = { id?: unknown; map?: unknown; markers?: readonly unknown[] };
const items = (list: readonly unknown[] | undefined) => (list ?? []) as Item[];

/** markers per map id, and per photo id ("photo:<id>") */
export function markerCounts(doc: Doc): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of items(doc.maps)) out[String(m.id)] = 0;
  for (const mk of items(doc.markers)) out[String(mk.map)] = (out[String(mk.map)] ?? 0) + 1;
  for (const p of items(doc.photos)) if (p.markers?.length) out[`photo:${String(p.id)}`] = p.markers.length;
  return out;
}

/** Edits always logged (they replace a map's drawing or its backups). */
const ALWAYS = /\b(import|start over|sharing started|regenerate_maps|backup_map|restore_map_backup|delete_map_backup|set_markers|remove_map)\b/;

/** The entry for a change (null: nothing to note - markers and maps as they were). */
export function changeEntry(why: string, before: Doc, after: Doc, at = new Date()): ChangeLogEntry | null {
  const was = markerCounts(before);
  const now = markerCounts(after);
  const markers: Record<string, [number, number]> = {};
  for (const id of new Set([...Object.keys(was), ...Object.keys(now)])) {
    if ((was[id] ?? 0) !== (now[id] ?? 0)) markers[id] = [was[id] ?? 0, now[id] ?? 0];
  }
  const ids = (d: Doc) => new Set(items(d.maps).map((m) => String(m.id)));
  const [a, b] = [ids(before), ids(after)];
  const maps = [...[...b].filter((id) => !a.has(id)).map((id) => `+${id}`), ...[...a].filter((id) => !b.has(id)).map((id) => `-${id}`)];
  if (!Object.keys(markers).length && !maps.length && !ALWAYS.test(why)) return null;
  return { at: at.toISOString(), why, ...(Object.keys(markers).length ? { markers } : {}), ...(maps.length ? { maps } : {}) };
}

/** Lost most of its markers at once: at least 5 and at least half, or every
 *  one of 3 or more. MIRRORED: custom_components/room_tiles/store.py big_drop. */
export function bigDrop([before, after]: [number, number]): boolean {
  const lost = before - after;
  return (lost >= 5 && lost * 2 >= before) || (before >= 3 && after === 0);
}

/** The log with `entry` added (the oldest dropped past LOG_MAX). */
export function withEntry(log: readonly ChangeLogEntry[] | undefined, entry: ChangeLogEntry): ChangeLogEntry[] {
  return [...(log ?? []), entry].slice(-LOG_MAX);
}

/** The entries a house file keeps (the readable ones). */
export function readLog(raw: unknown): ChangeLogEntry[] {
  return (Array.isArray(raw) ? raw : []).filter((e) => e && typeof e === "object" && typeof e.at === "string" && typeof e.why === "string").slice(-LOG_MAX);
}

/** The device a copy was saved on, as a person tells devices apart: the
 *  model the browser names ("SM-X230", "iPhone"), else the platform. */
export function deviceLabel(ua = globalThis.navigator?.userAgent ?? ""): string {
  const android = /Android [\d.]+; ([^;)]+?)(?: Build\/[^;)]*)?[;)]/.exec(ua);
  if (android && android[1].trim() !== "K") return android[1].trim();
  for (const d of ["iPhone", "iPad", "Android", "Windows", "Macintosh", "Linux"]) if (ua.includes(d)) return d;
  return "unknown";
}
