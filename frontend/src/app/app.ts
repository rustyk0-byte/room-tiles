// The Room Tiles app's page: the dashboard with a Home Assistant connection
// of its own (host/ha-direct.ts), on a page with no HA around it. One page
// for the browser (browser.ts) and the phone apps (app/src/main.ts); each
// brings its platform: where the sign-in is kept, how HA's login page is
// shown, how a page of HA opens beside the app. The page's own screens (HA's
// address, signing in, the demo) are in the device's language - the
// dashboard then follows HA's, as everywhere.

import "../room-tiles-panel";
import { ERR_INVALID_AUTH, type Auth } from "home-assistant-js-websocket";
import { demoHass, loadDemoHome, moveTimes } from "../host/demo-hass";
import { connectHass, savedAuth, signOut, type Connected, type TokenStore } from "../host/ha-direct";
import { setHost } from "../host/host";
import { defineIcons } from "../host/icons";
import { baseLanguage, loadLanguage, setLanguage, t } from "../i18n";
import type { HomeAssistant } from "../types";

export interface AppPlatform {
  tokens: TokenStore;
  /** HA's login page for the HA at hassUrl, and back: the sign-in (null: the
   *  user left it). A browser page goes to HA and comes back as a new page
   *  instead (returning). */
  login(hassUrl: string): Promise<Auth | null>;
  /** the page was opened by HA's login page coming back: that sign-in */
  returning?(): Promise<Auth | null>;
  /** a web address outside the app (HA's own pages) */
  openExternal(url: string): void;
  /** the demo home beside the page (its data/ and static/), if the app has one */
  demo?: string;
}

type Panel = HTMLElement & { hass?: HomeAssistant; narrow?: boolean };

/** HA's address as typed: a scheme added when there's none, no trailing slash. */
export function cleanAddress(typed: string): string {
  const s = typed.trim().replace(/\/+$/, "");
  return /^https?:\/\//i.test(s) ? s : `http://${s}`;
}

export async function startApp(platform: AppPlatform, icons: Record<string, string>): Promise<void> {
  defineIcons(icons);
  // (the device's language for the page's own screens)
  await loadLanguage(baseLanguage(navigator.language));
  setLanguage(navigator.language);
  for (const el of document.querySelectorAll<HTMLElement>("[data-t]")) el.textContent = t(el.dataset.t!);

  const status = document.getElementById("app-status")!;
  const statusText = status.querySelector<HTMLElement>(".text")!;
  const retry = status.querySelector<HTMLButtonElement>("button")!;
  const form = document.getElementById("app-connect") as HTMLFormElement;
  const input = form.querySelector("input")!;
  const problem = form.querySelector<HTMLElement>(".problem")!;
  const demoButton = form.querySelector<HTMLButtonElement>(".demo")!;
  const root = document.getElementById("app-root")!;
  let panel: Panel | undefined;
  let connected: Connected | undefined;

  const show = (id: "app-status" | "app-connect" | "app-root") => {
    for (const el of document.querySelectorAll<HTMLElement>("[data-screen]")) el.hidden = el.id !== id;
  };
  const say = (text: string, again?: () => void) => {
    statusText.textContent = text;
    retry.hidden = !again;
    retry.onclick = again ?? null;
    show("app-status");
  };
  const unmount = () => {
    connected?.close();
    connected = undefined;
    panel?.remove();
    panel = undefined;
  };
  const mount = (): Panel => {
    unmount();
    panel = document.createElement("room-tiles-panel") as Panel;
    panel.narrow = window.matchMedia("(max-width: 870px)").matches;
    return panel;
  };

  /** HA's address (the first time, or after signing out). */
  const ask = (why = "") => {
    unmount();
    problem.textContent = why;
    demoButton.hidden = !platform.demo;
    show("app-connect");
    input.focus();
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    const url = cleanAddress(input.value);
    say(t("app.signing_in"));
    void platform
      .login(url)
      .then((auth) => (auth ? open(auth) : ask()))
      .catch(() => ask(t("app.not_reached")));
  };
  demoButton.onclick = () => void openDemo();

  /** The dashboard on the HA signed in to. */
  const open = async (auth: Auth): Promise<void> => {
    say(t("panel.connecting"));
    const ha = auth.data.hassUrl;
    setHost({
      staticBase: `${ha}/room_tiles_frontend`, // (the integration's pictures, as HA serves them)
      openHaPage: (path) => platform.openExternal(new URL(path, ha).href),
      menu: () => [{ icon: "mdi:logout", label: t("app.sign_out"), run: () => void leave(auth) }],
    });
    const el = mount();
    try {
      connected = await connectHass(auth, (hass) => (el.hass = hass));
    } catch (e) {
      if (e === ERR_INVALID_AUTH) {
        platform.tokens.save(null); // (signed out in HA meanwhile)
        return ask(t("app.signed_out"));
      }
      return say(t("app.not_connected"), () => void open(auth));
    }
    root.append(el);
    show("app-root");
  };

  const leave = async (auth: Auth): Promise<void> => {
    unmount();
    await signOut(auth, platform.tokens);
    ask();
  };

  /** The made-up home (nothing in it is saved). */
  const openDemo = async (): Promise<void> => {
    say(t("panel.connecting"));
    const base = platform.demo!;
    setHost({
      staticBase: `${base}static`,
      menu: () => [{ icon: "mdi:exit-to-app", label: t("app.leave_demo"), run: () => ask() }],
    });
    try {
      const data = await loadDemoHome(`${base}data/`);
      moveTimes(data.states, data.meta.made);
      try {
        if (data.meta.start) localStorage.setItem("room-tiles:area", data.meta.start); // (the demo's own first room)
      } catch {
        /* private mode etc.: the first room */
      }
      const el = mount();
      el.hass = demoHass(data, { change: (hass) => (el.hass = hass), unsaved: () => {} });
      root.append(el);
      show("app-root");
    } catch {
      ask();
    }
  };

  say(t("panel.connecting"));
  const auth = (await platform.returning?.().catch(() => null)) ?? (await savedAuth(platform.tokens));
  if (auth) await open(auth);
  else ask();
}
