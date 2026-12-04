// Build the Room Tiles app's page (src/app.ts + ../app/index.html) into a
// folder: the dashboard with its own Home Assistant connection.
//
//   node build-app.mjs <out dir>
//
// For now it's tried in a browser, served by HA itself (its /local/ folder:
// <config>/www/<name>/ -> http://<ha>:8123/local/<name>/index.html) - the
// themes' pictures then come from the integration (/room_tiles_frontend).
// <out dir> gets index.html, app.js, lang/ and the icons the dashboard uses.
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { collectIcons } from "./icons.mjs";
import { themeData } from "./theme-data.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const [out] = process.argv.slice(2);
if (!out) {
  console.error("usage: node build-app.mjs <out dir>");
  process.exit(2);
}
const icons = await collectIcons(join(here, "src"));
mkdirSync(out, { recursive: true });
await build({
  entryPoints: [join(here, "src/app.ts")],
  bundle: true,
  format: "esm",
  target: "es2022",
  minify: true,
  splitting: true,
  outdir: out,
  entryNames: "[name]",
  chunkNames: "lang/[name]-[hash]",
  define: { BUILD_ID: JSON.stringify("app"), THEME_DATA: JSON.stringify(themeData()), APP_ICONS: JSON.stringify(icons) },
});
// the page asks for this build's code by name + version: a web host may tell
// the browser to keep files for weeks (HA's /local: 31 days)
const v = createHash("sha256").update(readFileSync(join(out, "app.js"))).digest("hex").slice(0, 10);
const page = readFileSync(join(here, "..", "app", "index.html"), "utf8");
if (!page.includes('"app.js"')) throw new Error('index.html: no "app.js"');
writeFileSync(join(out, "index.html"), page.replace('"app.js"', `"app.js?v=${v}"`));
console.log(`app built in ${out}: ${Object.keys(icons).length} icons`);
