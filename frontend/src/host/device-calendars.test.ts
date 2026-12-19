import { afterEach, describe, expect, it, vi } from "vitest";
import { CalendarFeed, calendarHash, calendarKey, type DeviceCalendar, type DeviceCalendars, type DeviceEvent } from "./device-calendars";
import { tileCalendars } from "../app/google-source";
import { dayStart, parseIsoDay } from "../core/calendar-days";

const FAMILY: DeviceCalendar = { id: "7", name: "Family", internal: "abc123@group.calendar.google.com", account: "someone@example.com", accountType: "com.google", visible: true };
const WORK: DeviceCalendar = { id: "9", name: "Work stuff", account: "someone@work.example", accountType: "com.microsoft.workaccount", visible: true };
const HIDDEN: DeviceCalendar = { id: "11", name: "Birthdays", account: "someone@example.com", accountType: "com.google", visible: false };

/** A device with these calendars and events; `allowed`: the user said yes. */
function fakeDevice(events: DeviceEvent[] = [], allowed = true, calendars: unknown = [FAMILY, WORK, HIDDEN]) {
  let watcher: (() => void) | undefined;
  const asked: string[][] = [];
  const dev: DeviceCalendars & { allowed: boolean; asked: string[][]; fire(): void; watching(): boolean } = {
    allowed,
    asked,
    granted: async () => dev.allowed,
    ask: async () => (dev.allowed = true),
    calendars: async () => calendars as DeviceCalendar[],
    async events(ids, from, to) {
      asked.push(ids);
      // (broken ones passed on as they are: the feed's to cope with)
      return events.filter((e) => !e || !Number.isFinite(e.begin) || (ids.includes(e.calendar) && (e.end ?? e.begin) > from && e.begin < to));
    },
    onChange(cb) {
      watcher = cb;
      return () => (watcher = undefined);
    },
    fire: () => watcher?.(),
    watching: () => !!watcher,
  };
  return dev;
}

const TODAY = parseIsoDay("2026-12-16");
const at = (day: string, h: number, m = 0) => dayStart(parseIsoDay(day)) + (h * 60 + m) * 60000; // (this device's time zone)
const utcDay = (day: string) => parseIsoDay(day) * 86400000;

afterEach(() => vi.useRealTimers());

describe("device calendars", () => {
  it("keys a calendar by its name and a hash of its account - the same on every device, never the account", () => {
    const k = calendarKey(FAMILY);
    expect(k).toBe(`family_${calendarHash(FAMILY)}`);
    expect(k).toMatch(/^family_[0-9a-f]{8}$/);
    expect(calendarKey({ ...FAMILY })).toBe(k);
    expect(calendarKey({ ...FAMILY, account: "other@example.com" })).not.toBe(k);
    expect(k).not.toContain("example");
    // renamed: the same hash (its own name in the account)
    expect(calendarHash({ ...FAMILY, name: "Our family" })).toBe(calendarHash(FAMILY));
    // no own name (a local calendar): the name shown
    expect(calendarHash({ ...FAMILY, internal: "" })).not.toBe(calendarHash({ ...FAMILY, internal: "", name: "Other" }));
    expect(calendarKey({ ...FAMILY, name: "Caf\u00e9 & Co. \u2014 \u00c4rzte" })).toMatch(/^cafe_co_arzte_[0-9a-f]{8}$/);
    expect(calendarKey({ ...FAMILY, name: "\u5bb6\u65cf" })).toMatch(/^calendar_[0-9a-f]{8}$/);
    expect(calendarKey({ ...FAMILY, name: "" })).toMatch(/^calendar_[0-9a-f]{8}$/);
    expect(calendarKey({ ...FAMILY, name: "a".repeat(60) }).length).toBe(24 + 9);
  });

  it("shows nothing until the user allows it, then the calendars the device shows", async () => {
    const dev = fakeDevice([], false);
    const changed = vi.fn();
    const feed = new CalendarFeed(dev, () => [], changed, () => at("2026-12-16", 9));
    await feed.update();
    expect(feed.states()).toEqual({});
    expect(dev.watching()).toBe(false);
    expect(await feed.ask()).toBe(true);
    const fam = `calendar.${calendarKey(FAMILY)}`;
    const work = `calendar.${calendarKey(WORK)}`;
    expect(Object.keys(feed.states()).sort()).toEqual([fam, work].sort()); // (not the hidden one)
    expect(feed.states()[fam].attributes.friendly_name).toBe("Family");
    expect(changed).toHaveBeenCalledTimes(1);
    expect(dev.watching()).toBe(true);
    // the same again: no change for the home
    await feed.update();
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it("reads the events of the calendars on tiles only, as the integration's sensor", async () => {
    const dev = fakeDevice([
      { calendar: "7", begin: at("2026-12-16", 15), end: at("2026-12-16", 16), allDay: false, title: "Dentist" },
      { calendar: "7", begin: utcDay("2026-12-17"), end: utcDay("2026-12-18"), allDay: true, title: "Trash day" },
      { calendar: "7", begin: at("2026-12-15", 9), end: at("2026-12-15", 10), allDay: false, title: "yesterday" },
      { calendar: "9", begin: at("2026-12-16", 10), end: at("2026-12-16", 11), allDay: false, title: "Standup" },
    ]);
    const fam = `calendar.${calendarKey(FAMILY)}`;
    let wanted = [fam, "calendar.not_on_this_device_123abc"];
    const feed = new CalendarFeed(dev, () => wanted, () => {}, () => at("2026-12-16", 9));
    await feed.update();
    expect(dev.asked).toEqual([["7"]]);
    const sensor = feed.states()[`sensor.room_tiles_calendar_${fam.slice(9)}`];
    expect(sensor.attributes).toEqual({ calendar: fam, name: "Family", events: "2026-12-16T15:00|2026-12-16T16:00|Dentist;2026-12-17|2026-12-18|Trash day" });
    expect(sensor.state).toBe("2");
    // another calendar put on a tile: read again
    const work = `calendar.${calendarKey(WORK)}`;
    wanted = [fam, work];
    feed.tilesChanged();
    await feed.update();
    expect(feed.states()[`sensor.room_tiles_calendar_${work.slice(9)}`].attributes.events).toBe("2026-12-16T10:00|2026-12-16T11:00|Standup");
    expect(TODAY).toBeGreaterThan(0);
  });

  it("reads again once the device's calendars settle after a change", async () => {
    vi.useFakeTimers();
    const dev = fakeDevice();
    const changed = vi.fn();
    const feed = new CalendarFeed(dev, () => [], changed);
    await feed.update();
    expect(changed).toHaveBeenCalledTimes(1);
    const spy = vi.spyOn(feed, "update");
    dev.fire();
    dev.fire();
    dev.fire();
    await vi.advanceTimersByTimeAsync(2500);
    expect(spy).toHaveBeenCalledTimes(1);
    feed.stop();
    expect(dev.watching()).toBe(false);
  });

  it("copes with no calendars, no calendar store and a device that fails", async () => {
    for (const cals of [[], undefined, null, "x", [null, 5, { name: "no id" }]]) {
      const feed = new CalendarFeed({ ...fakeDevice(), calendars: async () => cals as DeviceCalendar[] }, () => ["calendar.family_12345678"], () => {});
      await feed.update();
      expect(feed.states(), String(cals)).toEqual({});
    }
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const broken: DeviceCalendars = {
      granted: async () => true,
      ask: async () => true,
      calendars: async () => {
        throw new Error("no provider");
      },
      events: async () => [],
      onChange: () => {
        throw new Error("no observer");
      },
    };
    const feed = new CalendarFeed(broken, () => [], () => {});
    await feed.update();
    expect(feed.states()).toEqual({});
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    // granted() itself failing: as not allowed
    const odd = new CalendarFeed({ ...broken, granted: async () => Promise.reject(new Error("x")) }, () => [], () => {});
    await odd.update();
    expect(odd.states()).toEqual({});
  });

  it("clears everything when the permission is taken back", async () => {
    const dev = fakeDevice([{ calendar: "7", begin: at("2026-12-16", 15), end: at("2026-12-16", 16), allDay: false, title: "x" }]);
    const fam = `calendar.${calendarKey(FAMILY)}`;
    const changed = vi.fn();
    const feed = new CalendarFeed(dev, () => [fam], changed, () => at("2026-12-16", 9));
    await feed.update();
    expect(Object.keys(feed.states())).toHaveLength(3);
    dev.allowed = false;
    await feed.update();
    expect(feed.states()).toEqual({});
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it("keeps a tile's calendar when it's renamed, hidden or nameless; the same one twice once", async () => {
    const fam = `calendar.${calendarKey(FAMILY)}`;
    const renamed = { ...FAMILY, name: "Our family", visible: false };
    const nameless = { ...WORK, id: "12", name: "  ", internal: "work-cal" };
    const twice = { ...WORK, id: "13" };
    const dev = fakeDevice([{ calendar: "7", begin: at("2026-12-16", 15), end: at("2026-12-16", 16), allDay: false, title: "Dentist" }], true, [
      renamed,
      nameless,
      WORK,
      twice,
      HIDDEN,
    ]);
    const feed = new CalendarFeed(dev, () => [fam], () => {}, () => at("2026-12-16", 9));
    await feed.update();
    const st = feed.states();
    // (renamed + hidden: under the tile's own entity, its new name)
    expect(st[fam].attributes.friendly_name).toBe("Our family");
    expect(st[`sensor.room_tiles_calendar_${fam.slice(9)}`].attributes.events).toBe("2026-12-16T15:00|2026-12-16T16:00|Dentist");
    // (no name shown: its own name)
    expect(st[`calendar.${calendarKey({ ...nameless, name: "" })}`].attributes.friendly_name).toBe("work-cal");
    // (WORK and its copy: one; the hidden one not offered)
    expect(Object.keys(st).filter((e) => e.startsWith("calendar.")).length).toBe(3);
  });

  it("reads all-day events written at local midnight, and leaves out broken ones", async () => {
    const fam = `calendar.${calendarKey(FAMILY)}`;
    const dev = fakeDevice([
      // (a calendar that wrote 2026-12-17 at midnight in UTC+9 / UTC-5)
      { calendar: "7", begin: utcDay("2026-12-17") - 9 * 3600000, end: utcDay("2026-12-18") - 9 * 3600000, allDay: true, title: "east" },
      { calendar: "7", begin: utcDay("2026-12-18") + 5 * 3600000, end: utcDay("2026-12-19") + 5 * 3600000, allDay: true, title: "west" },
      { calendar: "7", begin: NaN, end: 0, allDay: false, title: "bad" },
      { calendar: "7", begin: at("2026-12-16", 12), end: null as unknown as number, allDay: false, title: "no end" },
      null as unknown as DeviceEvent,
    ]);
    const feed = new CalendarFeed(dev, () => [fam], () => {}, () => at("2026-12-16", 9));
    await feed.update();
    expect(feed.states()[`sensor.room_tiles_calendar_${fam.slice(9)}`].attributes.events).toBe(
      "2026-12-16T12:00|2026-12-16T12:00|no end;2026-12-17|2026-12-18|east;2026-12-18|2026-12-19|west",
    );
  });

  it("reads again on a new day, and tells nothing once stopped", async () => {
    vi.useFakeTimers();
    let now = at("2026-12-16", 23, 58);
    const dev = fakeDevice();
    const changed = vi.fn();
    const feed = new CalendarFeed(dev, () => [], changed, () => now);
    feed.start();
    await vi.advanceTimersByTimeAsync(10);
    const spy = vi.spyOn(feed, "update");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(spy).not.toHaveBeenCalled();
    now = at("2026-12-17", 0, 1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(spy).toHaveBeenCalledTimes(1);
    feed.stop();
    dev.fire();
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    expect(spy).toHaveBeenCalledTimes(1);
    await feed.update();
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it("finds the calendars on a house's tiles", () => {
    const tile = (calendars?: string[]) => ({ kind: "calendar", calendars });
    const doc = {
      areas: [
        { tiles: { "5x2": [tile(["calendar.b", "calendar.a"]), null, { kind: "light", entity: "light.x" }], "6x3": [tile(["calendar.a"]), tile()] } },
        { tiles: {} },
      ],
    };
    expect(tileCalendars(doc as never)).toEqual(["calendar.a", "calendar.b"]);
    expect(tileCalendars(undefined)).toEqual([]);
    // (whatever a damaged copy holds)
    expect(tileCalendars({ areas: [null, { tiles: { "5x2": "x" } }, { tiles: { "5x2": [{ kind: "calendar", calendars: "calendar.x" }, { kind: "calendar", calendars: [5, "light.x", "calendar.ok"] }] } }] } as never)).toEqual(["calendar.ok"]);
    expect(tileCalendars({ areas: "x" } as never)).toEqual([]);
    // (the idle page's calendars too)
    expect(tileCalendars({ ...doc, settings: { idle_calendars: ["calendar.c", "calendar.a", 3] } } as never)).toEqual(["calendar.a", "calendar.b", "calendar.c"]);
  });
});
