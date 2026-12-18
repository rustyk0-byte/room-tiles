import { describe, expect, it } from "vitest";
import { browserFacts, feedbackDevices } from "./feedback";
import { issueUrl } from "./report";
import type { RoomTilesDoc } from "./types";

describe("browserFacts", () => {
  it("names the browser, its major version and the system - never the whole user agent", () => {
    const chrome = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.39 Mobile Safari/537.36";
    expect(browserFacts(chrome, 412.4, 915)).toEqual({ name: "chrome", version: "131", os: "android", window: "412x915" });
    const safari = "Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
    expect(browserFacts(safari, 1024, 768)).toMatchObject({ name: "safari", version: "18", os: "ios" });
    const edge = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.2903.51";
    expect(browserFacts(edge, 1920, 1080)).toMatchObject({ name: "edge", version: "131", os: "windows" });
    const firefox = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14.1; rv:132.0) Gecko/20100101 Firefox/132.0";
    expect(browserFacts(firefox, 1440, 900)).toMatchObject({ name: "firefox", version: "132", os: "macos" });
    const app = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Home Assistant/2024.11.1";
    expect(browserFacts(app, 390, 844)).toMatchObject({ name: "ha_app", version: "2024", os: "ios" });
    const webview = "Mozilla/5.0 (Linux; Android 16; Tab10 Build/BP2A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/141.0.7390.0 Mobile Safari/537.36";
    expect(browserFacts(webview, 1280, 800)).toMatchObject({ name: "android_webview", version: "141", os: "android" });
    expect(browserFacts("Something/1", 10, 10)).toEqual({ name: "other", os: "other", window: "10x10" });
  });
});

describe("feedbackDevices", () => {
  it("lists appliances, pools and vacuums by name, an appliance with its units", () => {
    const doc = {
      appliances: [{ id: "a1", name: "Washer", units: [{ id: "u1", label: "Washer", appliance: "washer" }] }],
      pools: [{ id: "p1", name: "Backyard Pool" }],
      robots: [{ id: "r1", name: "Matic" }],
    } as unknown as RoomTilesDoc;
    expect(feedbackDevices(doc)).toEqual([
      { subject: "pool", id: "p1", name: "Backyard Pool", units: [] },
      { subject: "robot", id: "r1", name: "Matic", units: [] },
      { subject: "appliance", id: "a1", name: "Washer", units: [{ id: "u1", label: "Washer" }] },
    ]);
    expect(feedbackDevices(undefined)).toEqual([]);
  });
});

describe("issueUrl", () => {
  const base = "https://github.com/o/r/issues/new";
  it("the kind's issue form and the title - never the report (it's pasted)", () => {
    const url = new URL(issueUrl({ title: "Bug: a + b & c", body: "x", url: base, template: "bug.yml", field: "report" }));
    expect(url.searchParams.get("template")).toBe("bug.yml");
    expect(url.searchParams.get("title")).toBe("Bug: a + b & c");
    expect(url.searchParams.has("report")).toBe(false);
    expect(url.searchParams.has("body")).toBe(false);
    expect(url.search).not.toMatch(/\+/); // (spaces as %20: a literal + stays a plus)
  });
  it("without a form: a blank issue with the title", () => {
    const url = new URL(issueUrl({ title: "Test report: X", body: "x", url: base }));
    expect(url.searchParams.get("title")).toBe("Test report: X");
    expect(url.searchParams.has("template")).toBe(false);
    expect(url.searchParams.has("body")).toBe(false);
  });
});

describe("rt-feedback", () => {
  type El = HTMLElement & { updateComplete: Promise<boolean>; doc?: RoomTilesDoc; hass?: unknown };
  const openBug = async (doc: RoomTilesDoc): Promise<El> => {
    const el = document.createElement("rt-feedback") as El;
    el.doc = doc;
    el.hass = { states: {} };
    document.body.append(el);
    await el.updateComplete;
    const bug = [...el.shadowRoot!.querySelectorAll<HTMLButtonElement>("button.choice")].find((b) => b.textContent!.includes("Report a bug"))!;
    bug.click();
    await el.updateComplete;
    return el;
  };
  const choices = (el: El) => [...el.shadowRoot!.querySelectorAll('button.choice[role="radio"]')].map((b) => b.textContent!.trim());
  const next = (el: El) => [...el.shadowRoot!.querySelectorAll<HTMLButtonElement>("button.primary")].at(-1)!;

  it("a home with only the web dashboard: no ESP32 panel choice, the dashboard is enough", async () => {
    const el = await openBug({} as RoomTilesDoc);
    expect(choices(el)).toEqual(["This dashboard", "Somewhere else"]);
    const words = el.shadowRoot!.querySelector("textarea")!;
    words.value = "The map editor froze.";
    words.dispatchEvent(new Event("input"));
    el.shadowRoot!.querySelector<HTMLButtonElement>('button.choice[role="radio"]')!.click();
    await el.updateComplete;
    expect(next(el).disabled).toBe(false);
    el.remove();
  });

  it("with panels: an ESP32 panel is one choice among others, never required", async () => {
    const doc = { panel_firmware: { panels: [{ device_id: "d1", name: "Kitchen", board: "elecrow-p4", running: "1" }, { device_id: "d2", name: "Office", board: "elecrow-p4", running: "1" }], images: [] } } as unknown as RoomTilesDoc;
    const el = await openBug(doc);
    expect(choices(el)).toEqual(["This dashboard", "An ESP32 panel", "Somewhere else"]);
    el.remove();
  });

  it("device data: ticking it opens the picker; the devices picked go with the report, until it's unticked", async () => {
    const home = { catalog: { entries: [] } } as unknown as RoomTilesDoc;
    const el = (await openBug(home)) as El & { _report?: { draft: Record<string, unknown> } };
    el.hass = { states: { "light.desk": { entity_id: "light.desk", state: "on", attributes: { friendly_name: "Desk Lamp" } } } };
    const root = el.shadowRoot!;
    const words = root.querySelector("textarea")!;
    words.value = "The lamp shows off.";
    words.dispatchEvent(new Event("input"));
    root.querySelector<HTMLButtonElement>('button.choice[role="radio"]')!.click();
    const box = () => root.querySelector<HTMLButtonElement>('[data-tip="feedback-devices"]')!;
    box().click();
    await el.updateComplete;
    const picker = root.querySelector("rt-entity-picker")!;
    expect(picker).not.toBeNull();
    picker.dispatchEvent(new CustomEvent("pick-many", { detail: { entities: ["light.desk"] } }));
    await el.updateComplete;
    expect(root.querySelector("rt-entity-picker")).toBeNull();
    expect(box().getAttribute("aria-checked")).toBe("true");
    expect(root.querySelector(".picked")!.textContent).toContain("Desk Lamp");
    next(el).click();
    await el.updateComplete;
    expect(el._report!.draft.devices_picked).toEqual(["light.desk"]);
    el.remove();

    // picker closed with nothing picked: the box goes back off
    const el2 = await openBug(home);
    el2.shadowRoot!.querySelector<HTMLButtonElement>('[data-tip="feedback-devices"]')!.click();
    await el2.updateComplete;
    el2.shadowRoot!.querySelector("rt-entity-picker")!.dispatchEvent(new CustomEvent("close"));
    await el2.updateComplete;
    expect(el2.shadowRoot!.querySelector('[data-tip="feedback-devices"]')!.getAttribute("aria-checked")).toBe("false");
    el2.remove();
  });

  it("the first screen: a bug, an idea or a question - an appliance is a bug's where, not a choice of its own", async () => {
    const el = document.createElement("rt-feedback") as El;
    el.doc = { appliances: [{ id: "a1", name: "Washer", units: [] }] } as unknown as RoomTilesDoc;
    el.hass = { states: {} };
    document.body.append(el);
    await el.updateComplete;
    const rows = [...el.shadowRoot!.querySelectorAll("button.choice")].map((b) => b.textContent!.trim());
    expect(rows).toEqual(["Report a bug", "Suggest an idea", "Ask a question"]);
    el.remove();
  });

  it("a bug with an appliance: which one - a tap opens its Report a problem with the words written", async () => {
    const doc = { appliances: [{ id: "a1", name: "Washer", units: [] }, { id: "a2", name: "Dryer", units: [] }] } as unknown as RoomTilesDoc;
    const el = await openBug(doc);
    const root = el.shadowRoot!;
    const words = root.querySelector("textarea")!;
    words.value = "The tile said Done too early.";
    words.dispatchEvent(new Event("input"));
    expect(choices(el)).toEqual(["This dashboard", "An appliance, pool or vacuum", "Somewhere else"]);
    [...root.querySelectorAll<HTMLButtonElement>('button.choice[role="radio"]')].find((b) => b.textContent!.includes("appliance"))!.click();
    await el.updateComplete;
    // (no Next: a tap on the appliance goes on)
    expect([...root.querySelectorAll("button.primary")]).toHaveLength(0);
    const units = [...root.querySelectorAll<HTMLButtonElement>(".units button.choice")];
    expect(units.map((b) => b.textContent!.trim())).toEqual(["Dryer", "Washer"]); // (by name)
    units[1].click();
    await el.updateComplete;
    const problem = root.querySelector("rt-problem") as (HTMLElement & { target?: string; words?: string }) | null;
    expect(problem?.target).toBe("a1");
    expect(problem?.words).toBe("The tile said Done too early.");
    el.remove();
  });

  it("device data stays in view but dimmed while the bug goes to an appliance's Report a problem", async () => {
    const doc = { appliances: [{ id: "a1", name: "Washer", units: [] }] } as unknown as RoomTilesDoc;
    const el = await openBug(doc);
    const root = el.shadowRoot!;
    [...root.querySelectorAll<HTMLButtonElement>('button.choice[role="radio"]')].find((b) => b.textContent!.includes("appliance"))!.click();
    await el.updateComplete;
    const row = root.querySelector(".devices")!;
    expect(row.classList.contains("off")).toBe(true);
    expect(row.hasAttribute("inert")).toBe(true);
    el.remove();
  });
});
