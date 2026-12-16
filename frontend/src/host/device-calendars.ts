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
// <key>: the calendar's name and a short hash of its account and its own
// name in that account - the same on every device with that account, so
// tiles synced through Google Drive find it there too, and never the account
// itself (a Google calendar's id is its owner's email address: not in the
// house data). A tile finds its calendar by the hash: renamed, it still does.

import type { HassEntity } from "../types";
import { DAYS, dayAt, isoDay } from "../core/calendar-days";
import { eventsText } from "../core/calendar-events";

/** A calendar on the device (the Calendars table). */
export interface DeviceCalendar {
  /** the device's own id for it (differs on every device: never kept) */
  id: string;
  /** its name as shown ("" possible) */
  name: string;
  /** its name in its account (a Google calendar's id; may be empty) - the
   *  same on every device, unlike the name shown, which the user can change */
  internal?: string;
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
const eventsEntity = (calendar: string) => `sensor.room_tiles_calendar_${calendar.slice("calendar.".length)}`;

const REFRESH_MS = 15 * 60_000; // (a missed change signal: caught up this often)
const SETTLE_MS = 2_000; // (a sync writes many events at once: one read after it)
const DAY_CHECK_MS = 60_000; // (a new day: yesterday's events go)
const DAY_MS = 86_400_000;
/** a calendar entity's hash (the key's end) */
const HASH = /_([0-9a-f]{8})$/;

/** FNV-1a (32 bits) of a text, from `seed` - the same everywhere, nothing async. */
function fnv(text: string, seed = 0x811c9dc5): number {
  let h = seed;
  for (const b of new TextEncoder().encode(text)) {
    h ^= b;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/** A calendar's hash: its account and its own name there (8 hex). */
export function calendarHash(c: Pick<DeviceCalendar, "name" | "internal" | "account" | "accountType">): string {
  return fnv(`${c.accountType}\n${c.account}\n${c.internal || c.name}`).toString(16).padStart(8, "0");
}

/** A calendar's portable key (see above): "family_3fa9c2d1". */
export function calendarKey(c: Pick<DeviceCalendar, "name" | "internal" | "account" | "accountType">): string {
  const slug =
    c.name
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 24)
      .replace(/_+$/, "") || "calendar";
  return `${slug}_${calendarHash(c)}`;
}

/** An event as calendar-events.ts takes it (all day: dates; others: times).
 *  All day: midnight UTC of its days - from a calendar that wrote local
 *  midnight instead, the nearest midnight UTC (that same date). */
function asEvent(e: DeviceEvent): { start: string; end: string; summary: string } {
  const at = (ms: number) => (e.allDay ? isoDay(Math.round(ms / DAY_MS)) : new Date(ms).toISOString());
  return { start: at(e.begin), end: at(Number.isFinite(e.end) ? e.end : e.begin), summary: e.title ?? "" };
}

/** The device's calendars as states, kept current. `wanted`: the calendar
 *  entities on the home's tiles (only their events are read); `changed`:
 *  the states changed - the home publishes them. */
export class CalendarFeed {
  private _states: Record<string, HassEntity> = {};
  private _sig = "[]"; // (no states yet: nothing to tell the home)
  private _wantedSig = "";
  private _day = 0; // (the day the events were read on)
  private _stopWatch?: () => void;
  private _timer?: ReturnType<typeof setInterval>;
  private _dayTimer?: ReturnType<typeof setInterval>;
  private _settle?: ReturnType<typeof setTimeout>;
  private _running?: Promise<void>;
  private _again = false;
  private _stopped = false;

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
    this._stopped = false;
    void this.update();
    this._timer = setInterval(() => void this.update(), REFRESH_MS);
    this._dayTimer = setInterval(() => this._day && dayAt(this.now()) !== this._day && void this.update(), DAY_CHECK_MS);
  }

  stop(): void {
    this._stopped = true;
    this._stopWatch?.();
    this._stopWatch = undefined;
    clearInterval(this._timer);
    clearInterval(this._dayTimer);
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
    if (this._stopped) return Promise.resolve();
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
    const wanted = [...new Set(this.wanted().filter((e) => typeof e === "string" && e.startsWith("calendar.")))];
    this._wantedSig = JSON.stringify(this.wanted());
    const today = dayAt(this.now());
    const states: Record<string, HassEntity> = {};
    if (await this.granted()) {
      if (!this._stopWatch && !this._stopped) {
        try {
          this._stopWatch = this.device.onChange(() => this._soon());
        } catch {
          /* (no change signal on this device: the 15 minutes' reads) */
        }
      }
      const list = await this.device.calendars();
      // a tile's calendar by its hash (renamed since: still found, under the tile's name for it)
      const tileByHash = new Map<string, string>();
      for (const ent of wanted) {
        const h = HASH.exec(ent)?.[1];
        if (h && !tileByHash.has(h)) tileByHash.set(h, ent);
      }
      const ids = new Map<string, [entity: string, name: string]>(); // (device id -> its tile's entity, its name)
      const seen = new Set<string>();
      for (const c of Array.isArray(list) ? list : []) {
        if (!c || typeof c.id !== "string") continue;
        const named = { ...c, name: typeof c.name === "string" ? c.name.trim() : "", account: String(c.account ?? ""), accountType: String(c.accountType ?? "") };
        const hash = calendarHash(named);
        if (seen.has(hash)) continue; // (the same calendar twice - e.g. two accounts' copies: its first)
        seen.add(hash);
        const onTile = tileByHash.get(hash);
        // (hidden in the device's calendar app: not offered - but kept on a tile that shows it)
        if (!c.visible && !onTile) continue;
        const ent = onTile ?? `calendar.${calendarKey(named)}`;
        const name = named.name || named.internal || "Calendar";
        states[ent] = { entity_id: ent, state: "off", attributes: { friendly_name: name } };
        if (onTile) ids.set(c.id, [ent, name]);
      }
      if (ids.size) {
        // (a day either side: all-day ones are in UTC - eventsText keeps the 8 days)
        const from = (today - 1) * DAY_MS;
        const to = (today + DAYS + 1) * DAY_MS;
        const got = await this.device.events([...ids.keys()], from, to);
        const evs = (Array.isArray(got) ? got : []).filter(
          (e) => e && typeof e.calendar === "string" && Number.isFinite(e.begin) && (e.end === undefined || e.end === null || Number.isFinite(e.end)),
        );
        for (const [id, [ent, name]] of ids) {
          const text = eventsText(evs.filter((e) => e.calendar === id).map(asEvent), today);
          const sensor = eventsEntity(ent);
          states[sensor] = {
            entity_id: sensor,
            state: String(text ? text.split(";").length : 0),
            attributes: { calendar: ent, name, events: text },
          };
        }
      }
    }
    this._day = today;
    if (this._stopped) return; // (closed meanwhile: nothing more to tell)
    // (only a real change goes to the home)
    const sig = JSON.stringify(Object.values(states).map((s) => [s.entity_id, s.state, s.attributes]));
    if (sig === this._sig) return;
    this._sig = sig;
    this._states = states;
    this.changed();
  }

  private _soon(): void {
    if (this._stopped) return;
    clearTimeout(this._settle);
    this._settle = setTimeout(() => void this.update(), SETTLE_MS);
  }
}
