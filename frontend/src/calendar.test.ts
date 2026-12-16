import { describe, expect, it } from "vitest";
import {
  calendarView,
  dayWord,
  ended,
  eventTime,
  extraTime,
  tileEvents,
  eventsEntity,
  holidayNames,
  eventName,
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

describe("calendar tile: today's other events", () => {
  const day = (s: string) => parseEvents(s.replace(/D/g, "2026-12-16"));
  it("make room: the tide first, then sunrise / sunset", () => {
    const one = tileEvents(day("DT15:00|DT16:00|A"), NOW);
    expect([one.main?.name, one.extras.length, one.tide, one.sun]).toEqual(["A", 0, true, true]);
    const two = tileEvents(day("DT15:00|DT16:00|A;DT17:00|DT18:00|B"), NOW);
    expect([two.extras.map((e) => e.name), two.tide, two.sun]).toEqual([["B"], false, true]);
    const three = tileEvents(day("D|2026-12-17|All;DT15:00|DT16:00|A;DT17:00|DT18:00|B"), NOW);
    expect([three.main?.name, three.extras.map((e) => e.name), three.more, three.tide, three.sun]).toEqual(["A", ["B", "All"], 0, false, false]);
    const many = tileEvents(day("DT15:00|DT16:00|A;DT16:00|DT17:00|B;DT17:00|DT18:00|C;DT18:00|DT19:00|D;DT19:00|DT20:00|E"), NOW);
    expect([many.extras.map((e) => e.name), many.more]).toEqual([["B", "C"], 2]);
  });
  it("only today's, still to come", () => {
    const te = tileEvents(day("DT09:00|DT10:00|Gone;DT15:00|DT16:00|A;2026-12-17T09:00|2026-12-17T10:00|Tomorrow"), NOW);
    expect([te.extras.length, te.tide]).toEqual([0, true]);
    const later = tileEvents(parseEvents("2026-12-17T09:00|2026-12-17T10:00|T1;2026-12-17T11:00|2026-12-17T12:00|T2"), NOW);
    expect([later.main?.name, later.extras.length]).toEqual(["T1", 0]); // (nothing left today: no others)
    expect(tileEvents([], NOW)).toEqual({ main: undefined, extras: [], more: 0, tide: true, sun: true });
  });
  it("gives each its time", () => {
    const [a, all] = day("DT15:00|DT16:00|A;D|2026-12-17|All");
    expect(extraTime(a, NOW, true)).toBe("3:00 PM");
    expect(extraTime(a, "2026-12-16T15:30", true)).toBe("Now");
    expect(extraTime(all, NOW, true)).toBe("");
  });
});

describe("calendar tile: whatever the sensor holds", () => {
  it("skips rows that aren't events, keeps the rest", () => {
    const ev = parseEvents("garbage;abcdefghij|x|y;2026-1-16|2026-12-17|Bad;|||;2026-12-16T9:00|x|Bad;2026-12-16|2026-12-17|Ok");
    expect(ev.map((e) => e.name)).toEqual(["Ok"]);
    expect(parseEvents(undefined)).toEqual([]);
    expect(parseEvents(42)).toEqual([]);
  });
  it("mends ends that make no sense", () => {
    const [a, b, c] = parseEvents("2026-12-16|nonsense|A;2026-12-16T15:00|2026-12-16|B;2026-12-16T15:00|2026-12-16T14:00|C");
    expect(a.end).toBe("2026-12-17");
    expect(b.end).toBe("2026-12-16T15:00");
    expect(c.end).toBe("2026-12-16T15:00");
  });
  it("shows the same event in two calendars once", () => {
    const ev = mergeEvents([
      parseEvents("2026-12-16T15:00|2026-12-16T16:00|Dentist", 0),
      parseEvents("2026-12-16T15:00|2026-12-16T16:00|Dentist;2026-12-16T15:00|2026-12-16T16:00|Other", 1),
    ]);
    expect(ev.map((e) => `${e.name}${e.cal}`)).toEqual(["Dentist0", "Other1"]);
  });
  it("names one without a name", () => {
    const [e] = parseEvents("2026-12-16|2026-12-17|");
    expect(eventName(e, true)).toBe("Event");
    expect(eventName(e, false)).toBe("Busy");
    expect(eventName({ ...e, name: "Tea" }, true)).toBe("Tea");
  });
});
