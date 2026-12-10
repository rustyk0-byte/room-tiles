// A tile whose controls can't be used says why over the dimmed tile: "Not
// found" (gone from the home) or "Unavailable" (there, not answering).
// MIRRORED: firmware board.cpp paint_gone_.
import { describe, expect, it } from "vitest";
import { render } from "lit";
import "./room-tiles-panel";

const doc = { areas: [], catalog: { entries: [] } };
function tile(kind: string, entity: string, states: Record<string, unknown>): HTMLElement {
  const panel = document.createElement("room-tiles-panel") as HTMLElement & Record<string, unknown>;
  panel.hass = { states, callService: async () => undefined, connection: { subscribeMessage: async () => async () => undefined } };
  (panel as unknown as { _doc: unknown })._doc = doc;
  const out = document.createElement("div");
  render((panel as unknown as { _renderTile(t: unknown): unknown })._renderTile({ kind, entity }), out);
  return out.querySelector(".tile")!;
}
const word = (el: HTMLElement) => el.querySelector(".gone")?.textContent?.trim();

describe("why a tile can't be used", () => {
  it("gone from the home: Not found; there but not answering: Unavailable; working: nothing", () => {
    expect(word(tile("fan", "fan.attic", {}))).toBe("Not found");
    expect(word(tile("fan", "fan.attic", { "fan.attic": { entity_id: "fan.attic", state: "unavailable", attributes: {} } }))).toBe("Unavailable");
    expect(word(tile("fan", "fan.attic", { "fan.attic": { entity_id: "fan.attic", state: "off", attributes: {} } }))).toBeUndefined();
    expect(word(tile("scene", "scene.movie", {}))).toBe("Not found");
  });

  it("a tile showing its state as text says it there, not twice", () => {
    const el = tile("sensor", "sensor.porch", {});
    expect(word(el)).toBeUndefined();
    expect(el.textContent).toContain("Not found");
  });
});
