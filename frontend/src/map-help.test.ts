import { describe, expect, it } from "vitest";
import "./map-help";
import { IN_HA, setHost } from "./host/host";

describe("rt-map-help", () => {
  it("shows the input tables and closes from X", async () => {
    const el = document.createElement("rt-map-help") as HTMLElement & { updateComplete: Promise<boolean> };
    document.body.append(el);
    await el.updateComplete;
    const root = el.shadowRoot!;
    expect(root.querySelectorAll("table").length).toBe(2);
    expect(root.textContent).toContain("Shift / Ctrl / Cmd + drag: add to the selection");
    let closed = false;
    el.addEventListener("close", () => (closed = true));
    (root.querySelector("button.x") as HTMLButtonElement).click();
    expect(closed).toBe(true);
    el.remove();
  });

  it("Layer Editor help explains layers and links to their settings", async () => {
    const el = document.createElement("rt-map-help") as HTMLElement & { updateComplete: Promise<boolean> };
    document.body.append(el);
    await el.updateComplete;
    const root = el.shadowRoot!;
    expect(root.querySelector(".section")?.textContent).toBe("Layers");
    let asked = false;
    el.addEventListener("layer-settings", () => (asked = true));
    (root.querySelector("button.link") as HTMLButtonElement).click();
    expect(asked).toBe(true);
    el.remove();
  });

  it("the map's own help: markers, moving around, buttons - no editor note", async () => {
    const el = document.createElement("rt-map-help") as HTMLElement & { mode: string; updateComplete: Promise<boolean> };
    el.mode = "view";
    document.body.append(el);
    await el.updateComplete;
    const root = el.shadowRoot!;
    expect([...root.querySelectorAll(".section")].map((x) => x.textContent)).toEqual(["Markers", "Moving around", "Buttons"]);
    expect(root.querySelector(".title")?.textContent).toBe("Map");
    expect(root.querySelector(".best")).toBeNull();
    el.remove();
  });

  it("the tiles' and the tile editor's pages", async () => {
    for (const [mode, title, first] of [
      ["tiles", "Room Tiles", "Tiles"],
      ["tile-edit", "Tile Editor", "Changing the board"],
    ]) {
      const el = document.createElement("rt-map-help") as HTMLElement & { mode: string; updateComplete: Promise<boolean> };
      el.mode = mode;
      document.body.append(el);
      await el.updateComplete;
      const root = el.shadowRoot!;
      expect(root.querySelector(".title")?.textContent).toBe(title);
      expect(root.querySelector(".section")?.textContent).toBe(first);
      el.remove();
    }
  });

  it("the tiles' help lists only what the smart home has", async () => {
    const tilesHelp = async () => {
      const el = document.createElement("rt-map-help") as HTMLElement & { mode: string; updateComplete: Promise<boolean> };
      el.mode = "tiles";
      document.body.append(el);
      await el.updateComplete;
      const text = el.shadowRoot!.textContent!;
      el.remove();
      return text;
    };
    const ROWS = ["Home Assistant card", "Pool / spa heater", "Robot vacuum", "Full screen (while"];
    setHost(IN_HA);
    const ha = await tilesHelp();
    for (const r of ROWS) expect(ha).toContain(r);
    // a Google home in the app: its own screen, no HA controls, no pool or vacuum
    setHost({ ownScreen: true, features: { appliances: "live", pool: "none", robots: "none", reports: "none" } });
    const google = await tilesHelp();
    for (const r of [...ROWS, "Appliance"]) expect(google).not.toContain(r);
    expect(google).toContain("Scene, script");
    setHost(IN_HA);
  });

  it("the vacuum queue's help: the Home Assistant card button only inside Home Assistant", async () => {
    const queueHelp = async () => {
      const el = document.createElement("rt-map-help") as HTMLElement & { mode: string; updateComplete: Promise<boolean> };
      el.mode = "queue";
      document.body.append(el);
      await el.updateComplete;
      const text = el.shadowRoot!.textContent!;
      el.remove();
      return text;
    };
    setHost(IN_HA);
    expect(await queueHelp()).toContain("Home Assistant card");
    // the app (a Home Assistant home too): no Home Assistant cards
    setHost({ ownScreen: true });
    expect(await queueHelp()).not.toContain("Home Assistant card");
    setHost(IN_HA);
  });
});
