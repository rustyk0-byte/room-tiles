import { describe, expect, it } from "vitest";
import "./room-tiles-panel";

type Panel = HTMLElement & {
  _box: { w: number; h: number };
  _barH: number;
  _portraitWindow: boolean;
  _tileWidth(cols: number, rows: number): number;
};

describe("landscape fit", () => {
  it("the board fits under the update / restart bar", () => {
    const el = document.createElement("room-tiles-panel") as Panel;
    el._portraitWindow = false;
    el._box = { w: 1180, h: 820 }; // (a tablet held sideways)
    const without = el._tileWidth(6, 3);
    el._barH = 40;
    const under = el._tileWidth(6, 3);
    expect(under).toBeLessThan(without);
    // three rows of tiles + the top bar + the update bar fit the height
    const tileH = under / (198 / 254);
    expect(3 * tileH + 2 * 12 + 64 + 16 + 40).toBeLessThanOrEqual(820 + 0.01);
  });
  it("a phone held sideways: tiles never narrower than 128 px - 6x3 scrolls instead", () => {
    const el = document.createElement("room-tiles-panel") as Panel;
    el._portraitWindow = false;
    el._box = { w: 932, h: 430 }; // (a large phone held sideways)
    expect(el._tileWidth(6, 3)).toBe(128);
    expect(el._tileWidth(5, 2)).toBeGreaterThan(128); // (5x2 still fits whole)
    el._box = { w: 1280, h: 752 }; // (an 11" tablet held sideways: 6x3 fits whole)
    expect(el._tileWidth(6, 3)).toBeGreaterThan(128);
  });
});

describe("portrait size", () => {
  const size = (w: number, h: number, cols: number, rows: number) => {
    const el = document.createElement("room-tiles-panel") as Panel;
    el._portraitWindow = true;
    el._box = { w, h };
    return el._tileWidth(cols, rows);
  };
  it("about 165 px wherever there's room - small and large tablets alike", () => {
    expect(size(600, 905, 2, 5)).toBe(165); // (an 8" tablet)
    expect(size(640, 968, 2, 5)).toBe(165);
    const tab11 = size(800, 1200, 2, 5); // (an 11" tablet: all ten fit)
    expect(tab11).toBeGreaterThanOrEqual(165);
    expect(5 * (tab11 / (198 / 254)) + 4 * 12 + 64 + 16 + 4).toBeLessThanOrEqual(1200 + 0.01);
  });
  it("wider while a whole 5x2 board still fits, at most 260", () => {
    const tall = size(870, 1337, 2, 5); // (a 14.6" tablet)
    expect(tall).toBeGreaterThan(165);
    expect(5 * (tall / (198 / 254)) + 4 * 12 + 64 + 16 + 4).toBeCloseTo(1337);
    expect(size(800, 2400, 2, 5)).toBe(260);
  });
  it("switching to 6x3 doesn't resize the tiles", () => {
    expect(size(800, 1200, 3, 6)).toBe(size(800, 1200, 2, 5));
    expect(size(600, 905, 3, 6)).toBe(size(600, 905, 2, 5));
  });
  it("a small phone: two across its width; 6x3 three across", () => {
    expect(size(360, 640, 2, 5)).toBeCloseTo((360 - 2 * 16 - 12) / 2);
    expect(size(411, 866, 3, 6)).toBeCloseTo((411 - 2 * 16 - 2 * 12) / 3);
  });
});
