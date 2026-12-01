// An entity disabled in HA: its tile says "Disabled" (no controls), Short
// names labels it - so a blank space never leaves anyone guessing.
import { describe, expect, it } from "vitest";
import { render } from "lit";
import "./room-tiles-panel";
import "./short-names";

const doc = {
  areas: [],
  catalog: {
    entries: [
      { entity: "fan.attic", kind: "fan", short_name: "Attic Fan", review: false },
      { entity: "fan.porch", kind: "fan", short_name: "Porch Fan", review: false },
    ],
  },
  disabled: ["fan.attic"],
};
const hass = {
  states: { "fan.porch": { entity_id: "fan.porch", state: "off", attributes: { friendly_name: "Porch Fan" } } },
  callService: async () => undefined,
  connection: { subscribeMessage: async () => async () => undefined },
};

describe("disabled in HA", () => {
  it("its tile shows its name and Disabled, without controls", async () => {
    const panel = document.createElement("room-tiles-panel") as HTMLElement & Record<string, unknown>;
    panel.hass = hass;
    (panel as unknown as { _doc: unknown })._doc = doc;
    const tile = (panel as unknown as { _renderTile(t: unknown): unknown })._renderTile({ kind: "fan", entity: "fan.attic" });
    const host = document.createElement("div");
    render(tile, host);
    const el = host.querySelector(".tile")!;
    expect(el.classList.contains("disabled")).toBe(true);
    expect(el.querySelector(".name")!.textContent).toBe("Attic Fan");
    expect(el.textContent).toContain("Disabled");
    expect(el.querySelector("rt-switch, rt-roller")).toBeNull();
  });

  it("Short names labels it", async () => {
    const el = document.createElement("rt-short-names") as HTMLElement & { hass: unknown; doc: unknown; updateComplete: Promise<boolean> };
    el.hass = hass;
    el.doc = doc;
    document.body.append(el);
    await el.updateComplete;
    const rows = [...el.shadowRoot!.querySelectorAll(".row")].map((r) => r.textContent ?? "");
    expect(rows.find((r) => r.includes("Attic Fan"))).toContain("Disabled");
    expect(rows.find((r) => r.includes("Porch Fan"))).not.toContain("Disabled");
    el.remove();
  });
});

describe("disabled in HA, on the map", () => {
  it("its marker is hidden on the map, and seen (labeled) in the Layer editor", async () => {
    await import("./map");
    const el = document.createElement("rt-map") as HTMLElement & Record<string, unknown>;
    el.hass = hass;
    el.doc = {
      ...doc,
      markers: [
        { id: "m1", map: "house", layer: "house", entity: "fan.attic", x: 10, y: 10 },
        { id: "m2", map: "house", layer: "house", entity: "fan.porch", x: 30, y: 10 },
      ],
    };
    el.map = { id: "house", name: "House", bounds: [0, 0, 100, 100], layers: [{ id: "house", name: "House" }] };
    const visible = () => (el as unknown as { _visibleMarkers(): { id: string }[] })._visibleMarkers().map((m) => m.id);
    // (viewing: the layers shown depend on the zoom - here, the one layer)
    Object.defineProperty(el, "_shownLayers", { get: () => [{ id: "house", name: "House" }] });
    el.editLayer = "house";
    expect(visible()).toEqual(["m2"]);
    el.editing = true;
    expect(visible()).toEqual(["m1", "m2"]);
  });
});

describe("a script that needs an input", () => {
  it("its tile says Needs input, and Short names too", async () => {
    const d = { ...doc, disabled: [], needs_input: ["fan.attic"] };
    const panel = document.createElement("room-tiles-panel") as HTMLElement & Record<string, unknown>;
    panel.hass = hass;
    (panel as unknown as { _doc: unknown })._doc = d;
    const host = document.createElement("div");
    render((panel as unknown as { _renderTile(t: unknown): unknown })._renderTile({ kind: "script", entity: "fan.attic" }), host);
    expect(host.querySelector(".tile.disabled")!.textContent).toContain("Needs input");
    const el = document.createElement("rt-short-names") as HTMLElement & { hass: unknown; doc: unknown; updateComplete: Promise<boolean> };
    el.hass = hass;
    el.doc = d;
    document.body.append(el);
    await el.updateComplete;
    const rows = [...el.shadowRoot!.querySelectorAll(".row")].map((r) => r.textContent ?? "");
    expect(rows.find((r) => r.includes("Attic Fan"))).toContain("Needs input");
    el.remove();
  });
});
