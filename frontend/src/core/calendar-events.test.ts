// A calendar's events worked out here agree with the integration's:
// tests/vectors/calendar.json (written from the Python by
// tests/test_calendar_tile.py).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseIsoDay } from "./calendar-days";
import { MAX_EVENTS, cleanSummary, eventsText } from "./calendar-events";

const V = JSON.parse(readFileSync(join(__dirname, "../../../tests/vectors/calendar.json"), "utf8"));

describe("calendar events", () => {
  it("writes the same events text", () => {
    const cases = V.events as { today: string; tz: string; events: unknown[]; text: string }[];
    expect(cases.length).toBeGreaterThan(20);
    for (const c of cases) expect(eventsText(c.events, parseIsoDay(c.today), c.tz), JSON.stringify(c.events).slice(0, 200)).toBe(c.text);
  });

  it("keeps a busy calendar's first events only", () => {
    const busy = (V.events as { text: string }[]).at(-1)!;
    expect(busy.text.split(";")).toHaveLength(MAX_EVENTS);
  });

  it("cleans names", () => {
    expect(cleanSummary(undefined)).toBe("");
    expect(cleanSummary("  a \n b ")).toBe("a b");
    expect(cleanSummary("a|b;c")).toBe("a/b,c");
  });
});
