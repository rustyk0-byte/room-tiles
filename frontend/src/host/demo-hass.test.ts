import { describe, expect, it } from "vitest";
import { moveTimes } from "./demo-hass";
import type { HassEntity } from "../types";

const st = (entity_id: string, state: string, attributes: Record<string, unknown>): HassEntity =>
  ({ entity_id, state, attributes }) as HassEntity;

describe("demo home: its times moved to when it's looked at", () => {
  // made 2026-12-16 10:00 local, looked at three days later, 15:20 local
  const made = new Date(2026, 11, 16, 10, 0).toISOString();
  const at = new Date(2026, 11, 19, 15, 20).getTime();

  it("moves the calendar's events by the days since", () => {
    const states = {
      "sensor.room_tiles_calendar_family": st("sensor.room_tiles_calendar_family", "2", {
        events: "2026-12-16T16:30|2026-12-16T18:00|Soccer;2026-12-17|2026-12-18|Trash day",
      }),
    };
    moveTimes(states, { made, today: "2026-12-16" }, at);
    expect(states["sensor.room_tiles_calendar_family"].attributes.events).toBe("2026-12-19T16:30|2026-12-19T18:00|Soccer;2026-12-20|2026-12-21|Trash day");
  });

  it("works the days out again for today, the made sunrise / sunset kept", () => {
    const days = Array.from({ length: 8 }, (_, i) => `2026-12-${16 + i},2,,06:45,16:44`).join(";");
    const states = { "sensor.room_tiles_calendar": st("sensor.room_tiles_calendar", "2026-12-16", { days, tides: "", country: "US" }) };
    moveTimes(states, { made, today: "2026-12-16" }, at);
    const rows = String(states["sensor.room_tiles_calendar"].attributes.days).split(";");
    expect(states["sensor.room_tiles_calendar"].state).toBe("2026-12-19");
    expect(rows[0]).toMatch(/^2026-12-19,[0-7],,06:45,16:44$/);
    expect(rows[6]).toMatch(/^2026-12-25,[0-7],christmas,06:45,16:44$/);
  });

  it("starts the weather's hours at the next hour and its days today", () => {
    const states = {
      "sensor.room_tiles_weather_home": st("sensor.room_tiles_weather_home", "sunny", {
        hours: "10,sunny,64,;11,cloudy,65,;23,rainy,60,;0,rainy,59,",
        days: "3,sunny,70,41;4,rainy,71,52;6,sunny,67,48;0,sunny,62,46",
      }),
    };
    moveTimes(states, { made, today: "2026-12-16" }, at);
    const a = states["sensor.room_tiles_weather_home"].attributes;
    expect(a.hours).toBe("16,sunny,64,;17,cloudy,65,;5,rainy,60,;6,rainy,59,");
    expect(a.days).toBe("6,sunny,70,41;0,rainy,71,52;2,sunny,67,48;3,sunny,62,46"); // (2026-12-19: a Saturday)
  });

  it("leaves the texts alone without the made day (an older demo)", () => {
    const states = {
      "sensor.room_tiles_calendar_family": st("sensor.room_tiles_calendar_family", "1", { events: "2026-12-16|2026-12-17|Trash day" }),
    };
    moveTimes(states, { made }, at);
    expect(states["sensor.room_tiles_calendar_family"].attributes.events).toBe("2026-12-16|2026-12-17|Trash day");
  });
});
