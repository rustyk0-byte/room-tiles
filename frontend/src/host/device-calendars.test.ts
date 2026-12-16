import { afterEach, describe, expect, it, vi } from "vitest";
import { CalendarFeed, calendarKey, type DeviceCalendar, type DeviceCalendars, type DeviceEvent } from "./device-calendars";
import { tileCalendars } from "../app/google-source";
import { dayStart, parseIsoDay } from "../core/calendar-days";

const FAMILY: DeviceCalendar = { id: "7", name: "Family", account: "someone@example.com", accountType: "com.google", visible: true };
const WORK: DeviceCalendar = { id: "9", name: "Work stuff", account: "someone@work.example", accountType: "com.microsoft.workaccount", visible: true };
const HIDDEN: DeviceCalendar = { id: "11", name: "Birthdays", account: "someone@example.com", accountType: "com.google", visible: false };

/** A device with these calendars and events; `allowed`: the user said yes. */
function fakeDevice(events: DeviceEvent[] = [], allowed = true) {
  let watcher: (() => void) | undefined;
  const asked: string[][] = [];
  const dev: DeviceCalendars & { allowed: boolean; asked: string[][]; fire(): void; watching(): boolean } = {
    allowed,
    asked,
    granted: async () => dev.allowed,
    ask: async () => (dev.allowed = true),
    calendars: async () => [FAMILY, WORK, HIDDEN],
    async events(ids, from, to) {
      asked.push(ids);
      return events.filter((e) => ids.includes(e.calendar) && e.end > from && e.begin < to);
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
  it("keys a calendar by its name and a hash of its account - the same on every device, never the account", async () => {
    const k = await calendarKey(FAMILY);
    expect(k).toMatch(/^family_[0-9a-f]{6}$/);
    expect(await calendarKey({ ...FAMILY })).toBe(k);
    expect(await calendarKey({ ...FAMILY, account: "other@example.com" })).not.toBe(k);
    expect(k).not.toContain("example");
    expect(await calendarKey({ ...FAMILY, name: "Café & Co. — Ärzte" })).toMatch(/^cafe_co_arzte_[0-9a-f]{6}$/);
    expect(await calendarKey({ ...FAMILY, name: "家族" })).toMatch(/^calendar_[0-9a-f]{6}$/);
    expect((await calendarKey({ ...FAMILY, name: "a".repeat(60) })).length).toBe(24 + 7);
  });

  it("shows nothing until the user allows it, then the calendars the device shows", async () => {
    const dev = fakeDevice([], false);
    const changed = vi.fn();
    const feed = new CalendarFeed(dev, () => [], changed, () => at("2026-12-16", 9));
    await feed.update();
    expect(feed.states()).toEqual({});
    expect(dev.watching()).toBe(false);
    expect(await feed.ask()).toBe(true);
    const fam = `calendar.${await calendarKey(FAMILY)}`;
    const work = `calendar.${await calendarKey(WORK)}`;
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
    const fam = `calendar.${await calendarKey(FAMILY)}`;
    let wanted = [fam, "calendar.not_on_this_device_123abc"];
    const feed = new CalendarFeed(dev, () => wanted, () => {}, () => at("2026-12-16", 9));
    await feed.update();
    expect(dev.asked).toEqual([["7"]]);
    const sensor = feed.states()[`sensor.room_tiles_calendar_${fam.slice(9)}`];
    expect(sensor.attributes).toEqual({ calendar: fam, name: "Family", events: "2026-12-16T15:00|2026-12-16T16:00|Dentist;2026-12-17|2026-12-18|Trash day" });
    expect(sensor.state).toBe("2");
    // another calendar put on a tile: read again
    const work = `calendar.${await calendarKey(WORK)}`;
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
  });
});
