// A robot vacuum's room queue from an NFC tag or a phone shortcut: Room Tiles'
// blueprints (blueprints/automation/room_tiles/, published with each release
// on the landing page), HA's own import for them, and the link the "link"
// blueprint answers on the home network (HA's webhook, POST only).

/** where HA's "Import blueprint" (and later "Re-import") fetches them */
export const BLUEPRINT_BASE = "https://rustyk0-byte.github.io/room-tiles/blueprints/";

export type VacuumBlueprint = "vacuum_tag" | "vacuum_link";

/** HA's own blueprint import, opened inside HA (what my.home-assistant.io's
 *  blueprint_import redirects to) */
export function importPath(bp: VacuumBlueprint): string {
  return `/config/blueprint/dashboard/import?blueprint_url=${encodeURIComponent(`${BLUEPRINT_BASE}${bp}.yaml`)}`;
}

/** a new link ID: 32 random bytes, like HA's own webhook ids */
export function newLinkId(): string {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

/** HA's websocket, as the dashboard asks it */
export type Ask = (msg: Record<string, unknown>) => Promise<unknown>;

interface BlueprintUse {
  path?: string;
  input?: Record<string, unknown>;
}

/** what existingLinkId asks HA: its websocket, and an automation's settings
 *  as saved (HA's automation editor's own read - the websocket's
 *  automation/config gives the blueprint filled in, without its inputs) */
export interface LinkLookup {
  ask: Ask;
  saved: (entityId: string) => Promise<unknown>;
}

/** The link ID of the automation already made from the link blueprint for
 *  this vacuum, else null. The dialog shows that one's link (a new ID each
 *  time would give a link no automation answers). However the blueprint was
 *  added, its file name stays vacuum_link.yaml. Admins only (HA's
 *  automation config): anything refused counts as none. */
export async function existingLinkId(ha: LinkLookup, vacuum: string): Promise<string | null> {
  const isLink = (path: unknown) => typeof path === "string" && /(^|\/)vacuum_link\.yaml$/.test(path);
  try {
    const listed = (await ha.ask({ type: "blueprint/list", domain: "automation" })) as Record<string, unknown> | null;
    for (const path of Object.keys(listed ?? {}).filter(isLink)) {
      const related = (await ha.ask({ type: "search/related", item_type: "automation_blueprint", item_id: path })) as
        | { automation?: string[] }
        | null;
      for (const entity_id of related?.automation ?? []) {
        const use = ((await ha.saved(entity_id)) as { use_blueprint?: BlueprintUse } | null)?.use_blueprint;
        const id = use?.input?.webhook_id;
        if (isLink(use?.path) && use?.input?.vacuum === vacuum && typeof id === "string" && id) return id;
      }
    }
  } catch {
    // (not an admin, or an older HA): a new ID, as before
  }
  return null;
}

/** the link for a shortcut: HA's address on the home network (`base`), the
 *  link ID, the room (an HA area id) */
export function linkUrl(base: string, id: string, room?: string): string {
  return `${base.replace(/\/+$/, "")}/api/webhook/${id}${room ? `?room=${encodeURIComponent(room)}` : ""}`;
}

/** text to the clipboard - also on a plain-http dashboard, where the
 *  Clipboard API isn't there (a hidden text field and the copy command) */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* (fall back below) */
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

/** opens a page inside HA (its own navigation: the dashboard stays loaded) */
export function openInHa(path: string): void {
  history.pushState(null, "", path);
  window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
}
