import { afterEach, describe, expect, it, vi } from "vitest";
import { setShared } from "./data/current";
import { SharedDataError, type SharedData, type SharedStatus } from "./data/shared-data";
import { t } from "./i18n";
import { SAVE_FAILED, saveError, saveQuietly } from "./ui";

const withStatus = (st: Partial<SharedStatus>) => setShared({ status: () => ({ mode: "edit", sync: "ok", canExport: true, canImport: true, ...st }) } as unknown as SharedData);

describe("a refused change, on the screen", () => {
  afterEach(() => setShared(undefined));
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const err = (code: ConstructorParameters<typeof SharedDataError>[0], msg?: string) => saveError(new SharedDataError(code, msg));

  it("says what went wrong in words, never Drive's or HA's own text", () => {
    withStatus({});
    expect(err("offline", "Drive check: TypeError: Failed to fetch")).toBe(t("save.err_offline"));
    expect(err("full", "Drive save: 403 storageQuotaExceeded")).toBe(t("save.err_full"));
    expect(err("failed", "Drive save: 503")).toBe(t("save.err_failed"));
    expect(err("view_only", "newer")).toBe(t("save.err_failed"));
    expect(err("not_allowed", "Unauthorized")).toBe(t("save.err_admin"));
    expect(saveError(new Error("boom"))).toBe(t("save.err_failed"));
    // (the house rules' refusals: as they are)
    expect(err("invalid", "no area 'attic'")).toBe("no area 'attic'");
  });

  it("signed out of Google Drive: says to sign in again", () => {
    withStatus({ mode: "view", why: "signed_out", sync: "problem" });
    expect(err("not_allowed", "Drive save: 401")).toBe(t("save.err_signed_out"));
    expect(err("view_only", "signed_out")).toBe(t("save.err_signed_out"));
  });

  it("looked at only: the reason when it's known", () => {
    withStatus({ mode: "view", why: "offline", sync: "offline" });
    expect(err("view_only", "offline")).toBe(t("save.err_offline"));
    withStatus({ mode: "view", why: "not_allowed", sync: "ok" });
    expect(err("view_only", "not_allowed")).toBe(t("save.err_admin"));
  });

  it("a change saved without waiting: refused - the words go to the bar", async () => {
    withStatus({});
    const got: string[] = [];
    const on = (e: Event) => got.push((e as CustomEvent<string>).detail);
    window.addEventListener(SAVE_FAILED, on);
    saveQuietly(Promise.reject(new SharedDataError("offline")));
    saveQuietly(Promise.resolve());
    await new Promise((r) => setTimeout(r, 0));
    window.removeEventListener(SAVE_FAILED, on);
    expect(got).toEqual([t("save.err_offline")]);
  });
});
