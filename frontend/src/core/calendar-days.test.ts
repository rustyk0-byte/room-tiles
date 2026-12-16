// The calendar tile's days worked out here agree with the integration's:
// tests/vectors/calendar.json (written from the Python by
// tests/test_calendar_tile.py).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dayAt, dayStart, daysText, holidaysOn, isoDay, moonPhase, parseIsoDay } from "./calendar-days";

const V = JSON.parse(readFileSync(join(__dirname, "../../../tests/vectors/calendar.json"), "utf8"));

describe("calendar days", () => {
  it("finds every country's holidays on the same days", () => {
    for (const [country, years] of Object.entries(V.holidays as Record<string, Record<string, [string, string][]>>)) {
      for (const [year, want] of Object.entries(years)) {
        const got: [string, string][] = [];
        const first = parseIsoDay(`${year}-01-01`);
        const last = parseIsoDay(`${year}-12-31`);
        for (let d = first; d <= last; d++) for (const key of holidaysOn(country, d)) got.push([isoDay(d), key]);
        got.sort((a, b) => (a[0] + a[1] < b[0] + b[1] ? -1 : 1)); // (by day, then name - as the vectors)
        expect(got, `${country} ${year}`).toEqual(want);
      }
    }
  });

  it("gives each day the same moon", () => {
    for (const m of V.moon as { tz: string; from: string; phases: string }[]) {
      const from = parseIsoDay(m.from);
      let got = "";
      for (let i = 0; i < m.phases.length; i++) got += moonPhase(dayStart(from + i, m.tz), dayStart(from + i + 1, m.tz));
      expect(got, m.tz).toBe(m.phases);
    }
  });

  it("writes the same days text", () => {
    for (const c of V.days as { today: string; tz: string; country: string; text: string }[])
      expect(daysText(parseIsoDay(c.today), c.tz, c.country)).toBe(c.text);
  });

  it("knows the day and its start in a time zone", () => {
    const d = parseIsoDay("2026-03-08"); // (the US clocks change that night)
    expect(new Date(dayStart(d, "America/New_York")).toISOString()).toBe("2026-03-08T05:00:00.000Z");
    expect(new Date(dayStart(d + 1, "America/New_York")).toISOString()).toBe("2026-03-09T04:00:00.000Z");
    expect(isoDay(dayAt(Date.parse("2026-03-09T03:59:00Z"), "America/New_York"))).toBe("2026-03-08");
    expect(isoDay(dayAt(Date.parse("2026-03-09T04:00:00Z"), "America/New_York"))).toBe("2026-03-09");
  });
});
