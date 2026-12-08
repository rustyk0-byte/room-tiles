import { describe, expect, it } from "vitest";
import { render, type TemplateResult } from "lit";
import "./plan-editor";
import type { MapData } from "./map";
import { setShared } from "./data/current";
import { editsVia } from "./data/testing";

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
  _dialog?: string;
  _restoreFirst: boolean;
  _loadBackups(): Promise<void>;
  _askRestore(id: string): void;
  _restoreBackup(): Promise<void>;
};

const BACKUP = { id: "b1", at: "2026-11-30T16:02:00+00:00", auto: false, layers: 1, markers: 0 };

async function editor(onRestore: (el: Editor, data: Record<string, unknown>) => Promise<void>, backedUp = false): Promise<Editor> {
  const el = document.createElement("rt-plan-editor") as Editor;
  setShared(editsVia(el));
  el.map = map([[0, 0, 100, 0]]);
  el.hass = {
    states: {},
    callService: async (_d: string, service: string, data: Record<string, unknown>) => {
      if (service === "map_backups") return { response: { backups: [BACKUP], backed_up: backedUp } };
      if (service === "restore_map_backup") await onRestore(el, data);
    },
  };
  document.body.append(el);
  await el.updateComplete;
  await el._loadBackups();
  el._dialog = "settings";
  await el.updateComplete;
  return el;
}

/** the Restore dialog as it would show (rendered on its own) */
const asked = (el: Editor): HTMLElement | null => {
  if (!(el as unknown as { _confirmRestore?: string })._confirmRestore) return null;
  const box = document.createElement("div");
  render((el as unknown as { _renderRestoreConfirm(): TemplateResult })._renderRestoreConfirm(), box);
  return box;
};

describe("rt-plan-editor map backups", () => {
  const restored = map([[0, 0, 0, 200]]);

  it("shows the restored map when HA's update comes while Restore is still running", async () => {
    const el = await editor(async (e) => {
      e.map = restored; // (the feed's update, before the call returns)
      await e.updateComplete;
    });
    el._askRestore("b1");
    await el._restoreBackup();
    await el.updateComplete;
    expect(el._draft?.walls).toEqual(restored.walls);
    expect(el._undo).toEqual([]);
    el.remove();
  });

  it("shows the restored map when HA's update comes after Restore returned", async () => {
    const el = await editor(async () => {});
    el._askRestore("b1");
    await el._restoreBackup();
    el.map = restored;
    await el.updateComplete;
    expect(el._draft?.walls).toEqual(restored.walls);
    el.remove();
  });

  it("asks whether to back up the map first - and can skip it", async () => {
    const sent: Record<string, unknown>[] = [];
    const el = await editor(async (_e, data) => void sent.push(data));
    el._askRestore("b1");
    await el.updateComplete;
    const dialog = asked(el)!;
    expect(dialog.textContent).toContain("Restore the backup from");
    expect(dialog.textContent).toContain("Back up the map as it is now first");
    el._restoreFirst = false; // (the switch turned off: changes thrown away)
    await el._restoreBackup();
    expect(sent).toEqual([{ backup: "b1", backup_first: false }]);
    expect(asked(el)).toBeNull();
    el.remove();
  });

  it("doesn't ask when the map is already one of its backups", async () => {
    const sent: Record<string, unknown>[] = [];
    const el = await editor(async (_e, data) => void sent.push(data), true);
    el._askRestore("b1");
    await el.updateComplete;
    expect(asked(el)!.textContent).not.toContain("Back up the map as it is now first");
    await el._restoreBackup();
    expect(sent).toEqual([{ backup: "b1", backup_first: true }]);
    el.remove();
  });
});
