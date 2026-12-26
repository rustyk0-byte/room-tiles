import { describe, expect, it } from "vitest";
import {
  FAN_MAX_SPEEDS,
  FAN_SPEEDS,
  applianceIcon,
  fanSpeeds,
  climateBand,
  climateTone,
  rollerCall,
  rollerRow,
  rollerSpec,
  SWITCH_WORD,
  switchCall,
  switchTrack,
  switchWordSize,
  switchWordText,
  tileIcon,
  vacuumIcon,
} from "./rules";
import type { HomeAssistant } from "./types";

const hass = (manufacturer: string | null) =>
  ({
    states: {},
    entities: { "vacuum.robot": { entity_id: "vacuum.robot", device_id: "d1" } },
    devices: { d1: { manufacturer } },
  }) as unknown as HomeAssistant;

describe("vacuum icon", () => {
  it("Matic's own icon only for Matic robots; every other brand (or none known) the generic robot", () => {
    expect(vacuumIcon(hass("Matic Robots, Inc"), "vacuum.robot")).toBe("icon_matic");
    expect(vacuumIcon(hass("Roborock"), "vacuum.robot")).toBe("icon_robot_vacuum");
    expect(vacuumIcon(hass("Automatic Co"), "vacuum.robot")).toBe("icon_robot_vacuum");
    expect(vacuumIcon(hass(null), "vacuum.robot")).toBe("icon_robot_vacuum");
    expect(vacuumIcon(undefined, "vacuum.other")).toBe("icon_robot_vacuum");
    expect(tileIcon("vacuum", "vacuum.robot", hass("Matic Robots, Inc"))).toBe("icon_matic");
    expect(tileIcon("vacuum")).toBe("icon_robot_vacuum");
    // a tile sensor naming its vacuum
    const h = hass("Matic Robots, Inc") as unknown as { states: Record<string, unknown> };
    h.states["sensor.matic_tile"] = { entity_id: "sensor.matic_tile", state: "docked", attributes: { vacuum: "vacuum.robot" } };
    expect(vacuumIcon(h as unknown as HomeAssistant, "sensor.matic_tile")).toBe("icon_matic");
  });
});


describe("water tiles (Room Tiles pool / spa sensors)", () => {
  const st = (attrs: Record<string, unknown>, state = "idle") => ({ entity_id: "sensor.x", state, attributes: attrs });
  it("the Spa tile's switch = spa on (its heater per its setting); Pool and combined = the pool / pump, never a heater", async () => {
    const { switchCall, switchOn, rollerCall } = await import("./rules");
    const spa = st({ pool: "pool", body: "spa", active: false, has_heater: true, can_turn_on: true, tile: "Spa|96|Off|standby|100|off" }, "standby");
    expect(switchOn("water", spa)).toBe(false);
    expect(switchCall("water", "sensor.room_tiles_pool_spa", true, spa)).toEqual({
      domain: "room_tiles",
      service: "pool_set_on",
      data: { entity: "sensor.room_tiles_pool_spa", on: true },
    });
    // the pool heating: its switch shows the POOL (pump) on, and turns the pump off - not the heater
    const pool = st({ pool: "pool", body: "pool", active: true, has_heater: true, can_turn_on: true, tile: "Pool|79|Heating|heating|85|on" }, "heating");
    expect(switchOn("water", pool)).toBe(true);
    expect(switchCall("water", "sensor.room_tiles_pool_pool", false, pool)?.service).toBe("pool_set_on");
    // pump off with the heater on: the switch shows off (the pump), not the heater
    const waiting = st({ pool: "pool", body: "pool", active: true, has_heater: true, can_turn_on: true, tile: "Pool|79|Waiting for pump|pump_off|85|on" }, "pump_off");
    expect(switchOn("water", waiting)).toBe(false);
    // the combined tile: the active body on / off, never a heater
    const both = st({ pool: "pool", body: "spa", mode: "spa", active: true, has_heater: true, can_turn_on: true, tile: "Spa|99|Idle|idle|100|off" });
    expect(switchCall("water", "sensor.room_tiles_pool", false, both)?.service).toBe("pool_set_on");
    expect(rollerCall("water", "sensor.room_tiles_pool", 4)).toEqual({
      domain: "room_tiles",
      service: "pool_set_target",
      data: { entity: "sensor.room_tiles_pool", temperature: 100 },
    });
    // a hand-made tile sensor stays read-only
    expect(switchCall("water", "sensor.pool_spa_tile", true, st({ tile: "Pool|79|x|idle|85|off" }))).toBeUndefined();
  });

  it("bodies without a heater or a pump: the tile offers only what's there", async () => {
    const { switchCall, switchTrack, rollerSpec, waterSwitch } = await import("./rules");
    // a pool with a heater but no pump to switch: no switch at all (never the heater)
    const heaterOnly = st({ pool: "p", body: "pool", active: true, has_heater: true, can_turn_on: false, tile: "Pool|80|Idle|idle|85|on" }, "idle");
    expect(waterSwitch(heaterOnly)).toBeUndefined();
    expect(rollerSpec("water", heaterOnly)).toBeDefined(); // the target can still be set
    // a pool with a pump, no heater: switch = the pump, no roller
    const pumpOnly = st({ pool: "p", body: "pool", active: true, has_heater: false, can_turn_on: true, tile: "Pool|78|Pump on|on||off" }, "on");
    expect(waterSwitch(pumpOnly)).toBe("body");
    expect(switchCall("water", "sensor.p", false, pumpOnly)?.service).toBe("pool_set_on");
    expect(rollerSpec("water", pumpOnly)).toBeUndefined();
    // neither: no switch, no roller - just the temperature
    const bare = st({ pool: "p", body: "pool", active: true, has_heater: false, can_turn_on: false, tile: "Pool|78||on||off" }, "on");
    expect(waterSwitch(bare)).toBeUndefined();
    expect(switchTrack("water", bare)).toBeUndefined();
    expect(switchCall("water", "sensor.p", true, bare)).toBeUndefined();
    // a spa with a heater, no pump: its switch falls back to the heater
    const spaHeater = st({ pool: "p", body: "spa", active: true, has_heater: true, can_turn_on: false, tile: "Spa|101|Idle|idle|102|on" }, "idle");
    expect(switchCall("water", "sensor.s", false, spaHeater)?.service).toBe("pool_set_heater");
    expect(rollerSpec("water", spaHeater)).toBeDefined();
  });

  it("details open the body's heater (the sensor has no controls)", async () => {
    const { detailsEntity } = await import("./rules");
    expect(detailsEntity("water", "sensor.room_tiles_pool_spa", st({ pool: "p", heater_entity: "climate.spa" }))).toBe("climate.spa");
    expect(detailsEntity("water", "sensor.room_tiles_p_pool", st({ pool: "p", heater_entity: null }))).toBe("sensor.room_tiles_p_pool");
    expect(detailsEntity("switch", "switch.x", undefined)).toBe("switch.x");
  });

  it("vacuum tiles: the status line from the tile text, details open the vacuum", async () => {
    const { vacuumStatus, detailsEntity } = await import("./rules");
    const rb = st({ robot: "matic", vacuum: "vacuum.matic", tile: "attention|Refill water tank||" }, "attention");
    expect(vacuumStatus(rb)).toEqual({ text: "Refill water tank", cls: "attention" });
    expect(detailsEntity("vacuum", "sensor.room_tiles_matic", rb)).toBe("vacuum.matic");
    expect(detailsEntity("vacuum", "vacuum.roomba", st({}, "docked"))).toBe("vacuum.roomba");
    expect(vacuumStatus(st({}, "docked"))).toEqual({ text: "docked", cls: "docked" });
  });

  it("vacuum estimates: the room's time left counts down; the whole queue only when every room has one", async () => {
    const { vacuumStatus, vacuumLeft, vacuumQueueMinutes, vacuumTotal } = await import("./rules");
    const now = 1_700_000_000_000;
    const until = now / 1000 + 12 * 60 - 30; // (11.5 min: shown as 12)
    const rb = (tile: string) => st({ robot: "matic", tile }, tile.split("|")[0]);
    const running = rb(`cleaning|Cleaning Kitchen|kitchen|hall,bar|${until}|8,5`);
    expect(vacuumLeft(running, now)).toBe(12);
    expect(vacuumStatus(running, now).text).toBe("Cleaning Kitchen ~12m");
    expect(vacuumQueueMinutes(running)).toEqual([8, 5]);
    expect(vacuumTotal(running, now)).toBe(25);
    // past its time: nothing (never "0 min" or a time running backwards)
    expect(vacuumLeft(running, now + 13 * 60_000)).toBe(null);
    expect(vacuumStatus(running, now + 13 * 60_000).text).toBe("Cleaning Kitchen");
    // a waiting room with no estimate yet: no total
    expect(vacuumTotal(rb(`cleaning|Cleaning Kitchen|kitchen|hall,bar|${until}|8,`), now)).toBe(null);
    // paused: no time left shown, no total
    expect(vacuumLeft(rb(`paused|Paused|kitchen|hall||8`), now)).toBe(null);
    expect(vacuumTotal(rb(`paused|Paused|kitchen|hall||8`), now)).toBe(null);
    // nothing in progress yet: the waiting rooms alone
    expect(vacuumTotal(rb(`docked|Docked||hall,bar||8,5`), now)).toBe(13);
    // an older tile text (4 fields): no estimates
    expect(vacuumTotal(rb(`docked|Docked||hall`), now)).toBe(null);
  });
});


describe("entry covers", () => {
  const h = {
    states: {
      "cover.garage": { attributes: { device_class: "garage" } },
      "cover.gate": { attributes: { device_class: "gate" } },
      "cover.blind": { attributes: { device_class: "blind" } },
      "cover.plain": { attributes: {} },
    },
  } as unknown as HomeAssistant;

  it("garage doors, gates and doors share the garage icon; blinds keep theirs", () => {
    expect(tileIcon("cover", "cover.garage", h)).toBe("icon_garage");
    expect(tileIcon("cover", "cover.gate", h)).toBe("icon_garage");
    expect(tileIcon("cover", "cover.blind", h)).toBe("icon_blind");
    expect(tileIcon("cover", "cover.plain", h)).toBe("icon_blind");
  });
});

describe("cover roller", () => {
  it("only for covers that can be set to a position (HA feature bit 4)", () => {
    const cover = (features: number) => ({ entity_id: "cover.x", state: "closed", attributes: { supported_features: features } }) as never;
    expect(rollerSpec("cover", cover(1 | 2 | 4))).toBeDefined(); // open, close, set position
    expect(rollerSpec("cover", cover(1 | 2))).toBeUndefined(); // open / close only: no roller
    expect(switchTrack("cover", cover(1 | 2))).toBeDefined(); // ...the open / close switch stays
  });
});

describe("thermostat in auto (heat / cool)", () => {
  it("no roller (it has two targets) - the switch stays; heat / cool keep theirs", () => {
    const st = (attributes: Record<string, unknown>, state = "heat_cool") => ({ entity_id: "climate.x", state, attributes }) as never;
    expect(rollerSpec("climate", st({ target_temp_low: 68, target_temp_high: 76 }))?.prefix).toBe("Auto");
    expect(switchTrack("climate", st({ target_temp_low: 68, target_temp_high: 76 }))).toBeDefined();
    expect(rollerSpec("climate", st({ temperature: 72 }, "heat"))).toBeDefined();
    expect(rollerSpec("climate", st({ temperature: 72 }, "cool"))?.prefix).toBe("Cool");
  });
});

describe("thermostat: colour by mode, auto's band", () => {
  const st = (state: string, attributes: Record<string, unknown> = {}) => ({ entity_id: "climate.x", state, attributes }) as never;
  it("the colour follows the mode; auto by what it's doing", () => {
    expect(climateTone(st("heat", { hvac_action: "idle" }))).toBe("heat");
    expect(climateTone(st("cool", { hvac_action: "idle" }))).toBe("cool");
    expect(climateTone(st("heat_cool", { hvac_action: "heating" }))).toBe("heat");
    expect(climateTone(st("heat_cool", { hvac_action: "cooling" }))).toBe("cool");
    expect(climateTone(st("heat_cool", { hvac_action: "idle" }))).toBe("neutral");
    expect(switchTrack("climate", st("heat_cool", { hvac_action: "idle", target_temp_low: 68, target_temp_high: 74 }))?.on).toBe("track_switch_on_slate");
  });
  it("the roller is the band's middle; moving it keeps the width, within the limits", () => {
    const auto = st("heat_cool", { target_temp_low: 68, target_temp_high: 74, min_temp: 50, max_temp: 90 });
    expect(rollerRow("climate", auto)).toBe(rollerRow("climate", st("heat", { temperature: 71 })));
    expect(climateBand(auto, 75)).toEqual({ low: 72, high: 78 });
    expect(climateBand(auto, 89)).toEqual({ low: 84, high: 90 }); // stops at max_temp, width kept
    const call = rollerCall("climate", "climate.x", rollerRow("climate", st("heat", { temperature: 73 })), auto);
    expect(call?.data).toEqual({ entity_id: "climate.x", target_temp_low: 70, target_temp_high: 76 });
  });
});

describe("switch tiles", () => {
  it("a switch uses switch.*, a helper (input_boolean) its own actions", () => {
    expect(switchCall("switch", "switch.lamp", false)).toEqual({ domain: "switch", service: "turn_off", data: { entity_id: "switch.lamp" } });
    expect(switchCall("switch", "input_boolean.guest_mode", false)).toEqual({
      domain: "input_boolean",
      service: "turn_off",
      data: { entity_id: "input_boolean.guest_mode" },
    });
  });
});

describe("applianceIcon", () => {
  const hass = (units: unknown) =>
    ({ states: { "sensor.a": { entity_id: "sensor.a", state: "idle", attributes: { units } } } }) as unknown as HomeAssistant;
  it("is the laundry with a washer or dryer, else the dishwasher", () => {
    expect(applianceIcon(hass([{ appliance: "washer" }, { appliance: "dryer" }]), "sensor.a")).toBe("icon_laundry");
    expect(applianceIcon(hass([{ appliance: "dryer" }]), "sensor.a")).toBe("icon_laundry");
    expect(applianceIcon(hass([{ appliance: "dishwasher" }]), "sensor.a")).toBe("icon_dishwasher");
    expect(applianceIcon(hass(undefined), "sensor.a")).toBe("icon_dishwasher");
    expect(applianceIcon(undefined, "sensor.a")).toBe("icon_dishwasher");
  });
});

describe("a fan's speeds: as HA serves them", () => {
  const st = (state: string, attributes: Record<string, unknown> = {}) => ({ entity_id: "fan.x", state, attributes }) as never;
  const fan = (pct: number, step?: number) => st("on", { percentage: pct, ...(step ? { percentage_step: step } : {}) });
  it("the roller has the fan's speeds and Off", () => {
    expect(fanSpeeds(fan(100, 100))).toBe(1); // (a one-speed vent fan)
    expect(fanSpeeds(fan(33, 33.333333))).toBe(3);
    expect(fanSpeeds(fan(25, 25))).toBe(4);
    expect(fanSpeeds(fan(50, 16.666666666666668))).toBe(6); // (six speeds)
    expect(fanSpeeds(fan(50, 1))).toBe(FAN_MAX_SPEEDS); // (set by the percent: steps of 10%)
    expect(fanSpeeds(fan(50))).toBe(FAN_SPEEDS); // (says nothing)
    expect(rollerSpec("fan", fan(100, 100))?.options).toEqual(["1", "Off"]);
    expect(rollerSpec("fan", fan(33, 33.333333))?.options.length).toBe(4);
  });
  it("its row and what a row sets", () => {
    const three = fan(66, 33.333333);
    expect(rollerRow("fan", three)).toBe(1); // (3, [2], 1, Off)
    expect(rollerRow("fan", st("off", { percentage_step: 33.333333 }))).toBe(3);
    expect(rollerCall("fan", "fan.x", 0, three)).toEqual({ domain: "fan", service: "set_percentage", data: { entity_id: "fan.x", percentage: 100 } });
    expect(rollerCall("fan", "fan.x", 2, three)).toEqual({ domain: "fan", service: "set_percentage", data: { entity_id: "fan.x", percentage: 33 } });
    expect(rollerCall("fan", "fan.x", 3, three)).toEqual({ domain: "fan", service: "turn_off", data: { entity_id: "fan.x" } });
  });
});

describe("temperature rollers in the home's unit", () => {
  const th = (state: string, attributes: Record<string, unknown>) => ({ entity_id: "climate.x", state, attributes }) as never;
  const pool = (target: number) => ({ entity_id: "sensor.room_tiles_pool", state: "on", attributes: { pool: "p", tile: `on|Heating|80|on|${target}` } }) as never;

  it("Fahrenheit: 80 to 65 and 104 to 80, whole degrees (as before)", async () => {
    const { isCelsius, waterRow } = await import("./rules");
    expect(isCelsius({ config: { unit_system: { temperature: "°F" } } })).toBe(false);
    expect(isCelsius(undefined)).toBe(false);
    const spec = rollerSpec("climate", th("heat", { temperature: 72 }))!;
    expect([spec.options[0], spec.options.at(-1), spec.options.length]).toEqual(["80", "65", 16]);
    expect(rollerRow("climate", th("heat", { temperature: 72 }))).toBe(8);
    expect(rollerCall("climate", "climate.x", 8, th("heat", { temperature: 72 }))?.data.temperature).toBe(72);
    expect(rollerSpec("water", pool(98))!.options.length).toBe(25);
    expect(waterRow(pool(98))).toBe(6);
  });

  it("Celsius: 27 to 17 in half degrees, whole when the thermostat only takes whole ones", async () => {
    const { isCelsius } = await import("./rules");
    expect(isCelsius({ config: { unit_system: { temperature: "°C" } } })).toBe(true);
    const half = th("heat", { temperature: 21.5, target_temp_step: 0.5 });
    const spec = rollerSpec("climate", half, true)!;
    expect([spec.options[0], spec.options[1], spec.options.at(-1), spec.options.length]).toEqual(["27", "26.5", "17", 21]);
    expect(rollerRow("climate", half, true)).toBe(11);
    expect(rollerCall("climate", "climate.x", 11, half, true)?.data.temperature).toBe(21.5);
    // (no step said: half degrees; a whole-degree thermostat: 11 rows)
    expect(rollerSpec("climate", th("heat", { temperature: 21 }), true)!.options.length).toBe(21);
    const whole = th("heat", { temperature: 21, target_temp_step: 1 });
    expect(rollerSpec("climate", whole, true)!.options.length).toBe(11);
    expect(rollerCall("climate", "climate.x", rollerRow("climate", whole, true), whole, true)?.data.temperature).toBe(21);
    // (no target: starts at 22)
    expect(rollerRow("climate", th("heat", {}), true)).toBe(10);
  });

  it("Celsius auto: the band moves on half degrees, its width kept", () => {
    const auto = th("heat_cool", { target_temp_low: 20, target_temp_high: 24, target_temp_step: 0.5, min_temp: 7, max_temp: 35 });
    expect(rollerRow("climate", auto, true)).toBe(10); // (its middle: 22)
    const call = rollerCall("climate", "climate.x", 9, auto, true); // 22.5
    expect(call?.data).toMatchObject({ target_temp_low: 20.5, target_temp_high: 24.5 });
  });

  it("Celsius pool / spa: 40 to 27, whole degrees", async () => {
    const { waterRow } = await import("./rules");
    const spec = rollerSpec("water", pool(38), true)!;
    expect([spec.options[0], spec.options.at(-1), spec.options.length]).toEqual(["40", "27", 14]);
    expect(waterRow(pool(38), true)).toBe(2);
    expect(waterRow(pool(0), true)).toBe(3); // (no target: 37)
    expect(rollerCall("water", "sensor.room_tiles_pool", 2, pool(38), true)?.data.temperature).toBe(38);
  });

  it("half degrees in the language's way", async () => {
    const { loadLanguage, setLanguage } = await import("./i18n");
    setLanguage("de");
    await loadLanguage("de");
    await Promise.resolve();
    try {
      expect(rollerSpec("climate", th("heat", { temperature: 21.5 }), true)!.options.slice(0, 2)).toEqual(["27", "26,5"]);
    } finally {
      setLanguage("en");
    }
  });
});

describe("the words on a switch", () => {
  const st = (state: string, attributes: Record<string, unknown> = {}) => ({ entity_id: "climate.x", state, attributes }) as never;
  it("each kind's words and the colour of its on word", () => {
    expect(switchTrack("dimmable_light")).toMatchObject({ offWord: "switch.off", onWord: "switch.on", tone: "light" });
    expect(switchTrack("cover")).toMatchObject({ offWord: "switch.closed", onWord: "switch.open", tone: "cover" });
    expect(switchTrack("lock")).toMatchObject({ offWord: "switch.unlocked", onWord: "switch.locked", tone: "lock" });
    expect(switchTrack("climate", st("cool", { hvac_action: "idle" }))?.tone).toBe("cool");
    expect(switchTrack("climate", st("heat_cool", { hvac_action: "idle" }))?.tone).toBe(""); // (neutral: switchText)
  });
  it("in capitals, a size down until it fits beside the knob", () => {
    expect(switchWordText("Déverr.")).toBe("DÉVERR.");
    const measure = (text: string, px: number) => text.length * px * 0.7; // (a stand-in font)
    expect(switchWordSize("On", 75, measure)).toBe(16); // room 31: 2 x 16 x 0.7 = 22.4
    expect(switchWordSize("Off", 75, measure)).toBe(14); // 16: 33.6, 15: 31.5, 14: 29.4
    expect(switchWordSize("Desl.", 75, measure)).toBe(SWITCH_WORD.sizes[SWITCH_WORD.sizes.length - 1]); // 11: 38.5 - the smallest
    expect(switchWordSize("Open", 100, measure)).toBe(16); // room 56: 44.8
  });
});

describe("a thermostat's status", () => {
  const now = 1_800_000_000_000;
  const at = (minutes: number) => ({ entity_id: "sensor.room_tiles_thermostat_hall", state: "x", attributes: { until: now / 1000 + minutes * 60 } }) as any;
  const cooling = { entity_id: "climate.hall", state: "cool", attributes: { hvac_action: "cooling" } } as any;

  it("shows what it's doing and the time left, to the nearest 5 minutes", async () => {
    const { thermostatStatus, thermostatLeft } = await import("./rules");
    expect(thermostatStatus(cooling, at(21), now)).toBe("Cooling\n~20m");
    expect(thermostatStatus(cooling, at(75), now)).toBe("Cooling\n~1h 15m");
    expect([1, 7, 8, 12, 13, 57.5, 58].map((m) => thermostatLeft(cooling, at(m), now))).toEqual([5, 5, 10, 10, 15, 60, 60]);
  });

  it("shows no time without an estimate, once it's past, or while not running", async () => {
    const { thermostatStatus } = await import("./rules");
    expect(thermostatStatus(cooling, undefined, now)).toBe("Cooling");
    expect(thermostatStatus(cooling, { attributes: { until: "" } } as any, now)).toBe("Cooling");
    expect(thermostatStatus(cooling, at(0), now)).toBe("Cooling");
    expect(thermostatStatus({ ...cooling, attributes: { hvac_action: "idle" } }, at(20), now)).toBe("Idle");
  });

  it("without an action its mode; one it has no word for as it is", async () => {
    const { thermostatStatus, thermostatSensor } = await import("./rules");
    expect(thermostatStatus({ entity_id: "climate.a", state: "heat_cool", attributes: {} } as any)).toBe("Auto");
    expect(thermostatStatus({ entity_id: "climate.a", state: "eco_plus", attributes: {} } as any)).toBe("eco plus");
    expect(thermostatSensor("climate.hall")).toBe("sensor.room_tiles_thermostat_hall");
  });
});
