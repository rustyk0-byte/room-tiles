import { describe, expect, it, vi } from "vitest";
import { lightsByArea, resolve, resolveAll, toggleAreaLights } from "./area-lights";
import type { Area, HomeAssistant } from "../types";

const area = (id: string, more: Partial<Area> = {}): Area =>
  ({ id, name: id, floor: null, short_name: id, review: false, hidden: false, lights: null, lights_exclude: [], tiles: { "5x2": [], "6x3": [] }, light_entity: true, ...more }) as Area;

function home(): HomeAssistant {
  const st = (state: string, attributes: Record<string, unknown> = {}) => ({ state, attributes });
  return {
    states: {
      "light.b": st("off"),
      "light.a": st("on"),
      "light.group": st("off", { entity_id: ["light.a", "light.b"] }),
      "light.panel_backlight": st("on"),
      "light.hidden": st("off"),
      "light.on_device": st("off"),
      "light.room_tiles_office": st("off"),
      "switch.fan": st("off"),
    },
    entities: {
      "light.b": { entity_id: "light.b", area_id: "office" },
      "light.a": { entity_id: "light.a", area_id: "office" },
      "light.group": { entity_id: "light.group", area_id: "office" },
      "light.panel_backlight": { entity_id: "light.panel_backlight", area_id: "office" },
      "light.hidden": { entity_id: "light.hidden", area_id: "office", hidden: true },
      "light.on_device": { entity_id: "light.on_device", device_id: "d1" },
      "light.room_tiles_office": { entity_id: "light.room_tiles_office", area_id: "office", platform: "room_tiles" },
      "switch.fan": { entity_id: "switch.fan", area_id: "office" },
    },
    devices: { d1: { area_id: "office" } },
    callService: vi.fn(async () => ({})),
  } as unknown as HomeAssistant;
}

describe("area lights (arealights.py's rules)", () => {
  it("an area id that's also an object's own name: no lights, no crash", () => {
    for (const id of ["toString", "__proto__", "constructor"]) expect(resolve(home(), area(id), {})).toEqual([]);
  });

  it("an area's individual lights: own area or the device's; no groups, backlights, hidden or Room Tiles' own", () => {
    expect(lightsByArea(home())).toEqual({ office: ["light.a", "light.b", "light.on_device"] });
  });

  it("the override while it exists, else the lights but the unticked ones, or none", () => {
    const h = home(), index = lightsByArea(h);
    expect(resolve(h, area("office", { lights: "light.group" }), index)).toEqual(["light.group"]);
    expect(resolve(h, area("office", { lights: "light.gone" }), index)).toEqual(["light.a", "light.b", "light.on_device"]);
    expect(resolve(h, area("office", { lights_exclude: ["light.b"] }), index)).toEqual(["light.a", "light.on_device"]);
    expect(resolve(h, area("office", { light_entity: false }), index)).toEqual([]);
    expect(resolveAll(h, [area("office"), area("attic", { hidden: true }), area("hall")])).toEqual({ office: ["light.a", "light.b", "light.on_device"], hall: [] });
  });

  it("the button: any on -> all off, else all on (each entity's own domain)", async () => {
    const h = home();
    await toggleAreaLights(h, ["light.a", "light.b"]);
    expect(h.callService).toHaveBeenCalledWith("light", "turn_off", { entity_id: ["light.a", "light.b"] });
    await toggleAreaLights(h, ["light.b", "switch.fan"]);
    expect(h.callService).toHaveBeenCalledWith("light", "turn_on", { entity_id: ["light.b"] });
    expect(h.callService).toHaveBeenCalledWith("switch", "turn_on", { entity_id: ["switch.fan"] });
    await expect(toggleAreaLights(h, [])).rejects.toThrow();
  });
});
