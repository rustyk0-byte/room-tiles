import { describe, expect, it } from "vitest";
import { withWeather } from "./idle-clock";

describe("the theme clock's order", () => {
  it("keeps the weather where the theme puts it", () => {
    expect(withWeather(["face", "weather", "date", "hour", "minute"])).toEqual(["face", "weather", "date", "hour", "minute"]);
  });

  it("puts a weather left out right after the date - no date: after the face", () => {
    expect(withWeather(["face", "date", "hour", "minute", "cap"])).toEqual(["face", "date", "weather", "hour", "minute", "cap"]);
    expect(withWeather(["hour", "minute", "face"])).toEqual(["hour", "minute", "face", "weather"]);
  });
});
