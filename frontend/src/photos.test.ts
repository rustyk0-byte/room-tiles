// Room photos on the dashboard: an area's photos (order = swipe order),
// and the crop - always the panels' shape, inside the picture.
import { describe, expect, it } from "vitest";
import { PHOTO_ASPECT, RtPhotoCrop, areaPhotos, reorder } from "./photos";
import type { PhotoData, RoomTilesDoc } from "./types";

const photo = (id: string, area: string): PhotoData => ({
  id,
  name: id,
  file: `${id}-0123abcd.jpg`,
  size: [2048, 1104],
  area,
  markers: [],
  links: [],
  pins: [],
  tiles: [],
});

describe("an area's photos", () => {
  const all = [photo("a1", "office"), photo("b1", "hall"), photo("a2", "office"), photo("a3", "office")];
  it("in the doc's order", () => {
    expect(areaPhotos({ photos: all } as unknown as RoomTilesDoc, "office").map((p) => p.id)).toEqual(["a1", "a2", "a3"]);
  });
  it("reordered in place - the other areas' photos stay where they are", () => {
    expect(reorder(all, "office", ["a3", "a1", "a2"])).toEqual(["a3", "b1", "a1", "a2"]);
  });
});

describe("the crop", () => {
  const crop = () => {
    const c = new RtPhotoCrop() as unknown as {
      _ratio: number;
      _frame?: { x: number; y: number; w: number };
      _loaded(e: Event): void;
      _h(w: number): number;
      _drag?: unknown;
      _move(e: PointerEvent): void;
      renderRoot: { querySelector(s: string): { getBoundingClientRect(): DOMRect } | null };
    };
    return c;
  };
  const load = (c: ReturnType<typeof crop>, w: number, h: number) =>
    c._loaded({ target: { naturalWidth: w, naturalHeight: h } } as unknown as Event);

  it("starts as the largest frame in the panels' shape, centered", () => {
    const c = crop();
    load(c, 4032, 3024); // (a phone photo, 4:3)
    const f = c._frame!;
    expect(f.w).toBeCloseTo(1);
    expect(c._h(f.w)).toBeCloseTo((4032 / 3024) / PHOTO_ASPECT);
    expect(f.y).toBeCloseTo((1 - c._h(1)) / 2);
    // the frame's shape in pixels is the panels'
    expect((f.w * 4032) / (c._h(f.w) * 3024)).toBeCloseTo(PHOTO_ASPECT);
  });

  it("a portrait photo: full height can't fit - full width, centered", () => {
    const c = crop();
    load(c, 3024, 4032);
    const f = c._frame!;
    expect(f.w).toBeCloseTo(1);
    expect(f.y + c._h(f.w)).toBeLessThanOrEqual(1);
  });

  it("a corner drag keeps the shape and the opposite corner, and stays inside", () => {
    const c = crop();
    load(c, 4000, 3000);
    c._frame = { x: 0.25, y: 0.25, w: 0.5 };
    c.renderRoot = { querySelector: () => ({ getBoundingClientRect: () => ({ width: 400, height: 300 }) as DOMRect }) };
    c._drag = { mode: "se", x0: 0, y0: 0, f: { x: 0.25, y: 0.25, w: 0.5 } };
    c._move({ clientX: 1000, clientY: 1000 } as PointerEvent); // (far past the edge)
    const f = c._frame!;
    expect(f.x).toBeCloseTo(0.25);
    expect(f.y).toBeCloseTo(0.25);
    expect(f.x + f.w).toBeLessThanOrEqual(1 + 1e-9);
    expect(f.y + c._h(f.w)).toBeLessThanOrEqual(1 + 1e-9);
  });
});
