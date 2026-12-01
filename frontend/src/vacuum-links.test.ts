import { describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { BLUEPRINT_BASE, importPath } from "./vacuum-links";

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
});
