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
    el._box = { w: 1180, h: 600 }; // (a tablet held sideways)
    const without = el._tileWidth(6, 3);
    el._barH = 40;
    const under = el._tileWidth(6, 3);
    expect(under).toBeLessThan(without);
    // three rows of tiles + the top bar + the update bar fit the height
    const tileH = under / (198 / 254);
    expect(3 * tileH + 2 * 12 + 64 + 16 + 40).toBeLessThanOrEqual(600 + 0.01);
  });
});
