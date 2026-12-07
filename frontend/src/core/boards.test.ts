// The apps' board, tile kind and short name rules against the integration's
// own: every case in tests/vectors/boards.json (written from the Python by
// tests/test_board_vectors.py) must come out the same here.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LAYOUTS, areaOrder, boardItems, boardOrder, pick, startLayout, type Item } from "./boards";
import { inferKind } from "./kinds";
import { DEFAULT_WIDTH, MAX_SHORT_NAME, RULES, ROBOTO_400, TILE_NAME_PX, suggest } from "./short-name";
import type { Layout } from "../types";

interface Board {
  items: Item[];
  first: Item | null;
  photo: boolean;
  order: string[];
  start: Layout;
  [k: string]: unknown;
}
const CASES: {
  max_short_name: number;
  tile_name_px: number;
  layouts: Record<string, number>;
  languages: string[];
  widths: { table: Record<string, number>; default: number };
  kinds: [string, Record<string, unknown> | null, string | null][];
  short_names: [string, string, string, boolean][];
  areas: [string[], [string, string, string | null][]][];
  boards: Board[];
} = JSON.parse(readFileSync(join(__dirname, "../../../tests/vectors/boards.json"), "utf8"));

const ids = (items: Item[]) => items.map((i) => i[0]);

describe("the rules' constants = the integration's", () => {
  it("limits, layouts, languages, font widths", () => {
    expect(MAX_SHORT_NAME).toBe(CASES.max_short_name);
    expect(TILE_NAME_PX).toBe(CASES.tile_name_px);
    expect(LAYOUTS).toEqual(CASES.layouts);
    expect(Object.keys(RULES).sort()).toEqual(CASES.languages);
    expect(ROBOTO_400).toEqual(CASES.widths.table);
    expect(DEFAULT_WIDTH).toBe(CASES.widths.default);
  });
});

describe("tile kinds = kinds.py infer_kind", () => {
  for (const [eid, attrs, kind] of CASES.kinds)
    it(`${eid} ${JSON.stringify(attrs)}`, () => expect(inferKind(eid, attrs) ?? null).toBe(kind));
});

describe("short names = shortnames.py suggest", () => {
  it("every name in every language", () => {
    const wrong = CASES.short_names.filter(([name, lang, short, review]) => {
      const [s, r] = suggest(name, lang);
      return s !== short || r !== review;
    });
    expect(wrong.map(([name, lang, short, review]) => [name, lang, short, review, ...suggest(name, lang)])).toEqual([]);
  });
});

describe("area order = sync.py area_order", () => {
  it("by floor, then name", () => {
    for (const [want, areas] of CASES.areas)
      expect(areaOrder(areas.map(([id, name, floor]) => ({ id, name, floor }))).map((a) => a.id)).toEqual(want);
  });
});

describe("automatic boards = defaults.py", () => {
  CASES.boards.forEach((c, n) => {
    it(`case ${n}: ${c.items.length} items${c.first ? ", area lights" : ""}${c.photo ? ", photo" : ""}`, () => {
      const ordered = boardOrder(c.items);
      expect(ids(ordered), "board_order").toEqual(c.order);
      for (const [layout, count] of Object.entries(LAYOUTS)) {
        const slots = count - (c.first ? 1 : 0) - (c.photo ? 1 : 0);
        expect(ids(pick(ordered, slots)), `pick ${layout}`).toEqual(c[`pick_${layout}`]);
        expect(ids(pick(c.items, slots)), `pick unordered ${layout}`).toEqual(c[`pick_raw_${layout}`]);
        expect(ids(boardItems(c.first, ordered, count, c.photo)), `board_items ${layout}`).toEqual(c[`board_${layout}`]);
      }
      expect(startLayout(c.first, ordered, c.photo), "start_layout").toBe(c.start);
    });
  });
});
