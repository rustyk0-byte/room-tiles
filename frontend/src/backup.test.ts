import { describe, expect, it } from "vitest";
import { backupError, copyName, copyWarnings } from "./backup";
import { SharedDataError } from "./data/shared-data";
import { t } from "./i18n";

describe("Back up and restore", () => {
  it("names a copy by the day it was made", () => {
    expect(copyName(new Date(2026, 0, 5, 23, 59))).toBe("room-tiles-2026-01-05.zip");
  });

  it("says what went wrong in words, never the code", () => {
    const err = (code: ConstructorParameters<typeof SharedDataError>[0], msg?: string) => backupError(new SharedDataError(code, msg));
    expect(err("invalid", "newer")).toBe(t("backup.err_newer"));
    expect(err("invalid", "too_big")).toBe(t("backup.err_too_big"));
    expect(err("invalid", "format")).toBe(t("backup.err_format"));
    expect(err("invalid", "areas: not Room Tiles data")).toBe(t("backup.err_format"));
    expect(err("not_allowed")).toBe(t("backup.err_admin"));
    expect(err("offline")).toBe(t("backup.err_offline"));
    expect(err("failed", "500")).toBe(t("backup.err_failed"));
    expect(backupError(new Error("x"))).toBe(t("backup.err_failed"));
  });

  it("tells before another home's copy, and how many of its areas this home has", () => {
    const doc = { home_id: "aaaa", areas: [{ id: "office" }, { id: "hall" }] } as never;
    expect(copyWarnings({ home: "aaaa", areas: ["office", "hall"] }, doc)).toEqual([]);
    expect(copyWarnings({ home: "", areas: ["office"] }, doc)).toEqual([]); // (an older copy: no home said)
    expect(copyWarnings({ home: "bbbb", areas: ["office", "hall"] }, doc)).toEqual([t("backup.other_home")]); // (e.g. a new install)
    expect(copyWarnings({ home: "bbbb", areas: ["kitchen", "office", "den"] }, doc)).toEqual([t("backup.other_home"), t("backup.areas_kept", { n: 1, total: 3 })]);
    expect(copyWarnings({ home: "aaaa", areas: ["office", "gone"] }, doc)).toEqual([t("backup.areas_kept", { n: 1, total: 2 })]);
    expect(copyWarnings(null, doc)).toEqual([]);
  });
});
