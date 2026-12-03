"""A developer build's demo home on a panel (DEV_BUILD only - for panel
screenshots: the landing page's pictures, never a real home's).

<config>/room_tiles_demo/ holds:
- panel.json   the demo home (tools/demo/make_demo.py writes it): what a
               panel is sent for it - areas, tiles, maps... - and its
               entities' states, as HA's ESPHome integration would send them
- panels.txt   the panels that show it: their names (or ESPHome node
               names), one a line
- photos/      its room photos' pictures (make_demo.py writes them too)

A listed panel keeps its own settings (theme, language, screen) and gets
the demo home instead of this one, its states with it (the firmware asks
HA for nothing then - a demo entity may share an id with a real one). A
tap it sends is never carried out; a setting it picks (area, layout,
theme, language) holds only while it shows the demo - kept in memory,
never saved (pick). Unlisting it restarts the panel back to the real home.
"""

from __future__ import annotations

import json
from dataclasses import replace
from pathlib import Path
from typing import Any

DEMO_DIR = "room_tiles_demo"
# a payload's parts that are the home (the rest is the panel's own)
HOME_KEYS = ("areas", "entities", "catalog", "floors", "maps", "markers", "popups", "robots", "photos")


def esphome_value(value: Any) -> str:
    """A value as HA's ESPHome integration sends it to a panel (str(); a
    yes / no as on / off)."""
    if isinstance(value, bool):
        return "on" if value else "off"
    return str(value)


def states_of(states: Any) -> dict[str, dict[str, str]]:
    """HA states as the panel would get them: entity -> {"": state, attr: value}
    (an attribute that's None isn't sent)."""
    return {
        s.entity_id: {"": s.state, **{k: esphome_value(v) for k, v in s.attributes.items() if v is not None}}
        for s in states
    }


def home_of(
    payload: dict[str, Any], states: dict[str, dict[str, str]], area: str, pictures: dict[str, Any] | None = None
) -> dict[str, Any]:
    """What make_demo.py writes: the demo home's part of a panel payload,
    the area it opens in, its states and its photos' pictures (photo id ->
    {"file", "frame"}: in photos/)."""
    return {"area": area, "home": {k: payload.get(k) for k in HOME_KEYS}, "states": states, "pictures": pictures or {}}


def picture(home: dict[str, Any], photo_id: str) -> tuple[str, tuple[int, int, int, int]] | None:
    """A demo photo's picture: its file in photos/ and its frame (None: no such photo)."""
    p = (home.get("pictures") or {}).get(photo_id)
    if not isinstance(p, dict) or not isinstance(p.get("file"), str) or len(p.get("frame") or ()) != 4:
        return None
    return p["file"], tuple(int(v) for v in p["frame"])


def read(folder: Path) -> tuple[set[str], dict[str, Any] | None]:
    """The panels listed and the demo home (None: not there, or unreadable)."""
    try:
        names = {ln.strip() for ln in (folder / "panels.txt").read_text(encoding="utf-8").splitlines() if ln.strip()}
    except OSError:
        names = set()
    try:
        home = json.loads((folder / "panel.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        home = None
    return names, home if isinstance(home, dict) and isinstance(home.get("home"), dict) else None


def fingerprint(folder: Path) -> tuple[tuple[str, int, int], ...]:
    out = []
    for name in ("panels.txt", "panel.json"):
        try:
            st = (folder / name).stat()
        except OSError:
            continue
        out.append((name, st.st_mtime_ns, st.st_size))
    return tuple(out)


def shows_demo(names: set[str], home: dict[str, Any] | None, dev: Any) -> bool:
    return home is not None and (dev.name in names or dev.node in names)


def pick(shown: Any, home: dict[str, Any], body: Any, themes: tuple[str, ...], layouts: tuple[str, ...]) -> Any:
    """A demo panel's own pick (its {"settings": ...}): `shown` (a copy of
    its settings, the demo's picks in it) with the pick in - checked like
    panels.apply_settings, the area against the demo home's. None: refused
    (nothing changes)."""
    want = body.get("settings") if isinstance(body, dict) else None
    if not isinstance(want, dict):
        return None
    areas = {a.get("id") for a in home["home"].get("areas") or []}
    for key, value in want.items():
        if key not in ("area", "layout", "theme", "language"):
            return None
        if value is None:
            continue
        if (key == "area" and value not in areas) or (key == "layout" and value not in layouts) or (
            key == "theme" and value not in themes
        ):
            return None
    return replace(shown, **{k: None if v is None else str(v) for k, v in want.items()})


def apply(real: dict[str, Any], home: dict[str, Any], picked: Any = None) -> dict[str, Any]:
    """The panel's payload with the demo home in it: its own settings stay
    (theme, language...); the area, the home and its states are the demo's
    - or the area / layout it picked while showing it (pick)."""
    out = {**real, **home["home"]}
    panel = dict(real.get("panel") or {})
    areas = home["home"].get("areas") or []
    ids = [a.get("id") for a in areas]
    # (its own pick if it's one of the demo's - a pick copies its real
    # settings, its real area too - else where the demo opens)
    want = getattr(picked, "area", None)
    want = want if want in ids else home.get("area")
    area = next((a for a in areas if a.get("id") == want), areas[0] if areas else None)
    panel.update({
        "area": area.get("id") if area else None,
        "area_set": True,
        "layout": getattr(picked, "layout", None) or (area or {}).get("layout") or panel.get("layout") or "5x2",
        "room_lights": [],  # (its real room's lights: nothing to do with the demo)
        "room": "",
    })
    out["panel"] = panel
    out["found"] = 0
    out.pop("firmware", None)  # (no updates offered meanwhile)
    out["demo"] = {"states": home.get("states") or {}}
    return out
