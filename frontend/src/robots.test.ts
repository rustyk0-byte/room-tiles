import { describe, expect, it } from "vitest";
import "./robots";
import type { RobotProfile } from "./types";

describe("rt-robot-editor", () => {
  it("adding stores the robot as found", async () => {
    const calls: unknown[][] = [];
    const matic: RobotProfile = { id: "matic", name: "Matic", vacuum: "vacuum.matic", error: "sensor.matic_operational_error", preset: "matter" };
    const el = document.createElement("rt-robot-editor") as HTMLElement & {
      updateComplete: Promise<boolean>;
      hass: unknown;
      profile: RobotProfile;
      adding: boolean;
    };
    el.hass = { states: { "vacuum.matic": { entity_id: "vacuum.matic", state: "docked", attributes: { supported_features: 29212 } } }, callService: async (...a: unknown[]) => void calls.push(a) };
    el.profile = matic;
    el.adding = true;
    document.body.append(el);
    await el.updateComplete;
    expect(el.shadowRoot!.textContent).toContain("one or more rooms haven't been set up");
    await (el as unknown as { _save(): Promise<void> })._save();
    expect(calls.map((c) => c.slice(0, 3))).toEqual([["room_tiles", "set_robot", { robot: matic }]]);
    el.remove();
  });

  it("asks the panel when the area's board was changed by the user", async () => {
    const matic: RobotProfile = { id: "matic", name: "Matic", vacuum: "vacuum.matic", error: null, preset: "matter" };
    const el = document.createElement("rt-robot-editor") as HTMLElement & { updateComplete: Promise<boolean>; hass: unknown; profile: RobotProfile; adding: boolean };
    el.hass = { states: {}, callService: async () => ({ response: { entity: "sensor.room_tiles_matic", ask: ["office"] } }) };
    el.profile = matic;
    el.adding = true;
    const asked: unknown[] = [];
    document.body.addEventListener("tiles-ask", (e) => asked.push((e as CustomEvent).detail), { once: true });
    document.body.append(el);
    await el.updateComplete;
    await (el as unknown as { _save(): Promise<void> })._save();
    expect(asked).toEqual([{ areas: ["office"], name: "Matic" }]);
    el.remove();
  });

  it("NFC tags and shortcuts: only for a vacuum with its rooms set up; Set up opens HA's blueprint import", async () => {
    const matic: RobotProfile = { id: "matic", name: "Matic", vacuum: "vacuum.matic", error: null, preset: "matter" };
    const el = document.createElement("rt-robot-editor") as HTMLElement & {
      updateComplete: Promise<boolean>;
      hass: unknown;
      doc: unknown;
      profile: RobotProfile;
    };
    const sent: unknown[] = [];
    el.hass = {
      states: { "vacuum.matic": { entity_id: "vacuum.matic", state: "docked", attributes: { supported_features: 29212 } } },
      areas: { kitchen: { area_id: "kitchen", name: "Kitchen" }, hall: { area_id: "hall", name: "Hall" } },
      callService: async () => undefined,
      connection: {
        subscribeMessage: async () => async () => undefined,
        sendMessagePromise: async (m: unknown) => (sent.push(m), { internal: "http://192.168.1.5:8123" }),
      },
    };
    el.doc = { areas: [], vacuums: { "vacuum.matic": { name: "Matic", areas: [] } } };
    el.profile = matic;
    document.body.append(el);
    await el.updateComplete;
    expect(el.shadowRoot!.textContent).not.toContain("NFC tags and shortcuts"); // no rooms set up yet

    el.doc = { areas: [], vacuums: { "vacuum.matic": { name: "Matic", areas: ["kitchen", "hall"] } } };
    await el.updateComplete;
    await Promise.resolve();
    await el.updateComplete;
    const root = el.shadowRoot!;
    expect(root.textContent).toContain("NFC tags and shortcuts");
    expect(sent).toEqual([{ type: "network/url" }]);
    expect([...root.querySelectorAll("option")].map((o) => o.textContent)).toEqual(["Kitchen", "Hall"]);

    const paths: string[] = [];
    window.addEventListener("location-changed", () => paths.push(location.pathname + location.search), { once: true });
    const setUp = [...root.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "Set up");
    expect(setUp.length).toBe(2);
    setUp[0].click();
    expect(paths[0]).toContain("/config/blueprint/dashboard/import?blueprint_url=");
    expect(decodeURIComponent(paths[0])).toContain("/blueprints/vacuum_tag.yaml");
    el.remove();
  });
});
