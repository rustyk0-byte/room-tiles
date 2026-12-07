import { describe, expect, it, vi } from "vitest";
import { HOLD_MS, commandsFor, entityIds, fakeGoogle, googleHass, stateOf, type GoogleBridge, type GoogleDevice, type GoogleHome } from "./google-home";
import type { HomeAssistant } from "../types";

const dev = (d: Partial<GoogleDevice> & Pick<GoogleDevice, "type" | "traits">): GoogleDevice => ({ id: "d1", name: "Main Light", ...d });

const HOME: GoogleHome = {
  structure: { id: "s", name: "Home" },
  rooms: [{ id: "r1", name: "Office" }],
  devices: [
    dev({ id: "l", name: "Main Light", roomId: "r1", type: "ExtendedColorLight", traits: { onOff: { on: false }, level: { level: 254 }, color: { mode: "ct", mireds: 370, minMireds: 153, maxMireds: 500, hue: 0, saturation: 0 } } }),
    dev({ id: "f", name: "Fan", roomId: "r1", type: "Fan", traits: { onOff: { on: false }, fan: { percent: 0, speeds: 3 } } }),
    dev({ id: "c", name: "Blinds", roomId: "r1", type: "WindowCovering", traits: { covering: { lift100ths: 10000 } } }),
    dev({ id: "k", name: "Front Door", type: "DoorLock", traits: { lock: { state: "locked" } } }),
    dev({ id: "t", name: "Thermostat", type: "Thermostat", traits: { thermostat: { mode: "heat", current: 2050, heat: 2100, cool: 2500 } } }),
    dev({ id: "x", name: "Camera", type: "Camera", traits: {} }),
  ],
};

describe("A Google home as HA", () => {
  it("names entities like HA, one id each, and leaves out what Room Tiles doesn't show", () => {
    const ids = entityIds([...HOME.devices, dev({ id: "l2", name: "Main Light", type: "OnOffLight", traits: {} })]);
    expect(ids.get("l")).toBe("light.main_light");
    expect(ids.get("l2")).toBe("light.main_light_2");
    expect(ids.get("c")).toBe("cover.blinds");
    expect(ids.has("x")).toBe(false);
  });

  it("Matter's units in HA's: brightness, Kelvin, hue, cover open %, °F", () => {
    const on = { ...HOME.devices[0], traits: { ...HOME.devices[0].traits, onOff: { on: true }, level: { level: 127 } } };
    const s = stateOf(on, "light.main_light", false);
    expect(s.state).toBe("on");
    expect(s.attributes.brightness).toBe(128);
    expect(s.attributes.color_temp_kelvin).toBe(2703);
    expect(s.attributes.min_color_temp_kelvin).toBe(2000);
    expect(s.attributes.max_color_temp_kelvin).toBe(6536);
    expect(s.attributes.supported_color_modes).toEqual(["hs", "color_temp"]);
    expect(stateOf(HOME.devices[2], "cover.blinds", false)).toMatchObject({ state: "closed", attributes: { current_position: 0 } });
    expect(stateOf(HOME.devices[4], "climate.t", true).attributes).toMatchObject({ current_temperature: 69, temperature: 70 });
    expect(stateOf(HOME.devices[4], "climate.t", false).attributes).toMatchObject({ current_temperature: 20.5, temperature: 21 });
    expect(stateOf({ ...HOME.devices[3], online: false }, "lock.front_door", false).state).toBe("unavailable");
  });

  it("HA's actions as Matter commands", () => {
    const [l, f, c, k, t] = HOME.devices;
    expect(commandsFor(l, "light", "turn_on", { brightness_pct: 50, color_temp_kelvin: 2700 }, false)).toEqual([
      { trait: "onOff", on: true },
      { trait: "level", level: 127 },
      { trait: "color", mireds: 370 },
    ]);
    expect(commandsFor(l, "light", "toggle", {}, false)).toEqual([{ trait: "onOff", on: true }]);
    expect(commandsFor(f, "fan", "set_percentage", { percentage: 66 }, false)).toEqual([{ trait: "onOff", on: true }, { trait: "fan", percent: 66 }]);
    expect(commandsFor(c, "cover", "set_cover_position", { position: 30 }, false)).toEqual([{ trait: "covering", lift100ths: 7000 }]);
    expect(commandsFor(k, "lock", "unlock", {}, false)).toEqual([{ trait: "lock", locked: false }]);
    expect(commandsFor(t, "climate", "set_temperature", { temperature: 72 }, true)).toEqual([{ trait: "thermostat", heat: 2222 }]);
    expect(commandsFor(l, "cover", "open_cover", {}, false)).toEqual([]); // (not its kind)
  });

  it("a tap goes to the device, and its change comes back as new states", async () => {
    const google = fakeGoogle(HOME);
    let last: HomeAssistant | undefined;
    const { hass } = await googleHass(google, { feed: () => ({ type: "full", schema: 1, data: {} }) as any, change: (h) => (last = h) });
    expect(hass.areas!.r1.name).toBe("Office");
    expect(hass.devices!.l.area_id).toBe("r1");
    expect(hass.states["light.main_light"].state).toBe("off");
    await hass.callService("light", "turn_on", { brightness_pct: 100 }, { entity_id: "light.main_light" });
    expect(google.devices.get("l")!.traits.onOff!.on).toBe(true);
    expect(last!.states["light.main_light"]).toMatchObject({ state: "on", attributes: { brightness: 255 } });
    await hass.callService("cover", "open_cover", { entity_id: ["cover.blinds"] });
    expect(last!.states["cover.blinds"].state).toBe("open");
  });

  it("a tap shows at once and holds until the device reports it (a slow cloud device)", async () => {
    vi.useFakeTimers();
    try {
      // (Google takes the command, but the device's report comes much later)
      const google = fakeGoogle(HOME);
      let report: (d: GoogleDevice) => void = () => {};
      const slow: GoogleBridge = { home: () => google.home(), onChange: (cb) => ((report = cb), () => {}), command: async () => {} };
      let last: HomeAssistant | undefined;
      const { hass } = await googleHass(slow, { feed: () => ({ type: "full", schema: 1, data: {} }) as any, change: (h) => (last = h) });
      const call = hass.callService("light", "turn_on", {}, { entity_id: "light.main_light" });
      expect(last!.states["light.main_light"].state).toBe("on"); // (before Google answers)
      await call;
      const light = HOME.devices[0];
      report(light); // an old report: still shown on
      expect(last!.states["light.main_light"].state).toBe("on");
      report({ ...light, traits: { ...light.traits, onOff: { on: true } } }); // the device reports it
      report(light); // later changes show as they come
      expect(last!.states["light.main_light"].state).toBe("off");
      // no report at all: the device's own state after HOLD_MS
      await hass.callService("light", "turn_on", {}, { entity_id: "light.main_light" });
      expect(last!.states["light.main_light"].state).toBe("on");
      vi.advanceTimersByTime(HOLD_MS);
      expect(last!.states["light.main_light"].state).toBe("off");
      // a failed command: back at once
      slow.command = async () => { throw new Error("offline"); };
      await expect(hass.callService("light", "turn_on", {}, { entity_id: "light.main_light" })).rejects.toThrow();
      expect(last!.states["light.main_light"].state).toBe("off");
    } finally {
      vi.useRealTimers();
    }
  });
});
