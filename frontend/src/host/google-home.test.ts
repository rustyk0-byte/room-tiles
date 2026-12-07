import { describe, expect, it } from "vitest";
import { commandsFor, entityIds, fakeGoogle, googleHass, stateOf, type GoogleDevice, type GoogleHome } from "./google-home";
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

  it("Google's own covers and scenes (other clouds' devices, e.g. HA through HA Cloud)", () => {
    const blinds = dev({ name: "Front Blinds", type: "WindowCovering", traits: { openClose: { percent: 30 } } });
    expect(stateOf(blinds, "cover.front_blinds", false)).toMatchObject({ state: "open", attributes: { current_position: 30, supported_features: 7 } });
    expect(commandsFor(blinds, "cover", "set_cover_position", { position: 80 }, false)).toEqual([{ trait: "openClose", percent: 80 }]);
    expect(commandsFor(blinds, "cover", "close_cover", {}, false)).toEqual([{ trait: "openClose", percent: 0 }]);
    const garage = dev({ name: "Garage", type: "WindowCovering", traits: { openClose: { percent: 0, discrete: true } } });
    expect(stateOf(garage, "cover.garage", false)).toMatchObject({ state: "closed", attributes: { supported_features: 3 } }); // (no roller)
    const scene = dev({ name: "Movie Time", type: "Scene", traits: { scene: {} } });
    expect(entityIds([scene]).get("d1")).toBe("scene.movie_time");
    expect(commandsFor(scene, "scene", "turn_on", {}, false)).toEqual([{ trait: "scene" }]);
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
});
