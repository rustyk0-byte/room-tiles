// The robot vacuum rules' TS twin against the integration's own cases
// (tests/vectors/robot.json, written by tests/test_robot_vectors.py from robot.py).
import { describe, expect, it } from "vitest";
import cases from "../../../tests/vectors/robot.json";
import { RoomQueue, alertWordOf, cleanModes, modeOption, robotView, unknownCode, type Alert, type CleanMode } from "./robot";

describe("robot.ts = robot.py", () => {
  it("sorts alerts as the integration does", () => {
    for (const c of cases.alerts) {
      const [alert, word] = alertWordOf(c.code, c.overrides ?? undefined);
      expect([c.code, alert, word], JSON.stringify(c)).toEqual([c.code, c.alert, c.word]);
      expect(unknownCode(c.code), String(c.code)).toBe(c.unknown);
    }
  });

  it("shows the same class and status words", () => {
    for (const c of cases.views) {
      const v = robotView(c.state, c.code, c.room, c.taken_over, c.code === "some_new_error" ? cases.overrides : undefined);
      expect({ cls: v.cls, alert: v.alert, status: v.status, alert_word: v.alertWord, code_out: v.code }, JSON.stringify(c)).toEqual({
        cls: c.cls,
        alert: c.alert,
        status: c.status,
        alert_word: c.alert_word,
        code_out: c.code_out,
      });
    }
  });

  it("picks the same clean-mode options", () => {
    for (const c of cases.modes) expect(modeOption(c.options, c.mode as CleanMode) ?? null, JSON.stringify(c)).toBe(c.option);
    for (const c of cases.offered) expect(cleanModes(c.options), JSON.stringify(c)).toEqual(c.modes);
  });

  it("runs the room queue step by step as the integration does", () => {
    for (const run of cases.runs) {
      const q = new RoomQueue();
      for (const row of run) {
        const [name, ...args] = row.op as [string, ...any[]];
        let res: unknown;
        switch (name) {
          case "add": q.add(args[0]); break;
          case "remove": q.remove(args[0]); break;
          case "move": q.move(args[0], args[1]); break;
          case "sent": q.sent(args[0], args[1] ?? null); break;
          case "set_mode": q.setMode(args[0], args[1] ?? false); break;
          case "clear": q.clear(); break;
          case "let_go": q.letGo(); break;
          case "skip": res = q.skip(); break;
          case "stop_and_clear": res = q.stopAndClear(); break;
          case "start": res = q.start(args[0], args[1] as Alert, args[2]); break;
          case "on_state": res = q.onState(args[0], args[1], args[2] as Alert, args[3] ?? false, args[4] ?? false); break;
          case "on_alert": res = q.onAlert(args[0] as Alert, args[1]); break;
          default: throw new Error(name);
        }
        const r = row as Record<string, unknown>;
        expect(q.state(), JSON.stringify(row.op)).toEqual(row.after);
        if ("step" in r) {
          const s = res as { action: string; area?: string; mode: string } | null;
          expect(s ? { action: s.action, area: s.area ?? null, mode: s.mode } : null, JSON.stringify(row.op)).toEqual(r.step);
        }
        if ("gave_up" in r) expect(res, JSON.stringify(row.op)).toBe(r.gave_up);
      }
    }
  });
});
