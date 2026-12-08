import { describe, expect, it } from "vitest";
import { backupError, copyName } from "./backup";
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
});
