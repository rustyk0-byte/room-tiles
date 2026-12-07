// Room photos on the dashboard: an area's photos (order = swipe order),
// and the crop - always the panels' shape, inside the picture.
import { describe, expect, it } from "vitest";
import { PHOTO_ASPECT, RtPhotoCrop, areaPhotos, fitFor, freePhotoName, photoMap, photoNameProblem, photoPath, photosFull, refusal, reorder, viewBox } from "./photos";
import type { PhotoData, RoomTilesDoc } from "./types";

const photo = (id: string, area: string): PhotoData => ({
  id,
  name: id,
  file: `${id}-0123abcd.jpg`,
  size: [2048, 1104],
  area,
  crop: [0, 0, 2048, 1104],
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

// MIRRORED: the same cases as tests/test_photos.py test_each_screen_shows_the_frame_widened
describe("what a screen shows", () => {
  const near = (got: number[], want: number[]) => got.forEach((v, i) => expect(v).toBeCloseTo(want[i], 6));
  it("the panels' shape: just the frame", () => {
    near(viewBox([2560, 1920], [1000, 600, 1024, 552], [1024, 552]), [1000, 600, 2024, 1152]);
  });
  it("a 4:3 screen: the picture above and below the frame", () => {
    near(viewBox([2560, 1920], [1000, 600, 1024, 552], [800, 600]), [1000, 492, 2024, 1260]);
  });
  it("at the picture's edge: moved to stay inside", () => {
    near(viewBox([2560, 1920], [1000, 0, 1024, 552], [1280, 800]), [1000, 0, 2024, 640]);
  });
  it("the picture ran out: the frame trimmed", () => {
    near(viewBox([1100, 1000], [0, 0, 1024, 552], [2000, 552]), [0, 124.2, 1100, 427.8]);
  });
  it("no frame: the whole picture", () => {
    near(viewBox([1000, 500], [0, 0, 0, 0], [1000, 500]), [0, 0, 1000, 500]);
  });
  it("a sized picture's address has the frame; the whole picture's doesn't", () => {
    expect(photoPath("p-0123abcd.jpg", "thumb", [1, 2, 3, 4])).toBe("/api/room_tiles/photo/p-0123abcd.jpg?size=thumb&frame=1_2_3_4");
    expect(photoPath("p-0123abcd.jpg", "full", [1, 2, 3, 4])).toBe("/api/room_tiles/photo/p-0123abcd.jpg?size=full");
  });
  it("asks for the picture its screen needs: what the frame fills, on the screen's long side", () => {
    const wide = { size: [2560, 1920], crop: [0, 270, 2560, 1380] };
    expect(fitFor(wide, 1280)).toEqual({ fit: 1280 }); // (a 1280 x 800 tablet: half the picture)
    expect(fitFor(wide, 2532)).toEqual({ fit: 2532 }); // (a phone's 2532 px)
    // a frame of half the picture's width: the screen shows it twice as big
    expect(fitFor({ size: [2560, 1920], crop: [0, 0, 1280, 690] }, 1280)).toEqual({ fit: 2560 });
    // a tall picture's frame is as wide as the picture: its long side scales with it
    expect(fitFor({ size: [1920, 2560], crop: [0, 600, 1920, 1035] }, 1280)).toEqual({ fit: 1707 });
    expect(fitFor({ size: [2560, 1920], crop: [] }, 1280)).toEqual({ fit: 1280 }); // (the whole picture)
    expect(photoPath("p-0123abcd.jpg", { fit: 1706.2 })).toBe("/api/room_tiles/photo/p-0123abcd.jpg?fit=1707");
  });
});

describe("a photo on the map view", () => {
  it("its frame is the bounds, one marker layer, nothing drawn - the same object each time", () => {
    const p = { ...photo("a1", "office"), size: [2560, 1920] as [number, number], crop: [0, 270, 2560, 1380] as [number, number, number, number] };
    const m = photoMap(p);
    expect(m).toMatchObject({ id: "a1", bounds: [0, 270, 2560, 1650], zones: [], walls: [], links: [] });
    expect(m.layers.map((l) => l.id)).toEqual(["house"]);
    expect(photoMap(p)).toBe(m);
  });
});

describe("photo names: a short name's length, each its own", () => {
  const doc = { photos: [{ ...photo("a", "office"), name: "Office 1" }, { ...photo("b", "office"), name: "Photo 1" }] } as unknown as RoomTilesDoc;
  it("too long, empty or another's is a problem; its own name isn't", () => {
    expect(photoNameProblem(doc, "Desk")).toBe("");
    expect(photoNameProblem(doc, "  ")).not.toBe("");
    expect(photoNameProblem(doc, "x".repeat(16))).not.toBe("");
    expect(photoNameProblem(doc, "office 1")).not.toBe("");
    expect(photoNameProblem(doc, "OFFICE 1", "a")).toBe("");
  });
  it("a new photo gets a free name: the area's and a number, else Photo and a number", () => {
    expect(freePhotoName(doc, "Office", 1)).toBe("Office 2");
    expect(freePhotoName(doc, "Master Bathroom", 1)).toBe("Photo 2"); // (15 + " 1": too long)
    expect(freePhotoName(doc, "x".repeat(13), 1)).toBe(`${"x".repeat(13)} 1`); // (just fits)
    expect(freePhotoName(doc, "x".repeat(13), 10)).toBe("Photo 2"); // ("… 10": one too many)
    expect(freePhotoName(doc, "", 1)).toBe("1");
    expect(freePhotoName(doc, "  Den  ", 3)).toBe("Den 3");
  });
  it("always legal, however many photos there are", () => {
    const many = { photos: Array.from({ length: 60 }, (_, i) => ({ ...photo(`p${i}`, "office"), name: i % 2 ? `Photo ${i}` : `Den ${i + 1}` })) } as unknown as RoomTilesDoc;
    for (const area of ["Den", "", "x".repeat(15), "Living Room"]) {
      const name = freePhotoName(many, area, 1);
      expect(name).not.toBe("");
      expect(photoNameProblem(many, name)).toBe("");
    }
  });
});

describe("the most photos a home can have", () => {
  const doc = (n: number, max?: number) => ({ photos: Array.from({ length: n }, (_, i) => photo(`p${i}`, "office")), max_photos: max }) as unknown as RoomTilesDoc;
  it("Add photo says so before a picture is chosen", () => {
    expect(photosFull(doc(59, 60))).toBe(false);
    expect(photosFull(doc(60, 60))).toBe(true);
    expect(photosFull(doc(60))).toBe(false); // (HA didn't say: never stopped here - HA still refuses)
  });
  it("each refusal in words, never HA's own message", () => {
    expect(refusal("full", doc(60, 60))).toContain("60");
    expect(refusal("area", undefined)).toBe("This area isn't in Room Tiles anymore. Choose another area.");
    expect(refusal("name", undefined)).toBe("The photo couldn't be added.");
    expect(refusal("refused", undefined)).toBe("The photo couldn't be added.");
  });
});
