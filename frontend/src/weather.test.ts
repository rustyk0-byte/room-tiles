import { afterEach, describe, expect, it } from "vitest";
import { loadLanguage, setLanguage } from "./i18n";
import { dayDate, monthDay } from "./calendar";
import { shortDate } from "./idle-clock";
import { clockWeather, conditionIcon, conditionWord, dayLabel, degrees, helperEntity, highLow, hourLabel, parseDays, parseHours, parseNow, weatherArt, wholeDegrees } from "./weather";

describe("weather tile", () => {
  it("reads Room Tiles' sensor for the weather entity", () => {
    expect(helperEntity("weather.forecast_home")).toBe("sensor.room_tiles_weather_forecast_home");
  });

  it("parses the weather now", () => {
    expect(parseNow("rainy|72|74|62|°F")).toEqual({ icon: "rainy", temp: "72", high: "74", low: "62", unit: "°F" });
    expect(parseNow(undefined)).toEqual({ icon: "", temp: "", high: "", low: "", unit: "" });
    expect(parseNow("||||")).toEqual({ icon: "", temp: "", high: "", low: "", unit: "" });
  });

  it("parses the hours and days, skipping what isn't right", () => {
    expect(parseHours("11,cloudy,71,;12,fog,;13,rainy,60,80;bad;x,y,z")).toEqual([
      { hour: 11, icon: "cloudy", temp: "71", chance: "" },
      { hour: 12, icon: "fog", temp: "", chance: "" },
      { hour: 13, icon: "rainy", temp: "60", chance: "80" },
    ]);
    expect(parseDays("2,rainy,74,62;3,sunny,70,;9,sunny,1,1;0,x")).toEqual([
      { wday: 2, icon: "rainy", high: "74", low: "62" },
      { wday: 3, icon: "sunny", high: "70", low: "" },
    ]);
    expect(parseHours("")).toEqual([]);
    expect(parseDays(null)).toEqual([]);
  });

  it("shows temperatures and the high / low", () => {
    expect(degrees("72")).toBe("72°");
    expect(degrees("")).toBe("--");
    expect(highLow(parseNow("sunny|72|74|62|°F"))).toBe("H 74° L 62°");
    expect(highLow(parseNow("sunny|72|||°F"))).toBe("");
  });

  it("labels the hours by the clock's 12 / 24-hour rule", () => {
    expect(hourLabel(0, true)).toBe("12 AM");
    expect(hourLabel(13, true)).toBe("1 PM");
    expect(hourLabel(12, true)).toBe("12 PM");
    expect(hourLabel(7, false)).toBe("07:00");
    expect(hourLabel(15)).toBe("3 PM"); // (English: 12-hour)
  });

  it("labels the days: Today, then short weekdays (0 = Sunday)", () => {
    expect(dayLabel(2, true)).toBe("Today");
    expect(dayLabel(0, false)).toBe("Sun");
    expect(dayLabel(3, false)).toBe("Wed");
  });

  describe("in German", () => {
    afterEach(() => void setLanguage("en"));
    it("the language's own short weekdays and date order", async () => {
      setLanguage("de");
      await loadLanguage("de");
      await Promise.resolve();
      expect(dayLabel(4, false)).toBe("Do");
      expect(shortDate({ wday: 3, day: 23 })).toBe("Mi 23");
      expect(monthDay("2026-12-25")).toBe("25. Dezember");
      expect(dayDate("2026-12-23")).toBe("Mittwoch, 23. Dezember");
    });
  });

  it("dates in English", () => {
    expect(shortDate({ wday: 6, day: 14 })).toBe("Sat 14");
    expect(monthDay("2026-12-25")).toBe("December 25");
    expect(dayDate("2026-12-23")).toBe("Wednesday, December 23");
  });

  it("has a word and a picture for every icon", () => {
    for (const icon of ["sunny", "clear_night", "partly_cloudy", "partly_cloudy_night", "cloudy", "fog", "rainy", "snowy", "sleet", "lightning", "windy", "exceptional"]) {
      expect(conditionWord(icon)).not.toBe(`weather.${icon}`);
      expect(weatherArt(icon)).toBe(`weather_${icon}`);
      expect(weatherArt(icon, true)).toBe(`weather_${icon}_s`);
    }
    expect(conditionWord("")).toBe("");
    expect(weatherArt("")).toBe("");
  });
});

describe("the idle clock's weather", () => {
  it("names HA's conditions as Room Tiles' icons - night ones while the sun is down", () => {
    expect(conditionIcon("partlycloudy")).toBe("partly_cloudy");
    expect(conditionIcon("partlycloudy", true)).toBe("partly_cloudy_night");
    expect(conditionIcon("sunny", true)).toBe("clear_night");
    expect(conditionIcon("pouring", true)).toBe("rainy");
    expect(conditionIcon("hail")).toBe("sleet");
    expect(conditionIcon("something-new")).toBe("");
    expect(conditionIcon(undefined)).toBe("");
  });

  it("rounds as Python does: a half to the even number", () => {
    expect(wholeDegrees(38.4)).toBe("38");
    expect(wholeDegrees(38.5)).toBe("38");
    expect(wholeDegrees(39.5)).toBe("40");
    expect(wholeDegrees(-2.5)).toBe("-2");
    expect(wholeDegrees(-0.4)).toBe("0");
    expect(wholeDegrees("21.6")).toBe("22");
    expect(wholeDegrees(undefined)).toBe("");
    expect(wholeDegrees("")).toBe("");
    expect(wholeDegrees(true)).toBe("");
  });

  it("reads the weather entity itself - nothing while it's unavailable", () => {
    const hass = (states: Record<string, unknown>) => ({ states }) as unknown as Parameters<typeof clockWeather>[0];
    const w = { state: "partlycloudy", attributes: { temperature: 38.6 } };
    expect(clockWeather(hass({ "weather.home": w }), "weather.home")).toEqual({ icon: "partly_cloudy", temp: "39" });
    expect(clockWeather(hass({ "weather.home": w, "sun.sun": { state: "below_horizon", attributes: {} } }), "weather.home")).toEqual({
      icon: "partly_cloudy_night",
      temp: "39",
    });
    expect(clockWeather(hass({ "weather.home": { state: "unavailable", attributes: {} } }), "weather.home")).toBeNull();
    expect(clockWeather(hass({}), "weather.home")).toBeNull();
    expect(clockWeather(hass({ "weather.home": w }), "")).toBeNull();
  });

  it("reads Home weather's own text (the sensor outside's temperature, its night icons)", () => {
    const hass = (states: Record<string, unknown>) => ({ states }) as unknown as Parameters<typeof clockWeather>[0];
    const home = (now: string) => hass({ "sensor.room_tiles_home_weather": { state: "unknown", attributes: { now } } });
    expect(clockWeather(home("clear_night|68|75|60|°F"), "sensor.room_tiles_home_weather")).toEqual({ icon: "clear_night", temp: "68" });
    expect(clockWeather(home("|20|||°C"), "sensor.room_tiles_home_weather")).toEqual({ icon: "", temp: "20" });
    expect(clockWeather(home("||||"), "sensor.room_tiles_home_weather")).toBeNull();
  });
});
