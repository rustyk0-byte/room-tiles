// The landing page's room photos video: the browser demo at a panel's size
// (1024 x 600), driven by a script of taps and swipes with a drawn finger
// and captions - recorded from the browser's own screen updates, then made
// into a short looping MP4 + WebM with ffmpeg.
//
//   node tools/demo/video.mjs <demo url, ending in /> <out dir>
//
// Needs Playwright (as screenshots.mjs) and ffmpeg. Writes <out>/photos.mp4
// and photos.webm (the page's poster: screenshots.mjs's photo.jpg). The spots tapped are the demo house's
// markers and links (tools/demo/make_demo.py PHOTO_MARKERS / PHOTO_LINKS).
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const [base, out] = process.argv.slice(2);
if (!base || !out) {
  console.error("usage: node video.mjs <demo url/> <out dir>");
  process.exit(2);
}
mkdirSync(out, { recursive: true });
const SIZE = { width: 1024, height: 600 };

// the finger (a soft circle that moves, presses and lifts) and the captions,
// drawn over the page - never in the way of a tap
const OVERLAY = () => {
  addEventListener("DOMContentLoaded", () => {
    const css = document.createElement("style");
    css.textContent = `
      #vf { position: fixed; left: 0; top: 0; width: 46px; height: 46px; margin: -23px 0 0 -23px; border-radius: 50%;
        background: rgba(255,255,255,.55); border: 3px solid rgba(25,28,33,.7); box-shadow: 0 0 0 2px rgba(255,255,255,.7), 0 6px 16px rgba(0,0,0,.5);
        pointer-events: none; z-index: 2147483647; opacity: 0; transition: opacity .25s, transform .12s; }
      #vf.down { transform: scale(.78); background: rgba(255,255,255,.8); }
      .vr { position: fixed; width: 46px; height: 46px; margin: -23px 0 0 -23px; border-radius: 50%; pointer-events: none;
        border: 3px solid rgba(255,255,255,.9); z-index: 2147483646; animation: vr .55s ease-out forwards; }
      @keyframes vr { from { transform: scale(.6); opacity: .9; } to { transform: scale(2.2); opacity: 0; } }
      #vc { position: fixed; left: 50%; bottom: 22px; transform: translateX(-50%); padding: 10px 22px; border-radius: 999px;
        background: rgba(10,12,15,.82); color: #fff; font: 600 22px Roboto, "Noto Sans", sans-serif; letter-spacing: .01em;
        pointer-events: none; z-index: 2147483646; opacity: 0; transition: opacity .35s; white-space: nowrap; }`;
    document.head.append(css);
    const f = Object.assign(document.createElement("div"), { id: "vf" });
    const c = Object.assign(document.createElement("div"), { id: "vc" });
    document.body.append(f, c);
  });
};

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 1, colorScheme: "dark" });
await ctx.addInitScript(() => {
  localStorage.setItem("room-tiles:theme", "dark");
  localStorage.setItem("room-tiles:tips-off", "1"); // (no tip balloons in the video)
  localStorage.setItem("room-tiles:layouts", JSON.stringify({ living_room: "5x2" }));
});
await ctx.addInitScript(OVERLAY);
const page = await ctx.newPage();
page.on("pageerror", (e) => console.warn(`page error: ${e.message}`));
await page.goto(`${base}app.html?room=living_room`);
await page.locator("room-tiles-panel .tile").first().waitFor();
await page.evaluate(() => document.fonts.ready);
await page.waitForTimeout(1500);

// (the photos the story opens, loaded once before it starts: no blank
// picture while one loads)
await page.locator('room-tiles-panel button.head-btn[title="Photos"]').click();
await page.waitForTimeout(2500);
await page.locator('room-tiles-panel button[title="Close the photos"], room-tiles-panel .toolbar button.layout:has(ha-icon[icon="mdi:close"])').first().click();
await page.waitForTimeout(1200);

// ---- recording: every frame the browser paints, with its time ----
const frames = [];
const cdp = await ctx.newCDPSession(page);
cdp.on("Page.screencastFrame", (f) => {
  frames.push({ data: f.data, t: f.metadata.timestamp });
  cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
});
await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: SIZE.width, maxHeight: SIZE.height });

const wait = (ms) => page.waitForTimeout(ms);
const finger = (js) => page.evaluate(js);
let at = { x: SIZE.width / 2, y: SIZE.height + 40 };
async function moveTo(x, y, ms = 550) {
  await finger(`(() => { const f = document.getElementById("vf"); f.style.opacity = 1;
    f.style.transition = "opacity .25s, transform .12s, left ${ms}ms cubic-bezier(.3,.7,.3,1), top ${ms}ms cubic-bezier(.3,.7,.3,1)";
    f.style.left = "${x}px"; f.style.top = "${y}px"; })()`);
  at = { x, y };
  await wait(ms + 60);
}
async function tap(box, hold = 140) {
  const x = Math.round(box.x + box.width / 2), y = Math.round(box.y + box.height / 2);
  await moveTo(x, y);
  await finger(`(() => { document.getElementById("vf").classList.add("down");
    const r = Object.assign(document.createElement("div"), { className: "vr" });
    r.style.left = "${x}px"; r.style.top = "${y}px"; document.body.append(r); setTimeout(() => r.remove(), 700); })()`);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await wait(hold);
  await page.mouse.up();
  await finger(`document.getElementById("vf").classList.remove("down")`);
}
async function swipe(x1, y, x2, ms = 420) {
  await moveTo(x1, y);
  await finger(`(() => { const f = document.getElementById("vf"); f.classList.add("down");
    f.style.transition = "transform .12s, left ${ms}ms ease-in-out"; })()`);
  await page.mouse.move(x1, y);
  await page.mouse.down();
  const steps = 14;
  await finger(`document.getElementById("vf").style.left = "${x2}px"`);
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(x1 + ((x2 - x1) * i) / steps, y);
    await wait(ms / steps);
  }
  await page.mouse.up();
  await finger(`document.getElementById("vf").classList.remove("down")`);
  at = { x: x2, y };
}
// a long press: down, held (the pop-up opens), up
async function hold(box, ms = 900) {
  await tap(box, ms);
}
// a drag up or down (a roller): the finger goes along
async function drag(x, y1, y2, ms = 700) {
  await moveTo(x, y1);
  await finger(`(() => { const f = document.getElementById("vf"); f.classList.add("down");
    f.style.transition = "transform .12s, top ${ms}ms ease-in-out"; })()`);
  await page.mouse.move(x, y1);
  await page.mouse.down();
  const steps = 20;
  await finger(`document.getElementById("vf").style.top = "${y2}px"`);
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(x, y1 + ((y2 - y1) * i) / steps);
    await wait(ms / steps);
  }
  await wait(120);
  await page.mouse.up();
  await finger(`document.getElementById("vf").classList.remove("down")`);
  at = { x, y: y2 };
}
const hide = () => finger(`document.getElementById("vf").style.opacity = 0`);
const caption = (text) =>
  finger(`(() => { const c = document.getElementById("vc"); c.textContent = ${JSON.stringify(text)}; c.style.opacity = ${text ? 1 : 0}; })()`);
const box = async (locator) => {
  await locator.waitFor();
  return locator.boundingBox();
};
const marker = (x, y) => page.locator(`room-tiles-panel rt-map .marker[transform="translate(${x} ${y})"]`).first();
const link = (text) => page.locator("room-tiles-panel rt-map .plink", { hasText: text }).first();

// ---- the story (paced to read: each caption first, then what it says) ----
await caption("Every room's tiles - and its photos");
await wait(2800);
await tap(await box(page.locator('room-tiles-panel button.head-btn[title="Photos"]')));
await wait(2200);
await caption("Tap what you see");
await wait(1600);
await tap(await box(marker(253, 627))); // the floor lamp: off
await wait(2200);
await caption("Hold it for more");
await wait(1600);
await hold(await box(marker(920, 215))); // the ceiling fan: its tile
await wait(1500);
{
  // its speed: up two (the roller dragged down - the faster rows are above)
  const sel = await box(page.locator("room-tiles-panel .popup rt-roller .opt.sel").first());
  const x = Math.round(sel.x + sel.width / 2), y = Math.round(sel.y + sel.height / 2);
  await drag(x, y, y + Math.round(sel.height * 2));
}
await wait(2200);
await tap({ x: 760, y: 470, width: 0, height: 0 }); // (beside the pop-up: it closes)
await wait(1400);
await caption("Swipe to the next photo");
await wait(1400);
await swipe(760, 330, 260, 520);
await wait(2400);
await caption("Doorways and stairs open the next room");
await wait(1800);
await tap(await box(link("Entry")));
await wait(2400);
await tap(await box(link("Upstairs")));
await wait(2400);
await tap(await box(link("Bedroom")));
await wait(2200);
await caption("Good night");
await wait(1400);
await tap(await box(marker(1009, 653))); // the bedside lamps
await wait(2000);
await hide();
await caption("Room Tiles - every room, one tap away");
await wait(3200);

await cdp.send("Page.stopScreencast");
await browser.close();

// ---- the video: each frame shown until the next (the last a moment) ----
const tmp = join(out, ".frames");
rmSync(tmp, { recursive: true, force: true });
mkdirSync(tmp, { recursive: true });
const list = [];
frames.forEach((f, i) => {
  const name = `f${String(i).padStart(5, "0")}.jpg`;
  writeFileSync(join(tmp, name), Buffer.from(f.data, "base64"));
  const next = frames[i + 1]?.t ?? f.t + 0.5;
  list.push(`file '${name}'`, `duration ${Math.max(0.001, next - f.t).toFixed(4)}`);
});
list.push(`file 'f${String(frames.length - 1).padStart(5, "0")}.jpg'`); // (concat: the last one's duration needs it again)
writeFileSync(join(tmp, "list.txt"), list.join("\n") + "\n");
const ff = (...args) => execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", join(tmp, "list.txt"), ...args]);
const vf = `fps=30,scale=${SIZE.width}:${SIZE.height}:flags=lanczos,format=yuv420p`;
ff("-vf", vf, "-c:v", "libx264", "-preset", "slow", "-crf", "24", "-movflags", "+faststart", "-an", join(out, "photos.mp4"));
ff("-vf", vf, "-c:v", "libvpx-vp9", "-crf", "36", "-b:v", "0", "-row-mt", "1", "-an", join(out, "photos.webm"));
rmSync(tmp, { recursive: true, force: true });
console.log(`photos.mp4, photos.webm: ${frames.length} frames, ${(frames.at(-1).t - frames[0].t).toFixed(1)} s`);
