import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BLUEPRINT_BASE, BLUEPRINT_NAMES, hasBlueprint, importPath } from "./vacuum-links";

describe("vacuum blueprints", () => {
  it("imports each blueprint there is, from the landing page", () => {
    const files = readdirSync(join(__dirname, "..", "..", "blueprints", "automation", "room_tiles")).sort();
    expect(files).toEqual(["vacuum_tag.yaml"]);
    for (const bp of ["vacuum_tag"] as const) {
      const p = importPath(bp);
      expect(p.startsWith("/config/blueprint/dashboard/import?blueprint_url=")).toBe(true);
      expect(decodeURIComponent(p.split("=")[1])).toBe(`${BLUEPRINT_BASE}${bp}.yaml`);
    }
  });

  it("knows each blueprint by the name HA's list shows", () => {
    const dir = join(__dirname, "..", "..", "blueprints", "automation", "room_tiles");
    for (const [bp, name] of Object.entries(BLUEPRINT_NAMES)) {
      expect(readFileSync(join(dir, `${bp}.yaml`), "utf8")).toContain(`name: "${name}"`);
    }
  });

  it("finds a blueprint imported before, wherever HA keeps it", async () => {
    const listing = (paths: string[]) => async (m: Record<string, unknown>) => {
      expect(m).toEqual({ type: "blueprint/list", domain: "automation" });
      return Object.fromEntries(paths.map((p) => [p, {}]));
    };
    expect(await hasBlueprint(listing(["room_tiles/vacuum_tag.yaml"]), "vacuum_tag")).toBe(true);
    expect(await hasBlueprint(listing(["someone/vacuum_tag.yaml"]), "vacuum_tag")).toBe(true);
    expect(await hasBlueprint(listing(["vacuum_tag.yaml"]), "vacuum_tag")).toBe(true);
    expect(await hasBlueprint(listing(["room_tiles/old_vacuum_tag.yaml", "other.yaml"]), "vacuum_tag")).toBe(false);
    // not an admin: HA refuses - Set up, as before
    expect(await hasBlueprint(async () => { throw new Error("unauthorized"); }, "vacuum_tag")).toBe(false);
  });
});
