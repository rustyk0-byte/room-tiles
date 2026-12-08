// The report scrubber (report.ts) against the integration's report.py: every
// case in tests/vectors/report.json (written from the Python by
// tests/test_report_vectors.py) must come out the same here.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { descriptionWarnings, feedbackPreview, issue, scrub, summary, words } from "./report";

const cases: {
  scrub: { name: string; doc: Record<string, unknown>; secrets: string[]; out: unknown; dropped: [string, string][]; summary: string[] }[];
  warnings: { text: string; secrets: string[]; out: unknown }[];
  words: { text: string; out: string[] }[];
  issue: { doc: Record<string, unknown>; kind: string; out: unknown }[];
} = JSON.parse(readFileSync(join(__dirname, "../../../tests/vectors/report.json"), "utf8"));

describe("report scrubber = report.py", () => {
  for (const c of cases.scrub)
    it(`scrub: ${c.name}`, () => {
      const done = scrub(c.doc, c.secrets);
      expect(done.doc).toEqual(c.out);
      expect(done.dropped).toEqual(c.dropped);
      expect(summary(done.doc)).toEqual(c.summary);
    });
  it("what the user wrote: pointed out the same", () => {
    for (const c of cases.warnings) expect(descriptionWarnings(c.text, c.secrets), c.text).toEqual(c.out);
  });
  it("the home's words: the same", () => {
    for (const c of cases.words) expect([...words(c.text)].sort(), c.text).toEqual(c.out);
  });
  it("the GitHub issue: the same", () => {
    for (const c of cases.issue) expect(issue(c.doc, c.kind), c.kind).toEqual(c.out);
  });
});

describe("feedback from a home with no Home Assistant", () => {
  it("scrubbed with the home's words; Room Tiles' version and the smart home added; a panel left to HA", () => {
    const p = feedbackPreview(
      "bug",
      { description: "The Porch Light tile at the Smith house", where: "dashboard", panel_device: "abc", errors: [{ ago_s: 3, message: "light.porch_light failed in Smith house", where: "app.js:1:2" }] },
      ["Smith house", "smith", "Porch Light"],
      { room_tiles: "0.1.13", smart_home: "google_home" },
    );
    expect(p.report).toEqual({
      description: "The Porch Light tile at the Smith house",
      where: "dashboard",
      errors: [{ ago_s: 3, message: "<entity> failed in <name>", where: "app.js:1:2" }],
      kind: "bug",
      room_tiles: "0.1.13",
      smart_home: "google_home",
    });
    expect(p.summary).toEqual(["report.has.version", "report.has.smart_home", "report.has.description", "report.has.where", "report.has.errors"]);
    expect(p.warnings.map((w) => w.why)).toEqual(["name", "name"]);
    expect(p.issue.title).toBe("Bug: The Porch Light tile at the Smith house");
    expect(p.issue.template).toBe("bug.yml");
  });
});
