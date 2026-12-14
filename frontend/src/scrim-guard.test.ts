// A tap on a dialog's backdrop while typing only closes the keyboard (ui.ts);
// anything with an X (or Cancel) never closes from its backdrop - only its X
// or its buttons; only lists and menus with neither close from a tap outside.
// MIRRORED: firmware board_edit.cpp dialog_ / board_strip.cpp strip_page_ /
// picker.cpp build_ (the panels' dialogs, the same rule; only the round
// panel's room list, with no X, closes from a tap outside) - a change here
// must be made there too.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { isTextField } from "./ui";
import "./feedback";

describe("backdrop taps while typing", () => {
  it("knows which fields type", () => {
    const text = document.createElement("input");
    const box = document.createElement("input");
    box.type = "checkbox";
    expect(isTextField(text)).toBe(true);
    expect(isTextField(document.createElement("textarea"))).toBe(true);
    expect(isTextField(box)).toBe(false);
    expect(isTextField(document.createElement("div"))).toBe(false);
  });

  it("a backdrop tap with a text field focused closes only the keyboard", () => {
    const field = document.createElement("textarea");
    const scrim = document.createElement("div");
    scrim.className = "scrim";
    const closed = vi.fn();
    scrim.addEventListener("click", closed);
    document.body.append(field, scrim);
    field.focus();
    scrim.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true }));
    scrim.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    expect(closed).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(field);
    // (keyboard away: the next tap closes as usual)
    scrim.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true }));
    scrim.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    expect(closed).toHaveBeenCalledTimes(1);
    field.remove();
    scrim.remove();
  });

  it("a dialog stays open on a backdrop tap, typed words or not", async () => {
    const el = document.createElement("rt-feedback") as HTMLElement & { _words: string; updateComplete: Promise<boolean> };
    const closed = vi.fn();
    el.addEventListener("close", closed);
    document.body.append(el);
    await el.updateComplete;
    const scrim = el.shadowRoot!.querySelector<HTMLElement>(".scrim")!;
    scrim.click();
    el._words = "The map is blank";
    await el.updateComplete;
    scrim.click();
    expect(closed).not.toHaveBeenCalled();
    el.remove();
  });
});

describe("the dashboard's own dialogs (the PIN pad, the restart question...)", () => {
  it("their dimmed backdrops ignore taps - only Cancel or the dialog's buttons close them", () => {
    const src = readFileSync(join(__dirname, "room-tiles-panel.ts"), "utf8");
    const dim = src.match(/<div class="scrim dim"[^>]*>/g) ?? [];
    expect(dim.length).toBeGreaterThan(3);
    expect(dim.filter((d) => d.includes("@click"))).toEqual([]);
  });
});
