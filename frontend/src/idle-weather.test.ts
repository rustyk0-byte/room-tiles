import { afterEach, describe, expect, it } from "vitest";
import { render } from "lit";
import "./room-tiles-panel";
import type { HomeAssistant } from "./types";

// When idle > Weather on the clock: a switch, and under it the weather it
// shows (the home's weather entities by name); a home without weather: both
// dimmed, the line says so. The clock reads the weather entity itself.
describe("Weather on the clock", () => {
  afterEach(() => localStorage.clear());

  const setup = (states: Record<string, unknown>) => {
    const panel = document.createElement("room-tiles-panel") as HTMLElement & Record<string, any>;
    panel.hass = { states, entities: {}, connection: { subscribeMessage: async () => async () => {} } } as unknown as HomeAssistant;
    panel._doc = { areas: [], catalog: { entries: [], hidden: [] } };
    panel._setIdle({ sleepS: 30 });
    const draw = () => {
      const el = document.createElement("div");
      render(panel._renderIdle(), el);
      return el;
    };
    return { panel, draw };
  };
  const weather = (name: string, state: string, temperature: number) => ({ state, attributes: { friendly_name: name, temperature } });

  it("a home without weather: dimmed, saying so", () => {
    const { draw } = setup({});
    const el = draw();
    expect(el.querySelector(".idle-weather")!.classList.contains("off")).toBe(true);
    const sub = el.querySelectorAll(".idle-sub")[1]!;
    expect(sub.classList.contains("off")).toBe(true);
    expect(sub.querySelector("option")!.textContent).toBe("No weather in this home");
  });

  it("lists the home's weather by name; the first until one is picked; the clock reads the picked one", () => {
    const { panel, draw } = setup({ "weather.zulu": weather("Airport", "rainy", 41.2), "weather.home": weather("Forecast Home", "sunny", 38.5) });
    let el = draw();
    expect(el.querySelector(".idle-weather")!.classList.contains("off")).toBe(false);
    const sub = () => el.querySelectorAll(".idle-sub")[1]!;
    expect([...sub().querySelectorAll("option")].map((o) => o.textContent)).toEqual(["Airport", "Forecast Home"]);
    expect(sub().classList.contains("off")).toBe(true); // (off until switched on)
    expect(panel._idleWeather()).toBeNull();
    panel._setIdle({ weather: true });
    el = draw();
    expect(sub().classList.contains("off")).toBe(false);
    expect(panel._idleWeather()).toEqual({ icon: "rainy", temp: "41" });
    panel._setIdle({ weatherFrom: "weather.home" });
    expect(panel._idleWeather()).toEqual({ icon: "sunny", temp: "38" });
    panel._setIdle({ weatherFrom: "weather.gone" }); // (gone: the first again)
    expect(panel._idleWeather()).toEqual({ icon: "rainy", temp: "41" });
  });
});
