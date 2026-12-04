import { describe, expect, it } from "vitest";
import { browserTokens, displayEntities } from "./ha-direct";

describe("HA without HA's page", () => {
  it("HA's display registry becomes hass.entities as HA's frontend gives it", () => {
    const got = displayEntities({
      entity_categories: { 0: "config", 1: "diagnostic" },
      entities: [
        { ei: "light.lamp", di: "dev1", ai: "living_room", pl: "hue" },
        { ei: "sensor.rssi", di: "dev1", ec: 1, hb: true, pl: "esphome" },
        { ei: "light.group" },
      ],
    });
    expect(got["light.lamp"]).toEqual({
      entity_id: "light.lamp",
      device_id: "dev1",
      area_id: "living_room",
      hidden: false,
      entity_category: null,
      platform: "hue",
    });
    expect(got["sensor.rssi"]).toMatchObject({ entity_category: "diagnostic", hidden: true, area_id: null });
    expect(got["light.group"]).toMatchObject({ device_id: null, area_id: null, platform: undefined });
  });

  it("the sign-in is kept in the browser until signed out", async () => {
    const t = browserTokens("test:auth");
    expect(await t.load()).toBeNull();
    const data = { hassUrl: "http://ha:8123", clientId: null, expires: 1, refresh_token: "r", access_token: "a", expires_in: 1800 };
    t.save(data);
    expect(await t.load()).toEqual(data);
    t.save(null);
    expect(await t.load()).toBeNull();
  });
});
