import { describe, expect, it } from "vitest";
import "./room-tiles-panel";

type Panel = HTMLElement & { _dialog?: string; _onTouchMove(e: Event): void };

function drag(panel: Panel, path: EventTarget[]): boolean {
  const e = new Event("touchmove", { cancelable: true, bubbles: true, composed: true });
  Object.defineProperty(e, "composedPath", { value: () => [...path, panel] });
  panel._onTouchMove(e);
  return e.defaultPrevented;
}

describe("a drag while a dialog is open", () => {
  it("never reaches the board behind - unless it scrolls something in the dialog", () => {
    const panel = document.createElement("room-tiles-panel") as Panel;
    const fits = document.body.appendChild(document.createElement("div")); // (a list that fits: nothing to scroll)
    fits.style.overflowY = "auto";
    expect(drag(panel, [fits])).toBe(false); // (no dialog: the board pans as usual)
    panel._dialog = "panels";
    expect(drag(panel, [fits])).toBe(true);
    const long = document.body.appendChild(document.createElement("div"));
    long.style.overflowY = "auto";
    Object.defineProperty(long, "scrollHeight", { value: 900 });
    Object.defineProperty(long, "clientHeight", { value: 400 });
    expect(drag(panel, [document.createElement("span"), long])).toBe(false); // (the list scrolls)
    const slider = document.createElement("input");
    slider.type = "range";
    expect(drag(panel, [slider])).toBe(false);
  });
});
