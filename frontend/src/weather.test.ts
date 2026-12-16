import { describe, expect, it } from "vitest";
import { conditionWord, dayLabel, degrees, helperEntity, highLow, hourLabel, parseDays, parseHours, parseNow, weatherArt } from "./weather";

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
