// A robot vacuum's room queue from an NFC tag: Room Tiles' tag blueprint
// (blueprints/automation/room_tiles/, published with each release on the
// landing page), HA's own import for it, and HA's blueprint list once it's
// there (a new automation from it - HA has no link straight to one).

/** where HA's "Import blueprint" (and later "Re-import") fetches them */
export const BLUEPRINT_BASE = "https://rustyk0-byte.github.io/room-tiles/blueprints/";

export type VacuumBlueprint = "vacuum_tag";

/** its name, as HA's blueprint list shows it (the blueprint's own - English) */
export const BLUEPRINT_NAMES: Record<VacuumBlueprint, string> = {
  vacuum_tag: "Room Tiles: an NFC tag vacuums a room",
};

/** HA's blueprint list: a blueprint there makes a new automation from it */
export const BLUEPRINTS_PATH = "/config/blueprint/dashboard";

/** HA's websocket, as the dashboard asks it */
export type Ask = (msg: Record<string, unknown>) => Promise<unknown>;

/** Is the blueprint in HA already (imported before)? However it was added,
 *  its file name stays the same. Admins only: anything refused counts as no
 *  (and HA's import, for admins only too, says so). */
export async function hasBlueprint(ask: Ask, bp: VacuumBlueprint): Promise<boolean> {
  try {
    const listed = (await ask({ type: "blueprint/list", domain: "automation" })) as Record<string, unknown> | null;
    return Object.keys(listed ?? {}).some((path) => path === `${bp}.yaml` || path.endsWith(`/${bp}.yaml`));
  } catch {
    return false;
  }
}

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
