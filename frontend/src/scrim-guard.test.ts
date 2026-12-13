// A tap on a dialog's backdrop while typing only closes the keyboard (ui.ts);
// dialogs never close from their backdrop - only their X or their buttons.
// MIRRORED: firmware board_edit.cpp dialog_ / board_strip.cpp strip_page_ /
// picker.cpp build_ (the panels' dialogs, the same rule; the room and
// language lists are pickers there) - a change here must be made there too.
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
