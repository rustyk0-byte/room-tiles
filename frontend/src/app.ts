// The Room Tiles app's page: the dashboard with a Home Assistant connection
// of its own (host/ha-direct.ts) - no HA page around it. For now a plain web
// page, tried in a browser (build-app.mjs; e.g. from HA's own /local/). The
// app shell wraps this same page later, with the phone's keychain for the
// sign-in and its own first screens (finding HA, the demo).

import "./room-tiles-panel";
import { ERR_HASS_HOST_REQUIRED, ERR_INVALID_AUTH } from "home-assistant-js-websocket";
import { browserTokens, connectHass, signIn, signOut } from "./host/ha-direct";
import { setHost } from "./host/host";
import { defineIcons } from "./host/icons";
import type { HomeAssistant } from "./types";

declare const APP_ICONS: Record<string, string>; // "mdi:close" -> its SVG path

defineIcons(APP_ICONS);
const tokens = browserTokens();

function show(id: "app-connect" | "app-status" | "app-root", text?: string): void {
  for (const el of document.querySelectorAll<HTMLElement>("[data-screen]")) el.hidden = el.id !== id;
  if (text !== undefined) document.getElementById("app-status")!.textContent = text;
}

/** HA's address: asked when there's no sign-in yet (HA's login page next). */
function askAddress(): void {
  const form = document.getElementById("app-connect") as HTMLFormElement;
  const input = form.querySelector("input")!;
  input.value ||= location.origin; // (served by HA itself: that's the one)
  show("app-connect");
  form.onsubmit = (e) => {
    e.preventDefault();
    show("app-status", "Opening Home Assistant's sign-in…");
    void signIn(tokens, input.value.trim().replace(/\/+$/, "")).catch(() => {
      askAddress();
      form.querySelector(".problem")!.textContent = "Couldn't reach Home Assistant at that address.";
    });
  };
}

async function main(): Promise<void> {
  const params = new URLSearchParams(location.search);
  if (params.has("signout")) {
    const old = await tokens.load();
    if (old) await signOut(await signIn(tokens), tokens);
    history.replaceState(null, "", location.pathname);
  }
  show("app-status", "Connecting…");
  let auth;
  try {
    auth = await signIn(tokens);
  } catch (e) {
    if (e === ERR_INVALID_AUTH) tokens.save(null); // (signed out in HA meanwhile)
    if (e === ERR_HASS_HOST_REQUIRED || e === ERR_INVALID_AUTH) return askAddress();
    return show("app-status", "Couldn't sign in to Home Assistant.");
  }
  // back from HA's login page: its code out of the address
  if (params.has("auth_callback")) history.replaceState(null, "", location.pathname);
  // HA's own pages (a blueprint's import) open in HA, beside the app
  setHost({ openHaPage: (path) => window.open(new URL(path, auth.data.hassUrl).href, "_blank", "noopener") });

  const el = document.createElement("room-tiles-panel") as HTMLElement & { hass?: HomeAssistant; narrow?: boolean };
  el.narrow = window.matchMedia("(max-width: 870px)").matches;
  try {
    await connectHass(auth, (hass) => (el.hass = hass));
  } catch (e) {
    if (e === ERR_INVALID_AUTH) {
      tokens.save(null);
      return askAddress();
    }
    return show("app-status", "Couldn't connect to Home Assistant.");
  }
  document.getElementById("app-root")!.append(el);
  show("app-root");
}

void main();
