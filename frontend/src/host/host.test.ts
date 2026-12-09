import { afterEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { IN_HA, haTooOld, homeKey, host, setHost } from "./host";
import { demoHass, type DemoData } from "./demo-hass";
import type { HassEntity } from "../types";

// The dashboard runs inside HA's page, the demo's and (later) the apps': it
// talks to HA only through `hass`, and to HA's *page* only through host.ts.
const SRC = join(__dirname, "..");
const PAGE_ONLY = [
  /hass-more-info/, // HA's details dialog
  /dispatchEvent\(new CustomEvent\("location-changed"/, // HA's own navigation
  /history\.pushState\(/, // a new page in HA
];
// `hass` as the dashboard knows it (types.ts HomeAssistant) - never cast to reach more of HA's
const HASS_CAST = /hass\)? as (unknown|\{)/;

/** The dashboard's code (and the app page's) - every folder but host/ itself. */
function sources(dir = SRC, prefix = ""): { file: string; text: string }[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((f) =>
    f.isDirectory()
      ? f.name === "host" || f.name === "langs"
        ? []
        : sources(join(dir, f.name), `${prefix}${f.name}/`)
      : f.name.endsWith(".ts") && !f.name.endsWith(".test.ts")
        ? [{ file: prefix + f.name, text: readFileSync(join(dir, f.name), "utf8") }]
        : [],
  );
}

describe("each home's own settings on this device", () => {
  afterEach(() => setHost(IN_HA));
  it("Home Assistant: the keys as they always were; another home: its own", () => {
    expect(homeKey("room-tiles:area")).toBe("room-tiles:area");
    setHost({ homeKey: "google:s1" });
    expect(homeKey("room-tiles:area")).toBe("room-tiles:area@google:s1");
  });
});

describe("the dashboard and the page it runs in", () => {
  it("only host/ talks to HA's page", () => {
    const found: string[] = [];
    for (const { file, text } of sources())
      text.split("\n").forEach((line, i) => {
        if (PAGE_ONLY.some((re) => re.test(line))) found.push(`${file}:${i + 1}: ${line.trim()}`);
      });
    expect(found).toEqual([]);
  });

  it("hass is never cast to reach more of HA than types.ts names", () => {
    const found: string[] = [];
    for (const { file, text } of sources())
      text.split("\n").forEach((line, i) => {
        if (HASS_CAST.test(line)) found.push(`${file}:${i + 1}: ${line.trim()}`);
      });
    expect(found).toEqual([]);
  });
});

describe("host", () => {
  afterEach(() => setHost(IN_HA));

  it("is Home Assistant's page unless told otherwise", () => {
    expect(host()).toBe(IN_HA);
    expect(host().codeFromHa).toBe(true);
    setHost({});
    expect(host().moreInfo).toBeUndefined();
    expect(host().codeFromHa).toBeFalsy();
  });

  it("inside HA: the details dialog is HA's (an event HA's page answers)", () => {
    const el = document.createElement("div");
    document.body.append(el);
    const seen = vi.fn();
    document.body.addEventListener("hass-more-info", (e) => seen((e as CustomEvent).detail));
    IN_HA.moreInfo!(el, "light.lamp");
    expect(seen).toHaveBeenCalledWith({ entityId: "light.lamp" });
    el.remove();
  });

  it("inside HA: HA's pages open in HA's own navigation", () => {
    const changed = vi.fn();
    window.addEventListener("location-changed", changed);
    IN_HA.openHaPage!("/config/blueprint/dashboard");
    expect(location.pathname).toBe("/config/blueprint/dashboard");
    expect(changed).toHaveBeenCalledTimes(1);
    window.removeEventListener("location-changed", changed);
  });
});

describe("the demo's HA", () => {
  const lamp: HassEntity = { entity_id: "light.lamp", state: "off", attributes: { brightness: null } };
  const home = (): DemoData => ({
    feed: { type: "full", schema: 1, data: { areas: [{ id: "living_room", name: "Living Room" }] } as never },
    states: { "light.lamp": lamp },
    entities: {},
    devices: {},
    meta: { made: new Date().toISOString() },
  });

  it("a tap changes the home, and the dashboard gets the new states", async () => {
    const change = vi.fn();
    const hass = demoHass(home(), { change, unsaved: vi.fn() });
    await hass.callService("light", "turn_on", { entity_id: "light.lamp", brightness_pct: 50 });
    const next = change.mock.calls[0][0];
    expect(next.states["light.lamp"].state).toBe("on");
    expect(next.states["light.lamp"].attributes.brightness).toBe(128);
    expect(hass.areas).toEqual({ living_room: { area_id: "living_room", name: "Living Room" } });
  });

  it("Room Tiles' own edits aren't saved, and the page hears so", async () => {
    const unsaved = vi.fn();
    const hass = demoHass(home(), { change: vi.fn(), unsaved });
    await hass.callService("room_tiles", "set_area", { area: "living_room" });
    expect(unsaved).toHaveBeenCalledTimes(1);
  });

  it("the feed comes when the dashboard subscribes", async () => {
    const data = home();
    const hass = demoHass(data, { change: vi.fn(), unsaved: vi.fn() });
    const got = await new Promise((resolve) => void hass.connection.subscribeMessage(resolve, { type: "room_tiles/subscribe" }));
    expect(got).toBe(data.feed);
  });
});

describe("Room Tiles in HA too old for an app", () => {
  afterEach(() => setHost(IN_HA));

  it("inside HA: never (the integration serves its own code)", () => {
    expect(haTooOld({ version: "0.0.1" })).toBe(false);
  });

  it("an app: compares numbers, not text; a source checkout passes", () => {
    setHost({ needsRoomTiles: "0.1.14" });
    expect(haTooOld({ version: "0.1.13" })).toBe(true);
    expect(haTooOld({ version: "0.1.9" })).toBe(true); // (as text "0.1.9" > "0.1.14")
    expect(haTooOld({ version: "0.1.14" })).toBe(false);
    expect(haTooOld({ version: "0.2" })).toBe(false);
    expect(haTooOld({ version: "1.0.0" })).toBe(false);
    expect(haTooOld({})).toBe(true); // (older than versions in the feed)
    expect(haTooOld({ version: "0.1.13", dev_build: true })).toBe(false);
  });
});
