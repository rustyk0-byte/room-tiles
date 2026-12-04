// The icons a page without HA needs for <ha-icon> (src/host/icons.ts): every
// "mdi:name" in the dashboard's code (and in any other folders' .json - the
// demo home's data), their SVG paths from @mdi/js (a build-only dependency;
// without it the page has no icons).
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export async function collectIcons(srcDir, ...jsonDirs) {
  const mdi = await import("@mdi/js").catch(() => {
    console.warn("@mdi/js isn't installed (npm install): no icons");
    return {};
  });
  const ts = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((f) =>
      f.isDirectory() ? ts(join(dir, f.name)) : f.name.endsWith(".ts") && !f.name.endsWith(".test.ts") ? [readFileSync(join(dir, f.name), "utf8")] : [],
    );
  const text = [
    ...ts(srcDir),
    ...jsonDirs.flatMap((d) => readdirSync(d).filter((f) => f.endsWith(".json")).map((f) => readFileSync(join(d, f), "utf8"))),
  ].join("\n");
  const icons = {};
  for (const [, name] of text.matchAll(/mdi:([a-z0-9-]+)/g)) {
    const key = "mdi" + name.replace(/(^|-)([a-z0-9])/g, (_m, _d, c) => c.toUpperCase());
    if (mdi[key]) icons[`mdi:${name}`] = mdi[key];
  }
  return icons;
}
