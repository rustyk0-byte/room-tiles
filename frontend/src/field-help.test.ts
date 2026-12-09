import { describe, expect, it } from "vitest";
import { render } from "lit";
import "./room-tiles-panel";

type Panel = HTMLElement & {
  _menu: boolean;
  _themeLinkField?: Element;
  _themeLinkHelp(): unknown;
};

describe("the theme link field's help", () => {
  const panel = () => document.createElement("room-tiles-panel") as Panel;

  it("shows while the field has focus in the open menu: what to paste and the guide", () => {
    const el = panel();
    const field = document.createElement("input");
    document.body.append(field);
    el._menu = true;
    el._themeLinkField = field;
    const out = document.createElement("div");
    render(el._themeLinkHelp(), out);
    const help = out.querySelector("rt-field-help");
    expect(help).not.toBeNull();
    expect(help!.textContent).toContain("Paste the link to a Room Tiles theme");
    expect(help!.textContent).toContain("a theme on GitHub");
    const link = help!.querySelector("a")!;
    expect(link.getAttribute("href")).toContain("/docs/THEMES.md");
    expect(link.getAttribute("target")).toBe("_blank");
    field.remove();
  });

  it("nothing without focus, or once the menu is closed", () => {
    const el = panel();
    const field = document.createElement("input");
    document.body.append(field);
    el._menu = true;
    const out = document.createElement("div");
    render(el._themeLinkHelp(), out);
    expect(out.querySelector("rt-field-help")).toBeNull();
    el._themeLinkField = field;
    el._menu = false;
    render(el._themeLinkHelp(), out);
    expect(out.querySelector("rt-field-help")).toBeNull();
    field.remove();
  });
});
