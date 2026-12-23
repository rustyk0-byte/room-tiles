import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// The panels can't ask the browser how a language writes things, so the
// wording files hold those forms (firmware words.cpp format_percent,
// idle_clock.cpp / board_weather.cpp / board_calendar.cpp the dates). These
// keep each file's forms in step with what the dashboard shows.
const DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "i18n");
const LANGS = readdirSync(DIR)
  .filter((f) => f.endsWith(".json"))
  .map((f) => [f.slice(0, -5), JSON.parse(readFileSync(join(DIR, f), "utf8")).strings as Record<string, string>] as const);

describe("each language's own forms", () => {
  it("common.percent is how the browser writes a percent in that language", () => {
    for (const [lang, s] of LANGS) {
      const intl = new Intl.NumberFormat(lang, { style: "percent" }).format(0.45);
      expect([lang, s["common.percent"]?.replace("{n}", "45")]).toEqual([lang, intl]);
    }
  });

  it("common.decimal is the language's decimal mark (the panels' half degrees: 21,5)", () => {
    for (const [lang, s] of LANGS) {
      const intl = new Intl.NumberFormat(lang, { maximumFractionDigits: 1 }).format(21.5);
      expect([lang, `21${s["common.decimal"]}5`]).toEqual([lang, intl]);
    }
  });

  it("seven short weekdays, seven weekdays, twelve months; dates with their parts", () => {
    for (const [lang, s] of LANGS) {
      expect([lang, s["clock.weekdays_short"]?.split(",").length]).toEqual([lang, 7]);
      expect([lang, s["clock.weekdays"]?.split(",").length]).toEqual([lang, 7]);
      expect([lang, s["clock.months"]?.split(",").length]).toEqual([lang, 12]);
      for (const k of ["{day}", "{month}"]) expect([lang, s["clock.month_day"]?.includes(k)]).toEqual([lang, true]);
      for (const k of ["{weekday}", "{day}", "{month}"]) expect([lang, s["clock.date"]?.includes(k)]).toEqual([lang, true]);
    }
  });

  it("short weekdays are the start of the weekday (never another day's)", () => {
    for (const [lang, s] of LANGS) {
      const long = s["clock.weekdays"].split(",");
      s["clock.weekdays_short"].split(",").forEach((short, i) => {
        expect([lang, long[i].toLowerCase().startsWith(short.toLowerCase())]).toEqual([lang, true]);
      });
    }
  });
});
