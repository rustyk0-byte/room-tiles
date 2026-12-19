import { afterEach, describe, expect, it } from "vitest";
import { render } from "lit";
import "./room-tiles-panel";
import { agenda, idleLayout, idlePageData, idleWeather } from "./idle-page";
import { defaults as defaultIdle, type IdleSettings } from "./idle-settings";
import type { CalEvent } from "./calendar";
import type { HomeAssistant } from "./types";

const idle = (o: Partial<IdleSettings> = {}): IdleSettings => ({ ...defaultIdle(), ...o });
const weather = (name: string, state: string, temperature: number) => ({ state, attributes: { friendly_name: name, temperature } });
const ev = (start: string, end: string, name: string, allDay = false, cal = 0): CalEvent => ({ start, end, name, allDay, cal });

describe("the idle page's layout", () => {
  it("the clock alone until something is beside it", () => {
    expect(idleLayout(idle({ mode: "analog", small: true }), true)).toEqual({ face: "analog", small: false, weatherOnClock: false, parts: [] });
  });

  it("weather on the clock only in a home with weather", () => {
    expect(idleLayout(idle({ weather: "clock" }), true).weatherOnClock).toBe(true);
    expect(idleLayout(idle({ weather: "clock" }), false).weatherOnClock).toBe(false);
    expect(idleLayout(idle({ weather: "beside" }), false).parts).toEqual([]);
  });

  it("the parts beside: the weather over the calendar", () => {
    expect(idleLayout(idle({ weather: "beside", calendar: true }), true).parts).toEqual(["weather", "calendar"]);
    expect(idleLayout(idle({ calendar: true }), true).parts).toEqual(["calendar"]);
  });

  it("a small clock is the digital line, whatever face is kept for Big", () => {
    const l = idleLayout(idle({ mode: "theme", face: "theme", small: true, calendar: true }), false);
    expect(l).toEqual({ face: "digital", small: true, weatherOnClock: false, parts: ["calendar"] });
  });
});

describe("the agenda", () => {
  const now = "2026-12-18T14:30";
  it("the rest of today (Now for one going on), then tomorrow", () => {
    const rows = agenda(
      [
        ev("2026-12-18T09:00", "2026-12-18T10:00", "Gone"),
        ev("2026-12-18T14:00", "2026-12-18T15:00", "Going on"),
        ev("2026-12-18", "2026-12-19", "Holiday", true),
        ev("2026-12-18T17:00", "2026-12-18T18:00", "Later"),
        ev("2026-12-19T08:00", "2026-12-19T09:00", "Tomorrow's"),
      ],
      now,
      true,
    );
    expect(rows.map((r) => r.day ?? (r.none ? "none" : `${r.time} ${r.event!.name}`))).toEqual([
      "Today",
      "Now Going on",
      "All day Holiday",
      "5:00 PM Later",
      "Tomorrow",
      "8:00 AM Tomorrow's",
    ]);
  });

  it("nothing left today says so; an empty tomorrow has no heading", () => {
    const rows = agenda([ev("2026-12-18T09:00", "2026-12-18T10:00", "Gone")], now);
    expect(rows).toEqual([{ day: "Today" }, { none: true }]);
  });
});

describe("the whole home's idle choices", () => {
  const hass = (states: Record<string, unknown>) => ({ states, entities: {}, config: { time_zone: "UTC" } }) as unknown as HomeAssistant;

  it("the weather picked, else the first by name, else none", () => {
    const h = hass({ "weather.zulu": weather("Airport", "rainy", 41), "weather.home": weather("Forecast Home", "sunny", 38) });
    expect(idleWeather(h, undefined)).toBe("weather.zulu");
    expect(idleWeather(h, { idle_weather: "weather.home" } as never)).toBe("weather.home");
    expect(idleWeather(h, { idle_weather: "weather.gone" } as never)).toBe("weather.zulu");
    expect(idleWeather(hass({}), undefined)).toBe("");
  });

  it("the page reads the helper sensors: weather beside, the picked calendars' events", () => {
    const h = hass({
      "weather.home": weather("Home", "sunny", 38),
      "sensor.room_tiles_weather_home": { state: "ok", attributes: { now: "sunny|38|45|30|°F", hours: "15,sunny,40,0;16,cloudy,39,10" } },
      "calendar.family": { state: "off", attributes: { friendly_name: "Family" } },
      "sensor.room_tiles_calendar_family": { state: "1", attributes: { events: "2026-12-18T17:00|2026-12-18T18:00|Dinner" } },
    });
    const settings = { idle_calendars: ["calendar.family"], idle_times_only: true } as never;
    const d = idlePageData(h, settings, idle({ weather: "beside", calendar: true }), () => null, new Date("2026-12-18T14:30:00Z"));
    expect(d.layout.parts).toEqual(["weather", "calendar"]);
    expect(d.weather!.now).toEqual({ icon: "sunny", temp: "38", high: "45", low: "30", unit: "°F" });
    expect(d.weather!.hours.map((x) => x.hour)).toEqual([15, 16]);
    expect(d.events!.map((e) => e.name)).toEqual(["Dinner"]);
    expect(d.timesOnly).toBe(true);
    // (no calendars picked: null - the part shows the hint)
    expect(idlePageData(h, {} as never, idle({ calendar: true }), () => null).events).toBeNull();
    // (on the clock: the clock's weather, no part)
    const c = idlePageData(h, settings, idle({ weather: "clock" }), (w) => ({ icon: w, temp: "38" }));
    expect(c.clockWeather).toEqual({ icon: "weather.home", temp: "38" });
    expect(c.weather).toBeNull();
  });
});

// When idle: every row always there; the ones that don't apply dimmed.
describe("the When idle dialog", () => {
  afterEach(() => localStorage.clear());

  const setup = (states: Record<string, unknown>, o: Partial<IdleSettings> = {}) => {
    const panel = document.createElement("room-tiles-panel") as HTMLElement & Record<string, any>;
    panel.hass = { states, entities: {}, connection: { subscribeMessage: async () => async () => {} } } as unknown as HomeAssistant;
    panel._doc = { areas: [], catalog: { entries: [], hidden: [] }, settings: {} };
    panel._setIdle({ sleepS: 30, ...o });
    const draw = () => {
      const el = document.createElement("div");
      render(panel._renderIdle(), el);
      return el;
    };
    // (the menu's Idle settings: the whole home's)
    const drawHome = () => {
      const el = document.createElement("div");
      render(panel._renderHomeIdle(), el);
      return el;
    };
    return { panel, draw, drawHome };
  };
  const rowOf = (el: HTMLElement, label: string) => [...el.querySelectorAll(".setting")].find((r) => r.querySelector(".label")?.textContent === label)!;
  const on = (row: Element) => [...row.querySelectorAll(".segmented button.on")].map((b) => b.textContent);

  it("a home without weather: the weather rows dimmed, saying so", () => {
    const { draw, drawHome } = setup({});
    expect(rowOf(draw(), "Weather").classList.contains("off")).toBe(true);
    const home = drawHome();
    expect(rowOf(home, "Weather from").classList.contains("off")).toBe(true);
    expect(rowOf(home, "Weather from").querySelector("option")!.textContent).toBe("No weather in this home");
  });

  it("the Clock group dimmed unless Show is Clock", () => {
    const { panel, draw } = setup({});
    expect(draw().querySelector(".idle-clock-group")!.classList.contains("off")).toBe(false);
    panel._setIdle({ mode: "tiles" });
    expect(draw().querySelector(".idle-clock-group")!.classList.contains("off")).toBe(true);
    expect(on(draw().querySelector(".idle-show")!)).toEqual(["Tiles, dimmed"]);
  });

  it("Clock size dimmed until something is beside; Small shows the face as Digital, dimmed", () => {
    const { panel, draw } = setup({}, { mode: "analog", face: "analog" });
    expect(rowOf(draw(), "Clock size").classList.contains("off")).toBe(true);
    panel._setIdle({ calendar: true, small: true });
    const el = draw();
    expect(rowOf(el, "Clock size").classList.contains("off")).toBe(false);
    expect(on(rowOf(el, "Clock size"))).toEqual(["Small"]);
    expect(rowOf(el, "Face").classList.contains("off")).toBe(true);
    expect(on(rowOf(el, "Face"))).toEqual(["Digital"]);
    // (Big again: the face picked comes back)
    panel._setIdle({ small: false });
    expect(on(rowOf(draw(), "Face"))).toEqual(["Analog"]);
  });

  it("the home's weather and calendars are in Idle settings, not in When idle", () => {
    const { draw, drawHome } = setup({ "calendar.family": { state: "off", attributes: { friendly_name: "Family" } } });
    expect(rowOf(draw(), "Weather from")).toBeUndefined();
    expect(draw().querySelector(".cal-pick")).toBeNull();
    expect(drawHome().querySelector(".menu-title")!.textContent).toBe("Idle settings");
  });

  it("the home's weather by name; the calendars to pick", () => {
    const { drawHome: draw } = setup({
      "weather.zulu": weather("Airport", "rainy", 41),
      "weather.home": weather("Forecast Home", "sunny", 38),
      "calendar.family": { state: "off", attributes: { friendly_name: "Family" } },
    });
    const el = draw();
    expect([...rowOf(el, "Weather from").querySelectorAll("option")].map((o) => o.textContent)).toEqual(["Airport", "Forecast Home"]);
    expect([...el.querySelectorAll(".cal-pick")].map((p) => p.textContent!.trim())).toEqual(["Family"]);
  });
});
