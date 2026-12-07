import { describe, expect, it, vi } from "vitest";
import { closeTopmost, closeView } from "./back";
import { t } from "./i18n";

const all = () => true;

function page(html: string): HTMLElement {
  const host = document.createElement("div");
  host.attachShadow({ mode: "open" }).innerHTML = html;
  document.body.append(host);
  return host;
}

describe("Back (a phone's back button)", () => {
  it("closes the topmost dialog with its Close", () => {
    const host = page(`
      <div role="dialog" id="under"><button class="x"><ha-icon icon="mdi:close"></ha-icon></button></div>
      <div role="dialog" id="top"><button>${t("common.cancel")}</button><button>${t("common.save")}</button></div>`);
    const root = host.shadowRoot!;
    const under = vi.fn(), top = vi.fn();
    root.querySelector("#under button")!.addEventListener("click", under);
    root.querySelector("#top button")!.addEventListener("click", top);
    expect(closeTopmost(root, all)).toBe(true);
    expect(top).toHaveBeenCalledOnce();
    expect(under).not.toHaveBeenCalled();
  });

  it("taps beside a menu that has no Close (its scrim)", () => {
    const host = page(`<div class="menu-scrim"></div><div class="menu"><button>Areas</button></div>`);
    const tap = vi.fn();
    host.shadowRoot!.querySelector(".menu-scrim")!.addEventListener("click", tap);
    expect(closeTopmost(host.shadowRoot!, all)).toBe(true);
    expect(tap).toHaveBeenCalledOnce();
  });

  it("finds a dialog inside an editor's own shadow root", () => {
    const host = page(`<div class="editor"></div>`);
    const inner = host.shadowRoot!.querySelector(".editor")!.attachShadow({ mode: "open" });
    inner.innerHTML = `<div class="scrim"></div><div role="dialog"><button title="${t("common.close")}">x</button></div>`;
    const close = vi.fn();
    inner.querySelector("button")!.addEventListener("click", close);
    expect(closeTopmost(host.shadowRoot!, all)).toBe(true);
    expect(close).toHaveBeenCalledOnce();
  });

  it("never answers a question for the user (no Close, no Cancel): left open", () => {
    const host = page(`<div class="scrim"></div><div role="alertdialog"><button>${t("common.save")}</button></div>`);
    const save = vi.fn(), tap = vi.fn();
    host.shadowRoot!.querySelector("button")!.addEventListener("click", save);
    host.shadowRoot!.querySelector(".scrim")!.addEventListener("click", tap);
    expect(closeTopmost(host.shadowRoot!, all)).toBe(true);
    expect(save).not.toHaveBeenCalled();
    expect(tap).toHaveBeenCalledOnce(); // (its scrim: the dialog decides what a tap beside it does)
  });

  it("nothing open: false - then the view's own X, else nothing", () => {
    const host = page(`<div class="bar"><div class="tools"><button class="layout"><ha-icon icon="mdi:help"></ha-icon></button>
      <button class="layout"><ha-icon icon="mdi:close"></ha-icon></button></div></div>`);
    const root = host.shadowRoot!;
    expect(closeTopmost(root, all)).toBe(false);
    const x = vi.fn();
    root.querySelectorAll(".tools button")[1].addEventListener("click", x);
    expect(closeView(root, all)).toBe(true);
    expect(x).toHaveBeenCalledOnce();
    expect(closeView(page(`<div class="tools"></div>`).shadowRoot!, all)).toBe(false);
  });

  it("skips what isn't showing", () => {
    const host = page(`<div role="dialog"><button>${t("common.close")}</button></div>`);
    expect(closeTopmost(host.shadowRoot!, () => false)).toBe(false);
  });
});
