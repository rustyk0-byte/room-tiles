import { describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { BLUEPRINT_BASE, importPath, linkUrl, newLinkId } from "./vacuum-links";

describe("vacuum blueprints and links", () => {
  it("imports each blueprint there is, from the landing page", () => {
    const files = readdirSync(join(__dirname, "..", "..", "blueprints", "automation", "room_tiles")).sort();
    expect(files).toEqual(["vacuum_link.yaml", "vacuum_tag.yaml"]);
    for (const bp of ["vacuum_tag", "vacuum_link"] as const) {
      const p = importPath(bp);
      expect(p.startsWith("/config/blueprint/dashboard/import?blueprint_url=")).toBe(true);
      expect(decodeURIComponent(p.split("=")[1])).toBe(`${BLUEPRINT_BASE}${bp}.yaml`);
    }
  });

  it("a link ID is long, random and safe in a path", () => {
    const a = newLinkId();
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(newLinkId()).not.toBe(a);
  });

  it("the link: HA's home address, the ID, the room", () => {
    expect(linkUrl("http://192.168.1.5:8123/", "abc", "living_room")).toBe(
      "http://192.168.1.5:8123/api/webhook/abc?room=living_room",
    );
    expect(linkUrl("http://192.168.1.5:8123", "abc")).toBe("http://192.168.1.5:8123/api/webhook/abc");
  });
});
