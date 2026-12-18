import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./report";
import { issueUrl } from "./report";
import { issue, type Issue } from "./core/report";
import { IN_HA, setHost } from "./host/host";
import { t } from "./i18n";

// Open GitHub, for every kind of report: a short one goes in the new issue's
// address; one too long for an address (GitHub turns away an address plus
// cookies past ~6.5 KB) is copied; one too long to paste is a file to
// attach - in an app, through its Share sheet, before GitHub opens.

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
let writeText: ReturnType<typeof vi.fn>;

beforeEach(() => {
  opened.length = 0;
  steps.length = 0;
  vi.spyOn(window, "open").mockImplementation((url) => {
    opened.push(String(url));
    steps.push("open");
    return null;
  });
  writeText = vi.fn(async () => void steps.push("copy"));
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});

afterEach(() => {
  vi.restoreAllMocks();
  setHost(IN_HA);
});

async function send(iss: Issue): Promise<HTMLElement & Record<string, any>> {
  const el = document.createElement("rt-report") as HTMLElement & Record<string, any>;
  el._preview = { issue: iss };
  await el._openGitHub();
  return el;
}

describe("Open GitHub", () => {
  it.each(KINDS)("%s: a short report goes in the address, in its issue form", async (kind) => {
    const iss = report(kind, 3);
    const el = await send(iss);
    expect(el._opened).toBe("url");
    expect(opened).toEqual([issueUrl(iss, iss.body)]);
    expect(opened[0].length).toBeLessThanOrEqual(3000);
    const q = new URL(opened[0]).searchParams;
    if (FORMS[kind]) {
      expect(q.get("template")).toBe(FORMS[kind]);
      expect(q.get("report")).toBe(iss.body);
    } else {
      expect(q.get("template")).toBeNull();
      expect(q.get("body")).toBe(iss.body);
    }
    expect(writeText).not.toHaveBeenCalled();
  });

  it.each(KINDS)("%s: a report too long for an address is copied, then GitHub opens", async (kind) => {
    const iss = report(kind, 60);
    expect(issueUrl(iss, iss.body).length).toBeGreaterThan(3000);
    const el = await send(iss);
    expect(el._opened).toBe("copied");
    expect(writeText).toHaveBeenCalledWith(iss.body);
    expect(steps).toEqual(["copy", "open"]);
    expect(opened[0]).toBe(issueUrl(iss, t("report.paste_here")));
    expect(opened[0].length).toBeLessThanOrEqual(3000);
  });

  it("the report the old limit let through (~6,000 characters) is copied now", async () => {
    const iss = report("problem", 45);
    const url = issueUrl(iss, iss.body).length;
    expect(url).toBeGreaterThan(5000);
    expect(url).toBeLessThan(7000);
    expect((await send(iss))._opened).toBe("copied");
  });

  it("no clipboard: the report is shown to copy by hand, and GitHub still opens", async () => {
    writeText.mockRejectedValueOnce(new Error("not allowed"));
    const el = await send(report("bug", 60));
    expect(el._raw).toBe(true);
    expect(opened).toHaveLength(1);
  });

  it("too long to paste, in a browser: downloaded as a file, then GitHub opens", async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      steps.push(`download ${this.download}`);
    });
    const iss = report("problem", 1500);
    expect(iss.body.length).toBeGreaterThan(60000);
    const el = await send(iss);
    expect(click).toHaveBeenCalledOnce();
    expect(el._opened).toBe("file");
    expect(steps).toEqual(["download room-tiles-report.md", "open"]);
    expect(opened[0]).toBe(issueUrl(iss, t("report.attach_here")));
  });

  it("too long to paste, in an app: its Share sheet first, then GitHub", async () => {
    const saveFile = vi.fn(async (name: string, file: Blob) => {
      await new Promise((r) => setTimeout(r, 5));
      steps.push(`share ${name} ${file.size}`);
    });
    setHost({ ...IN_HA, saveFile });
    const iss = report("recording", 1500);
    const el = await send(iss);
    expect(el._opened).toBe("file");
    expect(steps).toEqual([`share room-tiles-report.md ${new Blob([iss.body]).size}`, "open"]);
  });

  it("the Share sheet failing still opens GitHub", async () => {
    setHost({ ...IN_HA, saveFile: async () => Promise.reject(new Error("no app")) });
    await send(report("problem", 1500));
    expect(opened).toHaveLength(1);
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
