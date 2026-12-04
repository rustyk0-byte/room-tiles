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

export interface Host {
  /** HA's details dialog for an entity (its "more info") */
  moreInfo?(from: HTMLElement, entityId: string): void;
  /** a page of HA's own UI, e.g. "/config/blueprint/dashboard" */
  openHaPage?(path: string): void;
  /** the dashboard's code came from HA (the integration's build): a newer
   *  build there means this page is out of date (the Reload bar). An app
   *  brings its own code - its updates come from the store. */
  codeFromHa?: boolean;
  /** the page is the whole screen (an app): no HA sidebar and header to
   *  cover or to open - the top bar's full screen / HA menu button and the
   *  "Full screen in landscape" setting go */
  ownScreen?: boolean;
  /** where the themes' pictures are (the integration's frontend folder, as
   *  HA serves it - frontend.py STATIC_URL - or a copy beside the page) */
  staticBase?: string;
  /** rows of the page's own at the end of the settings menu's "This device"
   *  group (an app: Keep the screen on, Sign out) - labels in the dashboard's
   *  language */
  menu?(): HostMenuRow[];
}

/** A link (run: opens something) or a switch (on/set: a setting of this device). */
export type HostMenuRow = { icon: string; label: string; run(): void } | { label: string; on: boolean; set(on: boolean): void };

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
