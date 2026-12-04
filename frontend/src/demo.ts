// The browser demo: the real dashboard on a made-up home, in a plain web page -
// no Home Assistant. The home and its HA: host/demo-hass.ts; HA's icon
// element: host/icons.ts. The demo has no HA page around it (host.ts): no
// details dialog, no HA pages to open. Built by build-demo.mjs.

import "./room-tiles-panel";
import { demoHass, loadDemoHome, moveTimes } from "./host/demo-hass";
import { setHost } from "./host/host";
import { defineIcons } from "./host/icons";
import type { HomeAssistant } from "./types";

declare const DEMO_ICONS: Record<string, string>; // "mdi:close" -> its SVG path

defineIcons(DEMO_ICONS);
setHost({ staticBase: "static" }); // (the pictures: a copy beside the page)

async function main(): Promise<void> {
  const data = await loadDemoHome();
  moveTimes(data.states, data.meta.made);
  // the demo opens in its room every time (a visit before picked another) -
  // or the one in the address (app.html?room=laundry: the screenshots)
  const room = new URLSearchParams(location.search).get("room") ?? data.meta.start;
  try {
    if (room) localStorage.setItem("room-tiles:area", room);
  } catch {
    /* private mode etc.: the first room */
  }
  const el = document.createElement("room-tiles-panel") as HTMLElement & { hass?: HomeAssistant; narrow?: boolean };
  el.hass = demoHass(data, {
    change: (hass) => (el.hass = hass),
    // "Not saved": the demo page's bar says so for a moment (index.html, this page's parent)
    unsaved: () => window.parent?.postMessage("room-tiles-demo:unsaved", location.origin),
  });
  el.narrow = window.matchMedia("(max-width: 870px)").matches;
  document.getElementById("demo-root")!.append(el);
}

void main();
