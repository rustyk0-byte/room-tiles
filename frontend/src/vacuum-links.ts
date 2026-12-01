// A robot vacuum's room queue from an NFC tag: Room Tiles' tag blueprint
// (blueprints/automation/room_tiles/, published with each release on the
// landing page) and HA's own import for it.

/** where HA's "Import blueprint" (and later "Re-import") fetches them */
export const BLUEPRINT_BASE = "https://rustyk0-byte.github.io/room-tiles/blueprints/";

export type VacuumBlueprint = "vacuum_tag";

/** HA's own blueprint import, opened inside HA (what my.home-assistant.io's
 *  blueprint_import redirects to) */
export function importPath(bp: VacuumBlueprint): string {
  return `/config/blueprint/dashboard/import?blueprint_url=${encodeURIComponent(`${BLUEPRINT_BASE}${bp}.yaml`)}`;
}

/** opens a page inside HA (its own navigation: the dashboard stays loaded) */
export function openInHa(path: string): void {
  history.pushState(null, "", path);
  window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
}
