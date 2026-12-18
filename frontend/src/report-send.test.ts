import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./report";
import { issueUrl } from "./report";
import { issue, type Issue } from "./core/report";
import { IN_HA, setHost } from "./host/host";
import { t } from "./i18n";

// Send, for every kind of report: the report's text as it goes in the issue,
// and one button - Copy and open GitHub: it copies the report and opens a new
// issue with nothing filled in but its title (GitHub puts text it was given
// in an address back over a paste). Too long to paste: a file to attach - in
// an app, through its Share sheet, before GitHub opens.

const KINDS = ["model", "unknown_state", "problem", "bug", "idea", "question", "test", "recording"];
const FORMS: Record<string, string> = {
  model: "model.yml",
  unknown_state: "unknown_state.yml",
  problem: "problem.yml",
  bug: "bug.yml",
  idea: "idea.yml",
  question: "question.yml",
};

function report(kind: string, rows: number): Issue {
  const recording = Array.from({ length: rows }, (_, i) => ({ t: i * 1.5, role: "clean_mode", state: i % 2 ? "Vacuum" : "Vacuum+Mop" }));
  return issue({ description: "This is me testing a report", kind_of_device: "vacuum", outcome: "works", recording }, kind);
}

const opened: string[] = [];
const steps: string[] = [];
let copied: string[];
let execOk: boolean;
let writeText: ReturnType<typeof vi.fn>;

beforeEach(() => {
  opened.length = 0;
  steps.length = 0;
  copied = [];
  execOk = true;
  vi.spyOn(window, "open").mockImplementation((url) => {
    opened.push(String(url));
    steps.push("open");
    return null;
  });
  // the copy in the tap (a selected text box + execCommand)
  Object.defineProperty(document, "execCommand", {
    value: vi.fn(() => {
      if (!execOk) return false;
      const area = document.querySelector("textarea");
      copied.push(area?.value ?? "");
      steps.push("copy");
      return true;
    }),
    configurable: true,
  });
  writeText = vi.fn(async (text: string) => {
    copied.push(text);
    steps.push("clipboard");
  });
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});

afterEach(() => {
  vi.restoreAllMocks();
  setHost(IN_HA);
  document.body.innerHTML = "";
});

async function dialog(iss: Issue): Promise<HTMLElement & Record<string, any>> {
  const el = document.createElement("rt-report") as HTMLElement & Record<string, any>;
  el._step = "check";
  el._preview = { issue: iss, report: {}, summary: [] };
  document.body.append(el);
  await el.updateComplete;
  return el;
}

const shadow = (el: HTMLElement) => el.shadowRoot!;
const button = (el: HTMLElement, label: string) =>
  [...shadow(el).querySelectorAll("button")].find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;

describe("Send", () => {
  it("Check before sending: Send - GitHub only from the report's own view", async () => {
    const el = await dialog(report("bug", 3));
    expect(button(el, t("report.send"))).toBeDefined();
    expect(button(el, t("report.copy_open"))).toBeUndefined();
  });

  it.each(KINDS)("%s: Send shows the issue's text and one button, Copy and open GitHub", async (kind) => {
    const iss = report(kind, 3);
    const el = await dialog(iss);
    button(el, t("report.send"))!.click();
    await el.updateComplete;
    expect(shadow(el).querySelector(".dialog.sent .title")?.textContent).toBe(t("report.sent"));
    expect(shadow(el).querySelector(".dialog.sent pre")?.textContent).toBe(iss.body);
    const buttons = [...shadow(el).querySelectorAll(".dialog.sent .buttons button")].map((b) => b.textContent?.trim());
    expect(buttons).toEqual([t("report.copy_open")]);
  });

  it.each(KINDS)("%s: Copy and open GitHub copies the report, then opens an issue with only its title", async (kind) => {
    const iss = report(kind, 60);
    const el = await dialog(iss);
    await el._openGitHub();
    expect(steps).toEqual(["copy", "open"]);
    expect(copied).toEqual([iss.body]);
    expect(el._opened).toBe("copied");
    expect(opened).toEqual([issueUrl(iss)]);
    const q = new URL(opened[0]).searchParams;
    expect(q.get("title")).toBe(iss.title);
    expect(q.get("template")).toBe(FORMS[kind] ?? null);
    expect(q.get("report")).toBeNull();
    expect(q.get("body")).toBeNull();
    expect(opened[0].length).toBeLessThan(400);
  });

  it("the copy in the tap fails: the clipboard's own way, still before GitHub", async () => {
    execOk = false;
    const iss = report("problem", 5);
    const el = await dialog(iss);
    await el._openGitHub();
    expect(steps).toEqual(["clipboard", "open"]);
    expect(el._opened).toBe("copied");
  });

  it("nothing can copy: says so (select it and copy it), and GitHub still opens", async () => {
    execOk = false;
    writeText.mockRejectedValueOnce(new Error("not allowed"));
    const el = await dialog(report("bug", 5));
    el._raw = true;
    await el._openGitHub();
    await el.updateComplete;
    expect(el._opened).toBe("uncopied");
    expect(opened).toHaveLength(1);
    expect(shadow(el).querySelector(".dialog.sent .warn")?.textContent).toBe(t("report.copy_failed"));
  });

  it("the button again: copied again (the clipboard got something else meanwhile)", async () => {
    const iss = report("idea", 10);
    const el = await dialog(iss);
    el._raw = true;
    await el.updateComplete;
    button(el, t("report.copy_open"))!.click();
    await vi.waitFor(() => expect(opened).toHaveLength(1));
    button(el, t("report.copy_open"))!.click();
    await vi.waitFor(() => expect(opened).toHaveLength(2));
    expect(copied).toEqual([iss.body, iss.body]);
  });

  it("after the button: what to do next, under the report", async () => {
    const el = await dialog(report("question", 3));
    el._raw = true;
    await el._openGitHub();
    await el.updateComplete;
    expect(shadow(el).querySelector(".dialog.sent .done")?.textContent).toBe(t("report.copied"));
  });

  it("too long to paste, in a browser: Save and open GitHub downloads it, then opens GitHub", async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      steps.push(`download ${this.download}`);
    });
    const iss = report("problem", 1500);
    expect(iss.body.length).toBeGreaterThan(60000);
    const el = await dialog(iss);
    el._raw = true;
    await el.updateComplete;
    expect(shadow(el).querySelector(".dialog.sent .title")?.textContent).toBe(t("report.sent_file"));
    expect(button(el, t("report.save_open"))).toBeDefined();
    expect(button(el, t("report.copy_open"))).toBeUndefined();
    await el._openGitHub();
    expect(click).toHaveBeenCalledOnce();
    expect(el._opened).toBe("file");
    expect(steps).toEqual(["download room-tiles-report.md", "open"]);
    expect(copied).toEqual([]);
  });

  it("too long to paste, in an app: its Share sheet first, then GitHub", async () => {
    const saveFile = vi.fn(async (name: string, file: Blob) => {
      await new Promise((r) => setTimeout(r, 5));
      steps.push(`share ${name} ${file.size}`);
    });
    setHost({ ...IN_HA, saveFile });
    const iss = report("recording", 1500);
    const el = await dialog(iss);
    await el._openGitHub();
    expect(el._opened).toBe("file");
    expect(steps).toEqual([`share room-tiles-report.md ${new Blob([iss.body]).size}`, "open"]);
  });

  it("the Share sheet failing still opens GitHub", async () => {
    setHost({ ...IN_HA, saveFile: async () => Promise.reject(new Error("no app")) });
    const el = await dialog(report("problem", 1500));
    await el._openGitHub();
    expect(opened).toHaveLength(1);
  });

  it("opening GitHub tells the card (a recording asks whether it went through)", async () => {
    const el = await dialog(report("recording", 3));
    const heard = vi.fn();
    el.addEventListener("opened", heard);
    await el._openGitHub();
    expect(heard).toHaveBeenCalledOnce();
  });
});

const FORMS_DIR = resolve(process.cwd(), "../.github/ISSUE_TEMPLATE"); // (tests run in frontend/)

describe("GitHub's issue forms", () => {
  it.each(Object.entries(FORMS))("%s opens %s, which has the report field", (_kind, form) => {
    const yml = readFileSync(resolve(FORMS_DIR, form), "utf8");
    expect(yml).toMatch(/^\s+id: report\s*$/m);
  });

  it("blank issues stay allowed (test reports and recordings have no form)", () => {
    const yml = readFileSync(resolve(FORMS_DIR, "config.yml"), "utf8");
    expect(yml).toMatch(/^blank_issues_enabled: true\s*$/m);
  });
});
