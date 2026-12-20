import { describe, expect, it } from "vitest";
import "./editor";
import type { RtTileEditor } from "./editor";

// A new Calendar tile starts with the home's calendars (Weather and
// calendars); one already there keeps its own.
describe("the tile editor's Calendar tile", () => {
  const editor = (tile?: unknown) => {
    const el = document.createElement("rt-tile-editor") as RtTileEditor & Record<string, any>;
    el.doc = { settings: { idle_calendars: ["calendar.family", "calendar.school"] }, catalog: { entries: [], hidden: [] }, areas: [] };
    Object.defineProperty(el, "_tile", { get: () => tile });
    return el;
  };

  it("a new one: the home's calendars", () => {
    const el = editor();
    el._choose("calendar");
    expect(el._draft.calendars).toEqual(["calendar.family", "calendar.school"]);
  });

  it("one already there: its own", () => {
    const el = editor({ kind: "calendar", calendars: ["calendar.work"], show_names: false });
    el._choose("calendar");
    expect(el._draft.calendars).toEqual(["calendar.work"]);
    expect(el._draft.showNames).toBe(false);
  });
});
