import { describe, expect, it } from "vitest";
import "./plan-editor";
import type { MapData } from "./map";

const map = (walls: MapData["walls"]): MapData => ({
  id: "ground",
  name: "Ground",
  bounds: [0, 0, 400, 240],
  ha_floor: null,
  generated: false,
  wall_width: 6,
  walls,
  windows: [],
  openings: [],
  shapes: [],
  zones: [],
  links: [],
  layers: [{ id: "house", name: "House", min_zoom: 1 }],
});

type Editor = HTMLElement & {
  updateComplete: Promise<boolean>;
  hass: unknown;
  map: MapData;
  _draft?: MapData;
  _undo: MapData[];
  _restoreBackup(id: string): Promise<void>;
};

async function editor(onRestore: (el: Editor) => Promise<void>): Promise<Editor> {
  const el = document.createElement("rt-plan-editor") as Editor;
  el.map = map([[0, 0, 100, 0]]);
  el.hass = {
    states: {},
    connection: { sendMessagePromise: async () => ({ response: { backups: [] } }) },
    callService: async (_d: string, service: string) => {
      if (service === "restore_map_backup") await onRestore(el);
    },
  };
  document.body.append(el);
  await el.updateComplete;
  return el;
}

describe("rt-plan-editor map backups", () => {
  const restored = map([[0, 0, 0, 200]]);

  it("shows the restored map when HA's update comes while Restore is still running", async () => {
    const el = await editor(async (e) => {
      e.map = restored; // (the feed's update, before the call returns)
      await e.updateComplete;
    });
    await el._restoreBackup("b1");
    await el._restoreBackup("b1"); // (the second tap confirms)
    await el.updateComplete;
    expect(el._draft?.walls).toEqual(restored.walls);
    expect(el._undo).toEqual([]);
    el.remove();
  });

  it("shows the restored map when HA's update comes after Restore returned", async () => {
    const el = await editor(async () => {});
    await el._restoreBackup("b1");
    await el._restoreBackup("b1");
    el.map = restored;
    await el.updateComplete;
    expect(el._draft?.walls).toEqual(restored.walls);
    el.remove();
  });
});
