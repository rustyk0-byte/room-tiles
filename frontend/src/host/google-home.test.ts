import { describe, expect, it, vi } from "vitest";
import { ApplianceMemory, applianceStates, commandsFor, entityIds, fakeGoogle, googleHass, stateOf, type GoogleDevice, type GoogleHome } from "./google-home";
import type { HomeAssistant } from "../types";
import { inferKind } from "../core/kinds";
import { parseUnits } from "../appliance";
import { localTile } from "../words";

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

  it("ids given earlier stay (a renamed device) - only if still an id of the device's kind (they come from a file)", () => {
    const known = new Map([["l", "light.old_name"], ["k", "light.porch"], ["f", "fan.__proto__x"], ["c", "__proto__"]]);
    const ids = entityIds(HOME.devices, known);
    expect(ids.get("l")).toBe("light.old_name");
    expect(ids.get("k")).toBe("lock.front_door"); // (a lock never passes for a light)
    expect(ids.get("f")).toBe("fan.__proto__x");
    expect(ids.get("c")).toBe("cover.blinds");
  });

  it("a washer / dryer / dishwasher: its status as a sensor (not a tile), for an appliance set up on it", () => {
    const st = stateOf(dev({ id: "w", name: "Washer", type: "LaundryWasher", traits: { operational: { state: "running", phases: ["Wash", "Rinse"], phase: 1, countdown: 1790 } } }), "sensor.washer", false, 0);
    expect(st.state).toBe("running");
    expect(st.attributes).toMatchObject({ machine: "washer", step: "Rinse", ends: new Date(1790_000).toISOString() });
    expect(inferKind("sensor.washer", st.attributes)).toBeUndefined();
    const idle = stateOf(dev({ id: "w", name: "Washer", type: "LaundryWasher", traits: { operational: { state: "stopped", phases: ["off"], phase: 0 } } }), "sensor.washer", false, 0);
    // a state Google doesn't name (a GE washer mid-wash): the cycle shows it's running
    for (const state of ["other", "none"] as const) {
      const mid = stateOf(dev({ id: "w", name: "Washer", type: "LaundryWasher", traits: { onOff: { on: true }, operational: { state, phases: ["washing"], phase: 0, countdown: 1020 } } }), "sensor.washer", false, 0);
      expect(mid.state).toBe("running");
      const off = stateOf(dev({ id: "w", name: "Washer", type: "LaundryWasher", traits: { operational: { state, phases: ["off"], phase: 0 } } }), "sensor.washer", false, 0);
      expect(off.state).toBe("unknown");
    }
    expect(idle.attributes.step).toBeUndefined();
    expect(entityIds([dev({ id: "w", name: "Washer", type: "LaundryWasher", traits: {} })]).get("w")).toBe("sensor.washer");
  });

  it("an appliance set up: its tile with what each machine does now (live: no Done / Waiting)", () => {
    const unit = (id: string, appliance: "washer" | "dryer", status: string) =>
      ({ id, label: appliance === "washer" ? "Washer" : "Dryer", appliance, preset: `matter_${appliance}`, status, time: null, door: null, door_clears: true, finished: "done" as const, clear: [], drawer: false, overrides: {} });
    const laundry = { id: "laundry", name: "Laundry", units: [unit("dryer", "dryer", "sensor.dryer"), unit("washer", "washer", "sensor.washer")] };
    const machine = (state: string, attributes: Record<string, unknown> = {}) => ({ entity_id: "", state, attributes });
    const now = 1_000_000;
    let out = applianceStates([laundry], { "sensor.dryer": machine("stopped"), "sensor.washer": machine("running", { step: "Rinse", ends: new Date(now + 1790_000).toISOString() }) }, now);
    const st = out["sensor.room_tiles_laundry"];
    expect(st.state).toBe("active");
    expect(st.attributes).toMatchObject({ appliance: "laundry", friendly_name: "Laundry" });
    expect(inferKind("sensor.room_tiles_laundry", st.attributes)).toBe("appliance");
    expect(parseUnits(localTile(st.attributes))).toEqual([
      { label: "Dryer", state: "idle", status: "", base: "shirt", time: "" },
      { label: "Washer", state: "washing", status: "Rinse", base: "shirt", time: "~30m" },
    ]);
    out = applianceStates([laundry], { "sensor.dryer": machine("paused"), "sensor.washer": machine("error") }, now);
    expect(parseUnits(localTile(out["sensor.room_tiles_laundry"].attributes)).map((u) => [u.state, u.status])).toEqual([["paused", "Paused"], ["error", "Error"]]);
    // (no step name: "Running"; every machine gone from the home: unavailable)
    out = applianceStates([laundry], { "sensor.dryer": machine("running"), "sensor.washer": machine("unavailable") }, now);
    expect(parseUnits(localTile(out["sensor.room_tiles_laundry"].attributes))[0]).toMatchObject({ state: "drying", status: "Running" });
    expect(applianceStates([laundry], {}, now)["sensor.room_tiles_laundry"].state).toBe("unavailable");
  });

  it("with memory (the app's, as Home Assistant's): a finished wash waits for the dryer - its start, a tap, or the next cycle empties it; kept between starts", () => {
    const unit = (id: string, appliance: "washer" | "dryer" | "dishwasher", status: string, finished: "done" | "waiting" | "idle", clear: string[] = []) =>
      ({ id, label: id, appliance, preset: `matter_${appliance}`, status, time: null, door: null, door_clears: true, finished, clear, drawer: false, overrides: {} });
    const laundry = { id: "laundry", name: "Laundry", units: [unit("dryer", "dryer", "sensor.dryer", "done"), unit("washer", "washer", "sensor.washer", "waiting", ["unit:dryer"])] };
    const dish = { id: "dishwasher", name: "Dishwasher", units: [unit("dishwasher", "dishwasher", "sensor.dishwasher", "done")] };
    const m = (state: string) => ({ entity_id: "", state, attributes: {} });
    let kept: Record<string, unknown> = {};
    const store = { load: () => structuredClone(kept) as never, save: (x: Record<string, unknown>) => void (kept = structuredClone(x)) };
    const phases = (mem: ApplianceMemory, st: Record<string, ReturnType<typeof m>>) => {
      const out = applianceStates([laundry, dish], st, 0, mem);
      return [...out["sensor.room_tiles_laundry"].attributes.units, ...out["sensor.room_tiles_dishwasher"].attributes.units].map((u: { phase: string }) => u.phase);
    };
    let mem = new ApplianceMemory(store);
    expect(phases(mem, { "sensor.dryer": m("stopped"), "sensor.washer": m("running"), "sensor.dishwasher": m("running") })).toEqual(["idle", "washing", "washing"]);
    expect(phases(mem, { "sensor.dryer": m("stopped"), "sensor.washer": m("stopped"), "sensor.dishwasher": m("stopped") })).toEqual(["idle", "waiting", "done"]);
    // (a re-read keeps it; the dryer starting empties the washer)
    expect(phases(mem, { "sensor.dryer": m("stopped"), "sensor.washer": m("stopped"), "sensor.dishwasher": m("stopped") })).toEqual(["idle", "waiting", "done"]);
    expect(phases(mem, { "sensor.dryer": m("running"), "sensor.washer": m("stopped"), "sensor.dishwasher": m("stopped") })).toEqual(["drying", "idle", "done"]);
    // a tap empties the dishwasher
    mem.clear("dishwasher", "dishwasher");
    expect(phases(mem, { "sensor.dryer": m("running"), "sensor.washer": m("stopped"), "sensor.dishwasher": m("stopped") })).toEqual(["drying", "idle", "idle"]);
    // the app closed while the washer ran - opened after it stopped: waiting
    phases(mem, { "sensor.dryer": m("stopped"), "sensor.washer": m("running"), "sensor.dishwasher": m("stopped") });
    mem = new ApplianceMemory(store);
    expect(phases(mem, { "sensor.dryer": m("stopped"), "sensor.washer": m("stopped"), "sensor.dishwasher": m("stopped") })).toEqual(["done", "waiting", "idle"]);
  });

  it("a door sensor (Matter contact or Google's door): HA's door binary_sensor, on = open; never a tile", () => {
    const door = (open?: boolean, type = "ContactSensor"): GoogleDevice => ({ id: "c", name: "Kitchen Door", type, online: true, traits: open === undefined ? {} : { contact: { open } } });
    expect(entityIds([door(true)]).get("c")).toBe("binary_sensor.kitchen_door");
    expect(stateOf(door(true), "binary_sensor.kitchen_door", false)).toMatchObject({ state: "on", attributes: { device_class: "door" } });
    expect(stateOf(door(false, "Door"), "binary_sensor.kitchen_door", false).state).toBe("off");
    expect(stateOf(door(), "binary_sensor.kitchen_door", false).state).toBe("unknown");
    expect(inferKind("binary_sensor.kitchen_door", { device_class: "door" })).toBeUndefined();
    // Google's generic sensor: a door sensor only when it says open / closed (a thermometer isn't one)
    expect(entityIds([door(false, "GenericSensor")]).get("c")).toBe("binary_sensor.kitchen_door");
    expect(entityIds([door(undefined, "GenericSensor")]).get("c")).toBeUndefined();
  });

  it("homeassistant.* never reaches a lock (as in HA): only its own lock / unlock", () => {
    const lock = HOME.devices.find((d) => d.id === "k")!;
    for (const service of ["toggle", "turn_on", "turn_off"]) expect(commandsFor(lock, "homeassistant", service, {}, false)).toEqual([]);
    expect(commandsFor(lock, "lock", "unlock", {}, false)).toEqual([{ trait: "lock", locked: false }]);
    // a lock that wants its PIN: HA's code_format, and the code goes with the unlock only
    const pinLock: GoogleDevice = { ...lock, traits: { lock: { state: "locked", pin: true } } };
    expect(stateOf(pinLock, "lock.front", false).attributes.code_format).toBe(".+");
    expect(stateOf(pinLock, "lock.front", false).attributes.pin_unlock_only).toBe(true);
    expect(stateOf(lock, "lock.front", false).attributes.code_format).toBeUndefined();
    expect(commandsFor(pinLock, "lock", "unlock", { code: "2468" }, false)).toEqual([{ trait: "lock", locked: false, pin: "2468" }]);
    expect(commandsFor(pinLock, "lock", "lock", { code: "2468" }, false)).toEqual([{ trait: "lock", locked: true }]);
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

  it("a scene shared with Google Home (by Home Assistant, Hue...): a Scene tile - one tap turns it on", async () => {
    const scene = dev({ id: "s1", name: "Good Night", roomId: "r1", type: "Scene", traits: {} });
    expect(entityIds([scene]).get("s1")).toBe("scene.good_night");
    expect(inferKind("scene.good_night", stateOf(scene, "scene.good_night", false))).toBe("scene");
    expect(stateOf(scene, "scene.good_night", false).state).toBe("unknown"); // (as HA's: none of its own)
    expect(commandsFor(scene, "scene", "turn_on", {}, false)).toEqual([{ trait: "scene" }]);
    expect(commandsFor(scene, "scene", "turn_off", {}, false)).toEqual([]);
    expect(commandsFor(scene, "homeassistant", "toggle", {}, false)).toEqual([]);
    const google = fakeGoogle({ ...HOME, devices: [scene] });
    const sent = vi.spyOn(google, "command");
    const { hass } = await googleHass(google, { change: () => {} });
    await hass.callService("scene", "turn_on", { entity_id: "scene.good_night" });
    expect(sent).toHaveBeenCalledWith("s1", { trait: "scene" });
  });

  it("a cover that doesn't say where it is (another cloud's) still opens and closes", () => {
    const blinds = dev({ name: "Front Blinds", type: "WindowCovering", traits: { covering: {} } });
    const s = stateOf(blinds, "cover.front_blinds", false);
    expect(s.state).toBe("unknown");
    expect(s.attributes.current_position).toBeUndefined();
    expect(s.attributes.supported_features).toBe(7);
    expect(commandsFor(blinds, "cover", "open_cover", {}, false)).toEqual([{ trait: "covering", lift100ths: 0 }]);
    expect(commandsFor(blinds, "cover", "set_cover_position", { position: 40 }, false)).toEqual([{ trait: "covering", lift100ths: 6000 }]);
  });

  it("a change that comes while the home is still being read is kept (a washer read stopped from Google's cache, running by the time the watch starts)", async () => {
    const google = fakeGoogle(HOME);
    const washer: GoogleDevice = { id: "w", name: "Washer", type: "LaundryWasher", online: true, traits: { operational: { state: "stopped", phases: ["off"], phase: 0 } } };
    let tell: (d: GoogleDevice) => void = () => {};
    const bridge = {
      ...google,
      async home() {
        const h = { ...HOME, devices: [washer] };
        tell({ ...washer, traits: { operational: { state: "running", phases: ["washing"], phase: 0, countdown: 1980 } } });
        return h;
      },
      onChange: (cb: (d: GoogleDevice) => void) => ((tell = cb), () => {}),
    };
    const { hass } = await googleHass(bridge, { change: () => {} });
    expect(hass.states["sensor.washer"].state).toBe("running");
  });

  it("a tap goes to the device, and its change comes back as new states", async () => {
    const google = fakeGoogle(HOME);
    let last: HomeAssistant | undefined;
    const { hass } = await googleHass(google, { change: (h) => (last = h) });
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
