import { afterEach, describe, expect, it } from "vitest";
import { render } from "lit";
import "./room-tiles-panel";
import { agenda, besideChange, homeWeather, idleLayout, idlePageData, idleWeather, outdoorSensors } from "./idle-page";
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

  it("the second part going Beside makes the clock Small - Big can be picked again after", () => {
    const s = idle({ weather: "beside" });
    expect(besideChange(s, { calendar: true }, true)).toEqual({ calendar: true, small: true });
    expect(besideChange(idle({ calendar: true }), { weather: "beside" }, true)).toEqual({ weather: "beside", small: true });
    // (one Beside, both already, or no weather in the home: the size as it is)
    expect(besideChange(idle(), { calendar: true }, true)).toEqual({ calendar: true });
    expect(besideChange(idle({ weather: "beside", calendar: true }), { weather: "beside" }, true)).toEqual({ weather: "beside" });
    expect(besideChange(s, { calendar: true }, false)).toEqual({ calendar: true });
    expect(besideChange(idle({ weather: "beside", calendar: true, small: true }), { small: false }, true)).toEqual({ small: false });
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
      "sensor.room_tiles_home_weather": { state: "ok", attributes: { now: "sunny|38|45|30|°F", hours: "15,sunny,40,0;16,cloudy,39,10" } },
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
    expect(c.clockWeather).toEqual({ icon: "sensor.room_tiles_home_weather", temp: "38" });
    expect(c.weather).toBeNull();
  });

  it("the hours show their chance of rain / snow where they have one", async () => {
    const h = hass({
      "weather.home": weather("Home", "rainy", 38),
      "sensor.room_tiles_home_weather": { state: "ok", attributes: { now: "rainy|38|45|30|°F", hours: "15,rainy,40,60;16,cloudy,39," } },
    });
    const d = idlePageData(h, {} as never, idle({ weather: "beside" }), () => null, new Date("2026-12-18T14:30:00Z"));
    const el = document.createElement("rt-idle-page") as HTMLElement & { data: () => unknown; updateComplete: Promise<boolean> };
    el.data = () => d;
    document.body.appendChild(el);
    try {
      await el.updateComplete;
      const chances = [...el.shadowRoot!.querySelectorAll(".strip .cell")].map((c) => c.querySelector(".chance")?.textContent ?? "");
      expect(chances.slice(0, 2)).toEqual(["60%", ""]);
    } finally {
      el.remove();
    }
  });

  it("the idle page's weather is Home weather: with a forecast or a sensor outside that's there", () => {
    const home = { "sensor.room_tiles_home_weather": { state: "unknown", attributes: {} } };
    expect(homeWeather(hass(home), {} as never)).toBe("");
    expect(homeWeather(hass({ ...home, "weather.home": weather("Home", "sunny", 38) }), {} as never)).toBe("sensor.room_tiles_home_weather");
    const air = { "sensor.air_temp": { state: "71", attributes: { device_class: "temperature" } } };
    expect(homeWeather(hass({ ...home, ...air }), { home_temperature: "sensor.air_temp" } as never)).toBe("sensor.room_tiles_home_weather");
    expect(homeWeather(hass(home), { home_temperature: "sensor.air_temp" } as never)).toBe(""); // (not there)
    // (a home without Home weather - Google homes: none)
    expect(homeWeather(hass({ "weather.home": weather("Home", "sunny", 38) }), {} as never)).toBe("");
  });

  it("the sensors outside to pick: temperature ones, named like outside first, then by name", () => {
    const t = (name: string) => ({ state: "70", attributes: { friendly_name: name, device_class: "temperature" } });
    const h = hass({
      "sensor.bedroom": t("Bedroom Temperature"),
      "sensor.air_temp": t("Air Temp"),
      "sensor.zone": t("Back Porch"),
      "sensor.humidity": { state: "40", attributes: { friendly_name: "Humidity", device_class: "humidity" } },
      "sensor.room_tiles_home_weather": t("Room Tiles home weather"),
    });
    expect(outdoorSensors(h).map(([e]) => e)).toEqual(["sensor.air_temp", "sensor.zone", "sensor.bedroom"]);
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
    const { draw, drawHome } = setup({ "sensor.room_tiles_home_weather": { state: "unknown", attributes: {} } });
    expect(rowOf(draw(), "Home weather").classList.contains("off")).toBe(true);
    const home = drawHome();
    expect(rowOf(home, "Forecast from").classList.contains("off")).toBe(true);
    expect(rowOf(home, "Forecast from").querySelector("option")!.textContent).toBe("No weather in this home");
    expect(home.querySelector(".home-weather-note")!.textContent).toContain("Add weather to see the forecast");
    // (Temperature from is there all the same)
    expect(rowOf(home, "Temperature from").classList.contains("off")).toBe(false);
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

  it("the home's weather and calendars are in Weather and calendars, not in When idle", () => {
    const { draw, drawHome } = setup({ "calendar.family": { state: "off", attributes: { friendly_name: "Family" } } });
    expect(rowOf(draw(), "Forecast from")).toBeUndefined();
    expect(draw().querySelector(".cal-pick")).toBeNull();
    expect(drawHome().querySelector(".menu-title")!.textContent).toBe("Weather and calendars");
  });

  it("the home's weather by name; the calendars to pick", () => {
    const { drawHome: draw } = setup({
      "weather.zulu": weather("Airport", "rainy", 41),
      "weather.home": weather("Forecast Home", "sunny", 38),
      "calendar.family": { state: "off", attributes: { friendly_name: "Family" } },
    });
    const el = draw();
    expect([...rowOf(el, "Forecast from").querySelectorAll("option")].map((o) => o.textContent)).toEqual(["Airport", "Forecast Home"]);
    expect([...rowOf(el, "Temperature from").querySelectorAll("option")].map((o) => o.textContent)).toEqual(["The forecast"]);
    expect(el.querySelector(".home-weather-note")!.textContent).toContain("Shown on idle screens");
    expect([...el.querySelectorAll(".cal-pick")].map((p) => p.textContent!.trim())).toEqual(["Family"]);
  });
});
