// The apps' house rules against the integration's own: every case in
// tests/vectors/house.json (written from the Python by
// tests/test_house_vectors.py) must come out the same here.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Item } from "./boards";
import { HouseError, applyEdit, catalogAdd, catalogNew, fillArea, flagShortNames, followEntityName, pruneLights, syncAreaList, type HomeArea, type House, type HouseHome } from "./house";

/* eslint-disable @typescript-eslint/no-explicit-any */
const CASES: Record<string, any[]> = JSON.parse(readFileSync(join(__dirname, "../../../tests/vectors/house.json"), "utf8"));

const house = (doc: Partial<House>): House => ({
  areas: [],
  catalog: { entries: [], hidden: [] },
  settings: { auto_add_areas: false, auto_update_panels: true },
  ...structuredClone(doc),
});

/** The home the cases' edits see (tests/test_house_vectors.py: each area's
 *  items; HOME_ENTITIES, else what the catalog knows). */
function home(h: House, items: Record<string, [Item | null, Item[]]>, lang: string): HouseHome {
  const entities = CASES.edit_entities as unknown as Record<string, [string | null, string]>;
  return {
    items: (a) => items[a.id] ?? [null, []],
    entity(id) {
      const [kind, name] = entities[id] ?? [h.catalog.entries.find((e) => e.entity === id)?.kind ?? null, id];
      return { kind, name };
    },
    lang,
  };
}

describe("house rules match the integration", () => {
  it("has the cases", () => {
    for (const k of ["sync", "fill", "catalog_new", "catalog_add", "edits", "home_rules"]) expect(CASES[k].length).toBeGreaterThan(5);
  });

  it.each(CASES.edits.map((c, i) => [i, c.edit, c]))("edit %i %s", (_, __, c) => {
    const h = house(c.doc);
    const run = () => applyEdit(h, c.edit, structuredClone(c.data), home(h, c.home ?? {}, c.lang));
    if (c.error) {
      expect(run).toThrow(HouseError);
      return;
    }
    const got = run();
    expect([...got.sections].sort()).toEqual(c.sections);
    expect(h.areas).toEqual(c.areas);
    expect(h.catalog).toEqual(c.catalog);
    expect(h.settings).toEqual(c.settings);
    expect(got.answer).toEqual(c.answer);
  });

  it.each(CASES.sync.map((c, i) => [i, c]))("sync %i", (_, c) => {
    const h = house(c.doc);
    const { changed, added } = syncAreaList(h, c.home as HomeArea[], c.first_setup, c.lang);
    expect(changed).toBe(c.changed);
    expect(added.map((a) => a.id)).toEqual(c.added);
    expect(h.areas).toEqual(c.areas);
    expect(h.settings).toEqual(c.settings);
  });

  it.each(CASES.fill.map((c, i) => [i, c]))("fill %i", (_, c) => {
    const h = house(c.doc);
    const sections = fillArea(h, h.areas[0], c.first as Item | null, c.items as Item[], c.lang);
    expect([...sections].sort()).toEqual(c.sections);
    expect(h.areas).toEqual(c.areas);
    expect(h.catalog).toEqual(c.catalog);
  });

  it.each(CASES.catalog_new.map((c, i) => [i, c]))("catalog_new %i", (_, c) => {
    const h = house(c.doc);
    const sections = catalogNew(h, c.new, c.lang);
    expect([...sections].sort()).toEqual(c.sections);
    expect(h.catalog).toEqual(c.catalog);
  });

  it.each(CASES.catalog_add.map((c, i) => [i, c]))("catalog_add %i", (_, c) => {
    const h = house({ catalog: c.catalog_in });
    const [entity, kind, full, short, auto, lang] = c.args;
    if (c.error) {
      expect(() => catalogAdd(h, entity, kind, full, short, auto, lang)).toThrow(HouseError);
      return;
    }
    const [sections] = catalogAdd(h, entity, kind, full, short, auto, lang);
    expect(sections).toEqual(c.sections);
    expect(h.catalog).toEqual(c.catalog);
  });

  it.each(CASES.home_rules.map((c, i) => [i, c]))("as the home changes %i", (_, c) => {
    const h = house(c.doc);
    expect(flagShortNames(h)).toBe(c.flagged);
    expect(pruneLights(h, c.index, (e) => c.exists.includes(e))).toEqual(c.dropped);
    expect([...new Set(c.renamed.flatMap(([e, name]: [string, string]) => followEntityName(h, e, name, c.lang)))].sort()).toEqual(c.followed);
    expect(h.areas).toEqual(c.areas);
    expect(h.catalog).toEqual(c.catalog);
  });
});
