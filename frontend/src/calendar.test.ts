import { describe, expect, it } from "vitest";
import {
  calendarView,
  dayWord,
  ended,
  eventTime,
  eventsEntity,
  holidayNames,
  mergeEvents,
  moonArt,
  nextDay,
  nextEvent,
  nextTide,
  onDay,
  parseCalDays,
  parseEvents,
  parseTides,
  timeLabel,
  wallClock,
  whenText,
} from "./calendar";
import type { HomeAssistant } from "./types";

const NOW = "2026-12-16T14:30";

describe("calendar tile", () => {
  it("reads the sensors' texts", () => {
    expect(eventsEntity("calendar.family")).toBe("sensor.room_tiles_calendar_family");
    const days = parseCalDays("2026-12-16,3,,07:02,17:31;2026-12-24,5,christmas_eve+x,,;bad");
    expect(days).toEqual([
      { date: "2026-12-16", moon: 3, holidays: [], rise: "07:02", set: "17:31" },
      { date: "2026-12-24", moon: 5, holidays: ["christmas_eve", "x"], rise: "", set: "" },
    ]);
    expect(holidayNames(days[1])).toContain("Christmas Eve");
    expect(moonArt(3)).toBe("moon_waxing_gibbous");
    expect(moonArt(-1)).toBe("");
    expect(parseTides("H,2026-12-16T12:44;L,2026-12-16T19:10;Q,x")).toEqual([
      { high: true, at: "2026-12-16T12:44" },
      { high: false, at: "2026-12-16T19:10" },
    ]);
    const ev = parseEvents("2026-12-16|2026-12-17|Trash day;2026-12-16T15:00|2026-12-16T16:00|Dentist|ok;2026-12-18|2026-12-18|One day", 2);
    expect(ev.map((e) => [e.name, e.allDay, e.end, e.cal])).toEqual([
      ["Trash day", true, "2026-12-17", 2],
      ["Dentist|ok", false, "2026-12-16T16:00", 2],
      ["One day", true, "2026-12-19", 2], // (an all-day one: at least its day)
    ]);
  });

  it("picks the tile's event: timed today first, then all-day today, then coming", () => {
    const ev = mergeEvents([
      parseEvents("2026-12-16|2026-12-17|Trash day;2026-12-16T09:00|2026-12-16T10:00|Gone", 0),
      parseEvents("2026-12-16T15:00|2026-12-16T16:00|Dentist;2026-12-18T09:00|2026-12-18T10:00|Later", 1),
    ]);
    expect(ev.map((e) => e.name)).toEqual(["Trash day", "Gone", "Dentist", "Later"]);
    expect(nextEvent(ev, NOW)?.name).toBe("Dentist");
    expect(nextEvent(ev, "2026-12-16T16:00")?.name).toBe("Trash day");
    expect(nextEvent(ev, "2026-12-17T08:00")?.name).toBe("Later");
    expect(nextEvent(ev, "2026-12-18T10:00")).toBeUndefined();
    expect(ended(ev[0], "2026-12-16T23:59")).toBe(false);
    expect(ended(ev[0], "2026-12-17T00:00")).toBe(true);
  });

  it("says when", () => {
    const [dentist] = parseEvents("2026-12-16T15:00|2026-12-16T16:00|Dentist");
    expect(whenText(dentist, NOW, true)).toBe("In 30 min");
    expect(whenText(dentist, "2026-12-16T15:10", true)).toBe("Now");
    expect(whenText(dentist, "2026-12-16T09:00", true)).toBe("Today 3:00 PM");
    expect(whenText(dentist, "2026-12-15T09:00", false)).toBe("Tomorrow 15:00");
    expect(whenText(dentist, "2026-12-14T09:00", true)).toBe("Wednesday 3:00 PM");
    const [trip] = parseEvents("2026-12-14|2026-12-20|Trip");
    expect(whenText(trip, NOW)).toBe("Today");
    expect(dayWord("2026-12-17", "2026-12-16")).toBe("Tomorrow");
  });

  it("puts events on their days in the week", () => {
    const [night] = parseEvents("2026-12-16T22:00|2026-12-17T02:00|Night shift");
    expect(onDay(night, "2026-12-16")).toBe(true);
    expect(onDay(night, "2026-12-17")).toBe(true);
    expect(onDay(night, "2026-12-18")).toBe(false);
    expect(eventTime(night, "2026-12-16", true)).toBe("10:00 PM");
    expect(eventTime(night, "2026-12-17", true)).toBe("Until 2:00 AM");
    const [midnight] = parseEvents("2026-12-16T22:00|2026-12-17T00:00|Late");
    expect(onDay(midnight, "2026-12-17")).toBe(false);
    const [trip] = parseEvents("2026-12-14|2026-12-20|Trip");
    expect([onDay(trip, "2026-12-13"), onDay(trip, "2026-12-19"), onDay(trip, "2026-12-20")]).toEqual([false, true, false]);
    expect(eventTime(trip, "2026-12-16")).toBe("All day");
  });

  it("writes times and the home's clock", () => {
    expect(timeLabel("07:02", true)).toBe("7:02 AM");
    expect(timeLabel("00:15", true, false)).toBe("12:15");
    expect(timeLabel("17:31", false)).toBe("17:31");
    expect(timeLabel("", true)).toBe("");
    expect(wallClock(new Date("2026-12-16T20:05:00Z"), "America/New_York")).toBe("2026-12-16T15:05");
    expect(wallClock(new Date("2026-12-17T04:59:00Z"), "America/New_York")).toBe("2026-12-16T23:59");
    expect(nextDay("2026-12-31")).toBe("2027-01-01");
    expect(nextTide(parseTides("H,2026-12-16T12:44;L,2026-12-16T19:10"), NOW)?.high).toBe(false);
  });

  it("reads a tile's view from hass", () => {
    const hass = {
      config: { time_zone: "America/New_York" },
      states: {
        "sensor.room_tiles_calendar": { attributes: { days: "2026-12-16,3,,07:02,17:31", tides: "H,2026-12-16T19:00" } },
        "sensor.room_tiles_calendar_b": { attributes: { events: "2026-12-16T18:00|2026-12-16T19:00|B" } },
      },
    } as unknown as HomeAssistant;
    const v = calendarView(hass, ["calendar.a", "calendar.b"], new Date("2026-12-16T20:00:00Z"));
    expect(v.now).toBe("2026-12-16T15:00");
    expect(v.events.map((e) => [e.name, e.cal])).toEqual([["B", 1]]);
    expect(v.days[0].moon).toBe(3);
    expect(v.tides).toHaveLength(1);
  });
});
