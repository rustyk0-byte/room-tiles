// Build the Room Tiles app's page (src/app/ + ../app/index.html) into a
// folder: the dashboard with its own Home Assistant connection.
//
//   node build-app.mjs <out dir> [--entry <file>] [--demo <demo data dir>]
//
// --entry: the page's platform - src/app/browser.ts (the default: a browser,
//   e.g. served by HA itself from <config>/www/<name>/ ->
//   http://<ha>:8123/local/<name>/index.html), or the phone apps'
//   (../app/src/main.ts).
// --demo: the demo home (what tools/demo/make_demo.py wrote, into demo/data/) -
//   the app's "Try the demo".
// The themes' pictures always go in static/ (assets/build_web.py must have
// built them): every home without an HA to serve them needs them - the demo,
// a Google home.
// Connected to HA, the pictures come from the integration (/room_tiles_frontend).
// <out dir> gets index.html, app.js, lang/, icon.png and the icons the page uses.
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { collectIcons } from "./icons.mjs";
import { themeData } from "./theme-data.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { entry: { type: "string" }, demo: { type: "string" } },
});
const [out] = positionals;
if (!out) {
  console.error("usage: node build-app.mjs <out dir> [--entry <file>] [--demo <demo data dir>]");
  process.exit(2);
}
const entry = resolve(values.entry ?? join(here, "src/app/browser.ts"));
const integration = join(here, "..", "custom_components", "room_tiles");

const icons = await collectIcons(join(here, "src"), dirname(entry), ...(values.demo ? [values.demo] : []));
mkdirSync(out, { recursive: true });
await build({
  entryPoints: { app: entry },
  bundle: true,
  format: "esm",
  target: ["chrome88"], // (the app: Android WebView 88 and up - app/android MainActivity MIN_WEBVIEW)
  minify: true,
  splitting: true,
  outdir: out,
  entryNames: "[name]",
  chunkNames: "lang/[name]-[hash]",
  define: {
    BUILD_ID: JSON.stringify("app"),
    THEME_DATA: JSON.stringify(themeData()),
    APP_ICONS: JSON.stringify(icons),
    APP_DEMO: JSON.stringify(values.demo ? "demo/" : ""), // (where the demo is beside the page; "": none)
  },
});
// the page asks for this build's code by name + version: a web host may tell
// the browser to keep files for weeks (HA's /local: 31 days)
const v = createHash("sha256").update(readFileSync(join(out, "app.js"))).digest("hex").slice(0, 10);
const page = readFileSync(join(here, "..", "app", "index.html"), "utf8");
if (!page.includes('"app.js"')) throw new Error('index.html: no "app.js"');
writeFileSync(join(out, "index.html"), page.replace('"app.js"', `"app.js?v=${v}"`));
cpSync(join(integration, "brand", "icon.png"), join(out, "icon.png"));
const pictures = join(integration, "frontend");
const themes = existsSync(pictures) ? readdirSync(pictures, { withFileTypes: true }).filter((f) => f.isDirectory() && f.name !== "lang") : [];
if (!themes.length) throw new Error(`no pictures in ${pictures}: run assets/build_web.py first`);
for (const f of themes) cpSync(join(pictures, f.name), join(out, "static", f.name), { recursive: true });
if (values.demo) cpSync(values.demo, join(out, "demo", "data"), { recursive: true });
console.log(`app built in ${out}: ${Object.keys(icons).length} icons${values.demo ? ", with the demo" : ""}`);
