// The device's own calendars for the calendar tile, in homes without Home
// Assistant (the app's Google homes): Android keeps every synced account's
// calendars (Google, Samsung, Outlook...) on the device - the app reads them
// there (DeviceCalendarPlugin.java), nothing goes over the internet.
//
// They join the home's states as Home Assistant's would, so the Tile editor
// and the calendar tile work unchanged:
// - calendar.<key>: each calendar shown in the device's calendar app;
// - sensor.room_tiles_calendar_<key>: the events of the calendars on tiles
//   (calendar.ts eventsEntity), as the integration's sensor.
//
// <key>: the calendar's name and a short hash of its account and name - the
// same on every device with that account, so tiles synced through Google
// Drive find it there too, and never the account itself (a Google
// calendar's id is its owner's email address: not in the house data).

import type { HassEntity } from "../types";
import { DAYS, dayAt, isoDay } from "../core/calendar-days";
import { eventsText } from "../core/calendar-events";

/** A calendar on the device (the Calendars table). */
export interface DeviceCalendar {
  /** the device's own id for it (differs on every device: never kept) */
  id: string;
  name: string;
  account: string;
  accountType: string;
  /** shown in the device's calendar app */
  visible: boolean;
}

/** One time an event happens (the Instances table: repeats one by one). */
export interface DeviceEvent {
  /** DeviceCalendar.id */
  calendar: string;
  /** ms; an all-day one's: midnight UTC of its days (end exclusive) */
  begin: number;
  end: number;
  allDay: boolean;
  title?: string | null;
}

/** What the device offers (the app's plugin; a fake in tests). */
export interface DeviceCalendars {
  /** the user allowed the app to read the device's calendars */
  granted(): Promise<boolean>;
  /** asks the user (the system's question); true: allowed */
  ask(): Promise<boolean>;
  /** the app's page in the device's settings (said no twice: the system doesn't ask again) */
  settings?(): Promise<void>;
  calendars(): Promise<DeviceCalendar[]>;
  /** the events of these calendars (ids) between from and to (ms) */
  events(ids: string[], from: number, to: number): Promise<DeviceEvent[]>;
  /** the device's calendars changed (an event added, synced...); returns: stop */
  onChange(cb: () => void): () => void;
}

// MIRRORED: calendar.ts eventsEntity (not imported: a page's module, this is the home's)
const eventsEntity = (calendar: string) => `sensor.room_tiles_calendar_${calendar.split(".")[1]}`;

const REFRESH_MS = 15 * 60_000; // (a missed change signal: caught up this often)
const SETTLE_MS = 2_000; // (a sync writes many events at once: one read after it)

/** A calendar's portable key (see above): "family_3fa9c2". */
export async function calendarKey(c: Pick<DeviceCalendar, "name" | "account" | "accountType">): Promise<string> {
  const bytes = new TextEncoder().encode(`${c.accountType}\n${c.account}\n${c.name}`);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const hex = Array.from(hash.slice(0, 3), (b) => b.toString(16).padStart(2, "0")).join("");
  const slug =
    c.name
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 24)
      .replace(/_+$/, "") || "calendar";
  return `${slug}_${hex}`;
}

/** An event as calendar-events.ts takes it (all day: dates; others: times). */
function asEvent(e: DeviceEvent): { start: string; end: string; summary: string } {
  const at = (ms: number) => (e.allDay ? isoDay(Math.floor(ms / 86400000)) : new Date(ms).toISOString());
  return { start: at(e.begin), end: at(e.end), summary: e.title ?? "" };
}

/** The device's calendars as states, kept current. `wanted`: the calendar
 *  entities on the home's tiles (only their events are read); `changed`:
 *  the states changed - the home publishes them. */
export class CalendarFeed {
  private _states: Record<string, HassEntity> = {};
  private _sig = "[]"; // (no states yet: nothing to tell the home)
  private _wantedSig = "";
  private _stopWatch?: () => void;
  private _timer?: ReturnType<typeof setInterval>;
  private _settle?: ReturnType<typeof setTimeout>;
  private _running?: Promise<void>;
  private _again = false;

  constructor(
    private readonly device: DeviceCalendars,
    private readonly wanted: () => string[],
    private readonly changed: () => void,
    private readonly now: () => number = Date.now,
  ) {}

  /** calendar.* and the events sensors, now */
  states(): Record<string, HassEntity> {
    return this._states;
  }

  start(): void {
    void this.update();
    this._timer = setInterval(() => void this.update(), REFRESH_MS);
  }

  stop(): void {
    this._stopWatch?.();
    this._stopWatch = undefined;
    clearInterval(this._timer);
    clearTimeout(this._settle);
  }

  /** the tiles may show other calendars now: read again if so */
  tilesChanged(): void {
    if (JSON.stringify(this.wanted()) !== this._wantedSig) void this.update();
  }

  /** the user's question (the Tile editor); allowed: the calendars come in */
  async ask(): Promise<boolean> {
    const ok = await this.device.ask().catch(() => false);
    if (ok) await this.update();
    return ok;
  }

  granted(): Promise<boolean> {
    return this.device.granted().catch(() => false);
  }

  /** reads the device's calendars again (one at a time: a call while one
   *  runs reads once more after it) */
  update(): Promise<void> {
    if (this._running) {
      this._again = true;
      return this._running;
    }
    this._running = this._read()
      .catch((e) => console.warn("Room Tiles: the device's calendars couldn't be read", (e as Error)?.message ?? e))
      .finally(() => {
        this._running = undefined;
        if (this._again) {
          this._again = false;
          void this.update();
        }
      });
    return this._running;
  }

  private async _read(): Promise<void> {
    const wanted = this.wanted();
    this._wantedSig = JSON.stringify(wanted);
    const states: Record<string, HassEntity> = {};
    if (await this.granted()) {
      if (!this._stopWatch) this._stopWatch = this.device.onChange(() => this._soon());
      const byKey = new Map<string, DeviceCalendar>();
      for (const c of await this.device.calendars()) {
        if (!c.visible) continue;
        const key = await calendarKey(c);
        if (byKey.has(key)) continue; // (the same calendar twice: its first)
        byKey.set(key, c);
        states[`calendar.${key}`] = {
          entity_id: `calendar.${key}`,
          state: "off",
          attributes: { friendly_name: c.name },
        };
      }
      const ids = new Map<string, string>(); // (device id -> calendar entity)
      for (const ent of wanted) {
        const c = byKey.get(ent.slice("calendar.".length));
        if (c) ids.set(c.id, ent);
      }
      if (ids.size) {
        const today = dayAt(this.now());
        // (a day either side: all-day ones are in UTC - eventsText keeps the 8 days)
        const from = (today - 1) * 86400000;
        const to = (today + DAYS + 1) * 86400000;
        const evs = await this.device.events([...ids.keys()], from, to);
        for (const [id, ent] of ids) {
          const text = eventsText(evs.filter((e) => e.calendar === id).map(asEvent), today);
          const sensor = eventsEntity(ent);
          states[sensor] = {
            entity_id: sensor,
            state: String(text ? text.split(";").length : 0),
            attributes: { calendar: ent, name: byKey.get(ent.slice("calendar.".length))!.name, events: text },
          };
        }
      }
    }
    // (only a real change goes to the home)
    const sig = JSON.stringify(Object.values(states).map((s) => [s.entity_id, s.state, s.attributes]));
    if (sig === this._sig) return;
    this._sig = sig;
    this._states = states;
    this.changed();
  }

  private _soon(): void {
    clearTimeout(this._settle);
    this._settle = setTimeout(() => void this.update(), SETTLE_MS);
  }
}
