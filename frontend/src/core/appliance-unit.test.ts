// The apps' appliance memory against the integration's own: every case in
// tests/vectors/appliance_units.json (written from the Python by
// tests/test_appliance_unit_vectors.py) must come out the same here.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PRESETS } from "./appliance-states";
import { UnitLogic } from "./appliance-unit";

interface Case {
  preset: string;
  finished: string;
  overrides: Record<string, string>;
  door_clears: boolean;
  steps: [string, ...unknown[]][];
  after: { shown: string; phase: string; running: boolean }[];
}
const CASES: Case[] = JSON.parse(readFileSync(join(__dirname, "../../../tests/vectors/appliance_units.json"), "utf8")).cases;

describe("appliance memory = the integration's", () => {
  it("has cases", () => expect(CASES.length).toBeGreaterThan(50));
  for (const [n, c] of CASES.entries()) {
    it(`${n}: ${c.preset} ${c.finished} ${c.steps.map((s) => s.join(" ")).join(", ")}`, () => {
      const logic = new UnitLogic(PRESETS[c.preset], c.finished, c.overrides, c.door_clears);
      c.steps.forEach((step, i) => {
        if (step[0] === "raw") logic.update(step[1] as string);
        else if (step[0] === "door") logic.setDoor(step[1] as boolean);
        else if (step[0] === "clear") logic.clear();
        else if (step[0] === "restore") logic.restore(step[1] as string, step[2] as boolean);
        expect({ shown: logic.shown, phase: logic.phase, running: logic.running }, `step ${i}`).toEqual(c.after[i]);
      });
    });
  }
});
