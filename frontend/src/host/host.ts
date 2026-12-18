// Where the dashboard runs: inside Home Assistant's own web page (the Room
// Tiles panel), or on a page of its own - the browser demo, later the apps.
//
// The dashboard talks to Home Assistant only through `hass` (types.ts
// HomeAssistant: states, actions, the websocket, files) - whoever opens it
// hands it one: HA's page, the demo's made-up home (demo-hass.ts), an app's
// own connection. What HA's *page* does for it - its entity details dialog,
// its own pages (blueprints) - goes through the host here. A host that has
// no such thing leaves it out, and the dashboard does nothing there.
// (host.test.ts: nothing outside host/ talks to HA's page directly.)

import type { SharedData } from "../data/shared-data";
import type { RoomTilesDoc } from "../types";

export interface Host {
  /** HA's details dialog for an entity (its "more info") */
  moreInfo?(from: HTMLElement, entityId: string): void;
  /** a page of HA's own UI, e.g. "/config/blueprint/dashboard" */
  openHaPage?(path: string): void;
  /** the dashboard's code came from HA (the integration's build): a newer
   *  build there means this page is out of date (the Reload bar). An app
   *  brings its own code - its updates come from the store. */
  codeFromHa?: boolean;
  /** the oldest Room Tiles in HA this page's code works with (an app: it
   *  brings its own code, and HA's may be older). Unset: any (inside HA the
   *  code comes from the integration itself) - haTooOld() below */
  needsRoomTiles?: string;
  /** the page is the whole screen (an app): no HA sidebar and header to
   *  cover or to open - the top bar's full screen / HA menu button and the
   *  "Full screen in landscape" setting go */
  ownScreen?: boolean;
  /** where the themes' pictures are (the integration's frontend folder, as
   *  HA serves it - frontend.py STATIC_URL - or a copy beside the page) */
  staticBase?: string;
  /** which home is open (the app: "google:<its id>", "demo"): this device's
   *  settings for one home (the room open, the last map...) are kept apart -
   *  homeKey() below. Unset: Home Assistant - the keys as they always were */
  homeKey?: string;
  /** the smart home's name, as the text says it ("Found in Google Home");
   *  unset: "Home Assistant" - homeName() below */
  homeName?: string;
  /** how much of each feature this smart home supports (unset: "full", as
   *  inside HA) - feature() below */
  features?: Partial<Record<Feature, FeatureLevel>>;
  /** the smart home's own terms the page has to link (Google: its Terms of
   *  Service and Privacy Policy) - shown under the menu's version line;
   *  labels in the dashboard's language */
  policies?(): { label: string; url: string }[];
  /** the device's screen (the app on a tablet): its real brightness, and
   *  whether the idle settings apply now (the app: Keep the screen on);
   *  unset (a browser): idle settings always apply, dimming is a cover */
  screen?: { brightness(level: number | null): void; idleOk(): boolean };
  /** rows of the page's own at the end of the settings menu's "This device"
   *  group (an app: Keep the screen on, Sign out) - labels in the dashboard's
   *  language */
  menu?(): HostMenuRow[];
  /** the shortest time a tap's new value is shown before the home reports
   *  it (a home whose devices take longer to answer: Google's cloud can take
   *  ~10 s for a device's first command) - rules.ts settleMs */
  holdMs?: number;
  /** entity ids mean something to the user and are shown beside names
   *  (Home Assistant). false: a smart home whose ids the app made up from
   *  names (Google Home) - names only */
  entityIds?: boolean;
  /** where the house's shared data is, when not in Home Assistant (an app's
   *  Google home: kept on the device - data/local-shared.ts). `view`: the
   *  home's view of it (resolved area lights...), as the integration's feed
   *  brings it beside the data. Unset: Home Assistant (data/ha-shared.ts). */
  sharedData?(view: (data: Partial<RoomTilesDoc>, full: boolean) => void): SharedData;
  /** hands a file the dashboard made to the user (an app: the phone's Share
   *  sheet - save it to Files or Drive, send it). Unset: the browser's download. */
  saveFile?(name: string, file: Blob): Promise<void>;
  /** seals a secret (a remembered lock PIN) with a key in the device's
   *  secure hardware (an app: Android Keystore). Unset: the browser's own
   *  WebCrypto key - pin-store.ts */
  sealer?: Sealer;
  /** calendar tiles show the device's own calendars (an app's Google home:
   *  the user allows it in the Tile editor). Unset: the smart home's
   *  calendars (Home Assistant's) - nothing to allow */
  calendarAccess?: { granted(): Promise<boolean>; ask(): Promise<boolean>; settings?(): Promise<void> };
}

/** Turns a secret into text only this device can open again, and back. */
export interface Sealer {
  seal(text: string): Promise<string>;
  open(sealed: string): Promise<string>;
}

/** Features a smart home may support fully, more simply, or not at all
 *  (the porting plan's "features by smart home"):
 *  - appliances: washers, dryers, dishwashers. "live" = what the appliance
 *    reports right now (core/appliance-states.ts) - no Done until unloaded,
 *    Waiting for the dryer or smart plugs: those need memory, something
 *    running all the time (the HA integration);
 *  - pool, robots: pool / spa systems, robot vacuum profiles;
 *  - reports: Report a problem / Report how this model works (they go through HA);
 *  - theme_links: Add a theme from a link (it's saved in HA's config folder). */
export type Feature = "appliances" | "pool" | "robots" | "reports" | "theme_links";
export type FeatureLevel = "full" | "live" | "none";

/** HA's Room Tiles is older than this page's code works with (the "Update
 *  Room Tiles in Home Assistant" screen). A source checkout always passes:
 *  it is the code being worked on. */
export function haTooOld(doc: { version?: string; dev_build?: boolean }): boolean {
  const needs = current.needsRoomTiles;
  if (!needs || doc.dev_build) return false;
  const parts = (v: string) => v.split(".").map((n) => parseInt(n, 10) || 0);
  const have = parts(doc.version ?? "0"), want = parts(needs);
  for (let i = 0; i < Math.max(have.length, want.length); i++) {
    const d = (have[i] ?? 0) - (want[i] ?? 0);
    if (d) return d < 0;
  }
  return false;
}

/** A setting's key on this device for the home open (Host.homeKey):
 *  "room-tiles:area" -> "room-tiles:area@google:<id>"; Home Assistant's: as is. */
export function homeKey(key: string): string {
  return current.homeKey ? `${key}@${current.homeKey}` : key;
}

/** The smart home's name, for the text (Host.homeName). */
export function homeName(): string {
  return current.homeName ?? "Home Assistant";
}

/** How much of a feature this smart home supports. */
export function feature(f: Feature): FeatureLevel {
  return current.features?.[f] ?? "full";
}

/** Room Tiles' data (the feed) without what this smart home doesn't support:
 *  every page reads it from here, so a feature that's "none" is left out
 *  everywhere at once (its setup, cards, counts, reports). */
export function featureDoc<T extends FeatureDocParts>(doc: T): T {
  if (!current.features) return doc; // (HA: everything)
  const out: FeatureDocParts = { ...doc };
  const ig = doc.ignored_found;
  if (feature("appliances") === "none") {
    out.appliances = [];
    out.appliance_found = [];
    out.appliance_again = {};
  }
  if (feature("pool") === "none") (out.pools = []), (out.pool_found = []);
  if (feature("robots") === "none") (out.robots = []), (out.robot_found = []);
  if (ig)
    out.ignored_found = {
      appliances: feature("appliances") === "none" ? [] : ig.appliances,
      pools: feature("pool") === "none" ? [] : ig.pools,
      robots: feature("robots") === "none" ? [] : ig.robots,
    };
  if (feature("reports") === "none") (out.recordings = {}), (out.beta = {});
  return out as T;
}

/** The parts of the feed featureDoc() trims (types.ts RoomTilesDoc). */
interface FeatureDocParts {
  appliances?: unknown[];
  appliance_found?: unknown[];
  appliance_again?: Record<string, unknown>;
  pools?: unknown[];
  pool_found?: unknown[];
  robots?: unknown[];
  robot_found?: unknown[];
  ignored_found?: { appliances: unknown[]; pools: unknown[]; robots: unknown[] };
  recordings?: Record<string, unknown>;
  beta?: Record<string, unknown>;
}

/** A link (run: opens something) or a switch (on/set: a setting of this device). */
/** A host's own menu row: a link, or a switch (`idleAfter`: the When idle
 *  row follows it - the app's Keep the screen on, which it needs). */
export type HostMenuRow =
  | { icon: string; label: string; run(): void }
  | { label: string; on: boolean; set(on: boolean): void; idleAfter?: boolean };

/** Where the themes' pictures are (Host.staticBase; inside HA: the integration's folder). */
export function staticBase(): string {
  return current.staticBase ?? "/room_tiles_frontend";
}

/** Inside Home Assistant: HA's page does both, and the code is HA's. */
export const IN_HA: Host = {
  codeFromHa: true,
  staticBase: "/room_tiles_frontend",
  moreInfo(from, entityId) {
    from.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId }, bubbles: true, composed: true }));
  },
  openHaPage(path) {
    // HA's own navigation: the dashboard stays loaded
    history.pushState(null, "", path);
    window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
  },
};

let current: Host = IN_HA;

/** The page the dashboard runs in (Home Assistant's, unless told otherwise). */
export function host(): Host {
  return current;
}

/** A page of its own (the demo, an app) says so before the dashboard opens. */
export function setHost(h: Host): void {
  current = h;
}

/** Hands a file the dashboard made to the user: the host's own way (an
 *  app: the Share sheet - a WebView has no downloads), else the browser's
 *  download. */
export function keepFile(name: string, file: Blob): Promise<void> {
  const save = host().saveFile;
  if (save) return save(name, file);
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return Promise.resolve();
}
