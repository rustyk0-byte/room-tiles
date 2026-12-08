import { describe, expect, it, vi } from "vitest";
import { googleSource, type GooglePlugin } from "./google-source";
import type { GoogleHome } from "../host/google-home";
import type { HomeAssistant } from "../types";

const HOME: GoogleHome = {
  structure: { id: "s", name: "Home" },
  rooms: [{ id: "r", name: "Office" }],
  devices: [{ id: "l", name: "Desk Lamp", roomId: "r", type: "OnOffLight", traits: { onOff: { on: false } } }],
};

/** The native plugin as the page sees it, with a way to fire its events. */
function fakePlugin(home: GoogleHome = HOME) {
  const listeners: Record<string, Set<(x?: any) => void>> = { change: new Set(), home: new Set() };
  const plugin = {
    available: async () => ({ available: true }),
    state: async () => ({ granted: true }),
    setUp: async () => ({ granted: true }),
    read: async () => structuredClone(home),
    watch: async () => {},
    stop: async () => {},
    command: vi.fn(async () => {}),
    addListener: async (event: string, cb: (x?: any) => void) => {
      listeners[event].add(cb);
      return { remove: async () => void listeners[event].delete(cb) };
    },
  } as unknown as GooglePlugin;
  return { plugin, fire: (event: string, x?: unknown) => listeners[event].forEach((cb) => cb(x)), listeners };
}

describe("a Google home in the app", () => {
  it("rooms or devices added / removed: the home opens again, once Google's burst of updates settles", async () => {
    vi.useFakeTimers();
    try {
      const { plugin, fire, listeners } = fakePlugin();
      const reopen = vi.fn();
      const home = await googleSource(plugin, "static").connect(() => {}, reopen);
      await vi.advanceTimersByTimeAsync(0);
      fire("home");
      await vi.advanceTimersByTimeAsync(1000);
      fire("home"); // (another update right after)
      await vi.advanceTimersByTimeAsync(1999);
      expect(reopen).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(reopen).toHaveBeenCalledTimes(1);
      // closed: no more reopening
      home.close();
      await vi.advanceTimersByTimeAsync(0);
      expect(listeners.home.size).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

const LIGHTS: GoogleHome = {
  ...HOME,
  devices: [
    { id: "l", name: "Desk Lamp", roomId: "r", type: "OnOffLight", traits: { onOff: { on: false } } },
    { id: "c", name: "Ceiling", roomId: "r", type: "OnOffLight", traits: { onOff: { on: false } } },
    { id: "g", name: "Office Lights", roomId: "r", type: "OnOffLight", traits: { onOff: { on: false } } },
  ],
};

describe("a Google home's area lights", () => {
  it("a light group chosen for the lights button: kept on this device, the button switches just it", async () => {
    localStorage.clear();
    const { plugin } = fakePlugin(LIGHTS);
    let hass: HomeAssistant | undefined;
    const home = await googleSource(plugin, "static").connect((h) => (hass = h));
    const feeds: any[] = [];
    await hass!.connection!.subscribeMessage((m: any) => feeds.push(m), { type: "room_tiles/subscribe" });
    await new Promise((r) => setTimeout(r, 0));
    // at first: every light in the room
    expect(feeds.at(-1).data.area_lights.r).toEqual(["light.ceiling", "light.desk_lamp", "light.office_lights"]);

    await hass!.callService("room_tiles", "set_area_lights", { area: "r", entity: "light.office_lights", exclude: [] });
    expect(feeds.at(-1).data.area_lights.r).toEqual(["light.office_lights"]);
    expect(feeds.at(-1).data.areas[0].lights).toBe("light.office_lights");

    await hass!.callService("room_tiles", "area_lights", { area: "r", action: "toggle" });
    expect(plugin.command).toHaveBeenCalledTimes(1);
    expect(plugin.command).toHaveBeenCalledWith({ device: "g", cmd: expect.objectContaining({ trait: "onOff", on: true }) });
    home.close();

    // opened again (or the app restarted): the choice stays
    let again: HomeAssistant | undefined;
    const home2 = await googleSource(plugin, "static").connect((h) => (again = h));
    const feeds2: any[] = [];
    await again!.connection!.subscribeMessage((m: any) => feeds2.push(m), { type: "room_tiles/subscribe" });
    await new Promise((r) => setTimeout(r, 0));
    expect(feeds2.at(-1).data.area_lights.r).toEqual(["light.office_lights"]);

    // "None": no lights button
    await again!.callService("room_tiles", "set_area_lights", { area: "r", entity: "", exclude: [] });
    await again!.callService("room_tiles", "set_area_light_entity", { area: "r", enabled: false });
    expect(feeds2.at(-1).data.area_lights.r).toEqual([]);
    home2.close();
  });
});

