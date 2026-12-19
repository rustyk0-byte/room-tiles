"""The robot vacuum rules (robot.py) as shared test cases -
tests/vectors/robot.json - that the apps' twin (frontend/src/core/robot.ts)
is checked against too (robot.test.ts): alerts, the tile's class and status
words, clean-mode options, and room queue runs step by step.

Written by Python, only read by the TypeScript tests: after a change to
robot.py, regenerate it -

    UPDATE_VECTORS=1 python -m pytest tests/test_robot_vectors.py

- and the TS twin must then pass the new cases too.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

from custom_components.room_tiles.robot import RoomQueue, RoomTimes, alert_word_of, clean_modes, mode_option, unknown_code, view

FILE = Path(__file__).parent / "vectors" / "robot.json"

CODES = [
    None, "", "no_error", "unknown", "water_tank_lid_open", "water_tank_empty", "dust_bin_full", "dust_bin_missing",
    "mop_cleaning_pad_missing", "stuck", "failed_to_find_charging_dock", "some_new_error", "  Dust_Bin_Full ",
]
OVERRIDES = {"some_new_error": "attention", "stuck": "none"}
STATES = [None, "", "unavailable", "unknown", "cleaning", "paused", "returning", "docked", "idle", "error", "Cleaning"]
OPTIONS = [
    ["Quick Vacuum", "Vacuum", "Deep Vacuum", "Quick Mop", "Mop", "Deep Mop", "Quick Vacuum+Mop", "Vacuum+Mop", "Deep Vacuum+Mop"],
    ["Sweep", "Sweep and mop", "Mop only"],
    ["Auto", "Turbo"],
    ["Mop", "Vacuum", "Deep Vacuum"],  # no vacuum+mop: both = vacuum only
    ["Mop", "Deep Mop"],
    [],
    ["Sweeping", "Mopping", "Sweeping and mopping", "Mopping after sweeping"],
    ["Vacuum", "Mop", "Vac & Mop", "Vac then Mop", "Vac -> Mop"],
]

# queue runs: (op, args...) - each op's step and the queue after it
RUNS = [
    [
        ["add", "kitchen"], ["add", "hall"], ["add", "office"], ["add", "hall"], ["move", "hall", 0],
        ["start", "docked", "none", True], ["sent", "hall"], ["on_state", "docked", "cleaning", "none"],
        ["on_state", "cleaning", "returning", "none"], ["sent", "kitchen"], ["on_state", "returning", "cleaning", "none"],
        ["remove", "office"], ["on_state", "cleaning", "returning", "none"], ["on_state", "returning", "docked", "none"],
    ],
    [
        ["add", "kitchen"], ["start", "docked", "none", False], ["sent", "kitchen"], ["add", "kitchen"], ["add", "bar"],
        ["on_alert", "attention", 1000], ["start", "cleaning", "attention", True], ["on_alert", "attention", 1000 + 12 * 3600],
    ],
    [
        ["add", "kitchen"], ["add", "bar"], ["sent", "kitchen"], ["on_state", "cleaning", "idle", "none", False, True],
        ["on_state", "idle", "docked", "none"], ["add", "hall"], ["start", "paused", "none", True], ["stop_and_clear"],
    ],
    [
        ["add", "a"], ["sent", "a"], ["on_state", "cleaning", "idle", "none", True, True], ["on_state", "cleaning", "idle", "none"],
        ["add", "b"], ["clear"], ["skip"], ["let_go"], ["on_state", "returning", "docked", "none"], ["move", "zzz", 3],
    ],
    # vacuum, then mop in two passes: the mop pass waits for the vacuum at rest
    [
        ["set_mode", "then", True], ["add", "kitchen"], ["add", "hall"], ["start", "docked", "none", True],
        ["sent", "kitchen", "vacuum"], ["on_state", "cleaning", "returning", "none"], ["sent", "hall", "vacuum"],
        ["on_state", "cleaning", "returning", "none"], ["on_state", "returning", "docked", "none"],
        ["sent", "kitchen", "mop"], ["add", "office"], ["on_state", "cleaning", "idle", "none"],
        ["sent", "hall", "mop"], ["on_alert", "attention", 5], ["start", "cleaning", "attention", True],
        ["set_mode", "vacuum"], ["on_state", "cleaning", "returning", "none"], ["sent", "office", "vacuum"],
        ["set_mode", "then", True], ["sent", "office", "vacuum"], ["remove", "office"], ["set_mode", "polish"],
        ["set_mode", "then", False], ["add", "bar"], ["start", "docked", "none", True], ["clear"], ["stop_and_clear"],
    ],
]


# room times (RoomTimes): ops on the times + a queue for queue_minutes; each
# op's result and the times after it
TIME_RUNS = [
    [
        ["start", "kitchen", "vacuum", 0], ["finish", "kitchen", 600], ["seconds", "kitchen", "vacuum"],
        ["start", "kitchen", "vacuum", 1000], ["pause", 1100], ["until", 1150], ["resume", 1400],
        ["until", 1500], ["finish", "kitchen", 2100], ["seconds", "kitchen", "vacuum"], ["seconds", "kitchen", "mop"],
        ["start", "hall", "both", 3000], ["until", 3100], ["finish", "office", 3200], ["finish", "hall", 3030],
    ],
    [
        ["start", "bar", "mop", 0], ["spoil"], ["start", "bar", "mop", 100], ["finish", "bar", 900],
        ["start", "bar", "mop", 1000], ["finish", "bar", 1000 + 5 * 3600], ["start", "bar", None, 0], ["drop"], ["finish", "bar", 500],
    ],
    [
        ["start", "a", "vacuum", 0], ["finish", "a", 300], ["start", "a", "vacuum", 0], ["finish", "a", 400],
        ["start", "a", "vacuum", 0], ["finish", "a", 900], ["start", "a", "vacuum", 0], ["finish", "a", 1000],
        ["start", "a", "mop", 0], ["finish", "a", 200], ["start", "b", "vacuum", 0], ["finish", "b", 125],
        ["seconds", "a", "vacuum"], ["start", "a", "vacuum", 5000], ["until", 5000], ["until", 5700],
        ["queue_minutes", ["a", "b", "c"], "vacuum", False, []],
        ["queue_minutes", ["a", "b"], "then", True, ["b"]],
        ["queue_minutes", ["b", "a"], "mop", False, []],
    ],
]


def _times(rt: RoomTimes) -> dict:
    return json.loads(json.dumps(rt.as_dict()))


def _time_run(ops: list) -> list[dict]:
    rt = RoomTimes()
    out = []
    for op in ops:
        name, *args = op
        if name == "queue_minutes":
            queue, mode, two, vacuumed = args
            q = RoomQueue(queue=list(queue), mode=mode, two_pass=two, vacuumed=list(vacuumed))
            res = rt.queue_minutes(q)
        else:
            res = getattr(rt, name)(*args)
        out.append({"op": op, "result": res, "after": _times(rt)})
    return out


def _state(q: RoomQueue) -> dict:
    return {
        "queue": list(q.queue), "current": q.current, "error_since": q.error_since, "taken_over": q.taken_over, "gen": q.gen, "sends": q.sends,
        "mode": q.mode, "two_pass": q.two_pass, "vacuumed": list(q.vacuumed), "current_mode": q.current_mode, "waiting": q.waiting,
    }


def _step(s) -> dict | None:
    return None if s is None else {"action": s.action, "area": s.area, "mode": s.mode}


def _run(ops: list) -> list[dict]:
    q = RoomQueue(queue=[])
    out = []
    for op in ops:
        name, *args = op
        res = None
        if name == "let_go":
            q.let_go()
        else:
            res = getattr(q, name)(*args)
        row: dict = {"op": op, "after": _state(q)}
        if name in ("start", "skip", "stop_and_clear", "on_state"):
            row["step"] = _step(res)
        if name == "on_state":
            row["finished"] = q.finished
        if name == "on_alert":
            row["gave_up"] = res
        out.append(row)
    return out


def _cases() -> dict:
    alerts = []
    for c in CODES:
        for o in (None, OVERRIDES):
            a, word = alert_word_of(c, o)
            alerts.append({"code": c, "overrides": o, "alert": a, "word": word, "unknown": unknown_code(c)})
    views = []
    for s in STATES:
        for c in (None, "water_tank_empty", "stuck", "some_new_error"):
            for room, taken in (("", False), ("Kitchen", False), ("", True)):
                v = view(s, c, room, taken, OVERRIDES if c == "some_new_error" else None)
                views.append({"state": s, "code": c, "room": room, "taken_over": taken, "cls": v.cls, "alert": v.alert, "status": v.status_word, "alert_word": v.alert_word, "code_out": v.code})
    modes = [{"options": o, "mode": m, "option": mode_option(o, m)} for o in OPTIONS for m in ("vacuum", "mop", "both", "then")]
    offered = [{"options": o, "modes": clean_modes(o)} for o in OPTIONS]
    return {
        "_about": "Generated by tests/test_robot_vectors.py from robot.py - do not edit; regenerate (UPDATE_VECTORS=1).",
        "overrides": OVERRIDES,
        "alerts": alerts,
        "views": views,
        "modes": modes,
        "offered": offered,
        "runs": [_run(r) for r in RUNS],
        "times": [_time_run(r) for r in TIME_RUNS],
    }


def test_shared_robot_cases():
    want = _cases()
    if os.environ.get("UPDATE_VECTORS"):
        FILE.write_text(json.dumps(want, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    assert FILE.exists(), "no shared robot cases yet: UPDATE_VECTORS=1"
    have = json.loads(FILE.read_text(encoding="utf-8"))
    assert have == json.loads(json.dumps(want)), "robot rules changed: regenerate the shared cases (UPDATE_VECTORS=1) and check the TS twin"
