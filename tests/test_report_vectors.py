"""The report scrubber (report.py) as shared test cases - tests/vectors/
report.json - that the app's twin (frontend/src/core/report.ts) is checked
against too (core/report.test.ts). Home Assistant builds its reports with the
Python; a Google Home or Apple Home home in the app with the TypeScript: the
same report must come out of both.

The file is written by Python and only read by the TypeScript tests: after a
change to the scrubber, regenerate it -

    UPDATE_VECTORS=1 python -m pytest tests/test_report_vectors.py

- and the TS twin must then pass the new cases too.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

from custom_components.room_tiles.report import description_warnings, issue, sample_report, scrub, summary, _words

FILE = Path(__file__).parent / "vectors" / "report.json"

SECRETS = ["edith dryer", "edith", "grandma's dryer", "grandma", "sensor.grandmas_dryer_status", "maple", "a1b2c3d4", "kitchen"]

SCRUB = [
    ("the developer test report", sample_report(), SECRETS),
    (
        "a bug on the dashboard: browser, errors masked",
        {
            "kind": "bug",
            "description": "Tapping Edith's dryer at 7:15 pm froze it.\nSee 192.168.1.20",
            "where": "dashboard",
            "browser": {"name": "chrome", "version": "131", "os": "android", "window": "1280x800"},
            "errors": [
                {"ago_s": 12, "message": "TypeError at https://ha.local:8123/x: sensor.edith_dryer_status is null (Edith)", "where": "app.js:3:5123"},
                {"ago_s": 40, "message": "failed for aa:bb:cc:dd:ee:ff at 2026-11-17 13:00 by bob@example.com", "where": "C:/Users/x/app.js:1"},
                {"ago_s": "soon", "message": "", "where": "room-tiles-panel.js:1:2"},
            ],
            "room_tiles": "0.1.13",
            "smart_home": "google_home",
        },
        SECRETS,
    ),
    (
        "an idea from a Google home",
        {"kind": "idea", "description": "  Bigger clock please  ", "room_tiles": "0.1.13", "smart_home": "google_home", "secret": "x"},
        SECRETS,
    ),
    (
        "a question with device data: Home Assistant's attributes, a Google device's traits",
        {
            "kind": "question",
            "description": "Why does the washer show stopped?",
            "room_tiles": "0.1.16",
            "devices": [
                {
                    "domain": "light",
                    "state": "on",
                    "attributes": {"friendly_name": "Edith's Lamp", "brightness": 180, "supported_color_modes": ["xy", "color_temp"], "effect": {"x": 1}},
                    "integration": {"domain": "hue", "version": "2026.12.0"},
                    "device": {"manufacturer": "Signify", "model": "LCA001", "serial_number": "ABC123456789", "sw_version": "1.104.2"},
                    "entity_id": "light.ediths_lamp",
                },
                {
                    "domain": "sensor",
                    "type": "LaundryWasher",
                    "online": True,
                    "state": "running",
                    "device": {"manufacturer": "GE Appliances"},
                    "traits": {
                        "operational": {"state": "running", "phases": ["Pre-wash", "Main wash", "Rinse"], "phase": 1, "countdown": 1800},
                        "on_off": {"on": True},
                        "basic": {"name": "Edith's washer", "vendor": "GE"},
                        "onOff": {"on": True},
                        "empty": {},
                    },
                    "name": "Edith's washer",
                },
            ],
        },
        SECRETS,
    ),
    ("a smart home that isn't one", {"kind": "question", "smart_home": "home_assistant", "description": "Why?"}, []),
    (
        "a recording: times, attributes, a preset",
        {
            "kind": "recording",
            "kind_of_device": "washer",
            "preset": "ge_home_washer",
            "device": {"manufacturer": "GE Appliances", "model": "GFW850SPN", "name": "x", "sw_version": "1.2.3"},
            "integration": {"domain": "ge_home", "version": "2026.10.1"},
            "recording": [
                {"t": 1763384400, "role": "status", "state": "idle", "attributes": {"cycle": "cotton", "room": "Laundry", "Spin": "x"}},
                {"t": 1763384490.5, "role": "status", "state": "washing", "attributes": {"temp": 40, "options": ["a", "b"], "nested": [[1]]}},
                {"t": 1763388000000, "role": "time_left", "state": 35, "attributes": {"at": "2026-11-17T14:00:00Z"}},
                {"t": "2026-11-17T13:30:00+0000", "role": "room_tiles", "state": "Edith washing"},
            ],
            "events": [{"t": 1763384400, "event": "ha_started"}, {"t": 1763384500, "event": "nope"}],
            "cycle": {"from": "history", "ended": "quiet", "trimmed": 3},
        },
        SECRETS,
    ),
    (
        "a model report: checklist, outcome, answers",
        {
            "kind": "model",
            "outcome": "partly",
            "checklist": {"time_left": "works", "door": "broken", "device_name": "works", "X": "works", "extra": "maybe"},
            "answers": [{"role": "status", "state": "steam_fresh", "answer": "running"}, {"role": "status", "state": "x", "answer": "huh"}],
            "states": [{"role": "status", "state": "SN12345678AB", "attributes": {}}, {"role": "door", "state": "open"}],
            "preset": "not_a_preset",
            "layout": "shared",
        },
        SECRETS,
    ),
    (
        "a panel bug",
        {
            "kind": "bug",
            "where": "panel",
            "panel": {
                "board": "elecrow-p4-10in",
                "firmware": "0.1.13",
                "build": "deadbeef",
                "hand_built": False,
                "online": True,
                "reset_reason": "Software reset",
                "uptime_s": 3600,
                "restarts_24h": [{"ago_s": 120}, {"ago_s": 1763384400}],
                "heap_free": 12345,
                "psram_free": "lots",
            },
        },
        SECRETS,
    ),
    ("not a map at all", {"kind": "bug", "browser": "chrome", "errors": {"a": 1}, "states": [1, 2]}, []),
    ("unicode states", {"kind": "unknown_state", "states": [{"role": "status", "state": "Trocknen läuft", "attributes": {"stufe": "Öko 40°"}}]}, []),
    (
        "all my answers",
        {
            "kind": "unknown_state",
            "answered": [
                {"kind_of_device": "dryer", "preset": "ge_home_dryer", "device": {"manufacturer": "GE Appliances", "model": "PTD9000SN", "serial_number": "D99"},
                 "answers": [{"role": "status", "state": "steam_fresh", "answer": "running"}], "entity_id": "sensor.edith_dryer",
                 "states": [{"role": "status", "attributes": {"options": ["idle", "steam_fresh"]}}]},
                {"kind_of_device": "toaster", "answers": [{"role": "error", "state": "mystery", "answer": "needs_you"}, {"role": "error", "state": "x", "answer": "maybe"}]},
            ],
        },
        SECRETS,
    ),
]

WARNINGS = [
    ("", SECRETS),
    ("Edith's dryer stops at 7:15 pm at 12 Maple Street. Call +1 (555) 123-4567 or mail me@example.com", SECRETS),
    ("Version 2026.11.2 broke the kitchen tile; serial A1B2C3D4E5F6G7, see www.example.com", SECRETS),
    ("Nothing personal here", SECRETS),
    ("Edith edith EDITH", SECRETS),
]

WORDS = ["", "TV", "Jamie's Office", "  Living Room Lamp  ", "Edith_Dryer.status", "Garage (Side) Door", "Kitchen"]

# (issue bodies: values written the same by json.dumps and JSON.stringify - no
# whole floats)
ISSUES = [
    ({"kind": "bug", "description": "It froze\n\nwhen I tapped it - and then the whole page stopped answering for a minute or so", "where": "dashboard", "browser": {"name": "chrome", "version": "131"}, "errors": [{"ago_s": 12, "message": "boom", "where": "app.js:1:2"}], "room_tiles": "0.1.13", "smart_home": "google_home"}, "bug"),
    ({"kind": "idea", "room_tiles": "0.1.13"}, "idea"),
    ({"kind": "question", "description": "Is there a dark theme?", "smart_home": "apple_home"}, "question"),
    ({"kind": "model", "outcome": "broken", "device": {"manufacturer": "LG", "model": "WM4000"}, "checklist": {"door": "works"}, "description": "Fine otherwise"}, "model"),
    ({"kind": "unknown_state", "kind_of_device": "dryer", "answers": [{"role": "status", "state": "x", "answer": "off"}]}, "unknown_state"),
    ({"kind": "unknown_state", "answered": [{"kind_of_device": "dryer", "answers": [{"role": "status", "state": "x", "answer": "off"}, {"role": "status", "state": "y", "answer": "running"}]}, {"kind_of_device": "vacuum", "answers": [{"role": "error", "state": "z", "answer": "nothing"}]}]}, "unknown_state"),
    ({"kind": "recording", "recording": [{"t": 1.5, "role": "status", "state": "on", "attributes": {"a": "ü"}}]}, "recording"),
    ({"kind": "test"}, "test"),
]


def _cases() -> dict:
    scrubbed = []
    for name, doc, secrets in SCRUB:
        done = scrub(doc, secrets)
        scrubbed.append({"name": name, "doc": doc, "secrets": secrets, "out": done.doc, "dropped": [list(d) for d in done.dropped], "summary": summary(done.doc)})
    return {
        "scrub": scrubbed,
        "warnings": [{"text": t, "secrets": s, "out": description_warnings(t, s)} for t, s in WARNINGS],
        "words": [{"text": t, "out": sorted(_words(t))} for t in WORDS],
        "issue": [{"doc": d, "kind": k, "out": issue(d, k)} for d, k in ISSUES],
    }


def test_report_vectors() -> None:
    cases = json.loads(json.dumps(_cases(), ensure_ascii=False))
    if os.environ.get("UPDATE_VECTORS"):
        FILE.write_text(json.dumps(cases, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    assert FILE.exists(), "run with UPDATE_VECTORS=1 once"
    assert json.loads(FILE.read_text(encoding="utf-8")) == cases, "report.py changed: regenerate tests/vectors/report.json (UPDATE_VECTORS=1)"
