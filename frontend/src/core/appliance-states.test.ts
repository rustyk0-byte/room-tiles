// The apps' appliance reading rules against the integration's own: every case
// in tests/vectors/appliance_states.json (written from the Python by
// tests/test_appliance_vectors.py) must come out the same here.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PRESETS, classify, known, livePhase, minutesLeft, statusWord } from "./appliance-states";

interface Cases {
  now: string;
  overrides: Record<string, string>;
  presets: Record<
    string,
    {
      words: Record<string, unknown>;
      states: { raw: string; phase: string | null; known: boolean; with_overrides: string | null; word?: unknown }[];
      times: { raw: string; phase: string; value: string | null; unit: string | null; value_changed_s: number | null; raw_changed_s: number | null; minutes: number | null }[];
    }
  >;
}
const CASES: Cases = JSON.parse(readFileSync(join(__dirname, "../../../tests/vectors/appliance_states.json"), "utf8"));
const NOW = new Date(CASES.now);
const at = (s: number | null) => (s === null ? null : new Date(NOW.getTime() + s * 1000));

describe("appliance reading rules = the integration's", () => {
  it("every preset is here, and only those", () => {
    expect(Object.keys(PRESETS).sort()).toEqual(Object.keys(CASES.presets).sort());
  });

  for (const [id, c] of Object.entries(CASES.presets)) {
    it(`${id}: raw states, their words, time left`, () => {
      const p = PRESETS[id];
      for (const s of c.states) {
        expect(classify(p, s.raw), `classify ${s.raw}`).toBe(s.phase);
        expect(known(p, s.raw), `known ${s.raw}`).toBe(s.known);
        expect(classify(p, s.raw, CASES.overrides), `overrides ${s.raw}`).toBe(s.with_overrides);
        if ("word" in s) expect(statusWord(p, s.phase!, s.raw), `word ${s.raw}`).toEqual(s.word);
      }
      for (const [phase, word] of Object.entries(c.words))
        expect(phase === "door_open_drawer" ? statusWord(p, "door_open", null, true) : statusWord(p, phase, null), phase).toEqual(word);
      for (const t of c.times)
        expect(minutesLeft(p, t.phase, t.raw, t.value, t.unit, NOW, at(t.value_changed_s), at(t.raw_changed_s)), JSON.stringify(t)).toBe(t.minutes);
    });
  }

  it("live: what the unit does now - never Done or Waiting (no memory)", () => {
    const p = PRESETS.matter_washer;
    expect(["stopped", "running", "paused", "error", "unknown"].map((r) => livePhase(p, r))).toEqual(["idle", "washing", "paused", "error", null]);
  });
});
