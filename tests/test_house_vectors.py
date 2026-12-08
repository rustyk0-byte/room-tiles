"""The house rules a stored house follows as the home changes and as it's
edited - rooms in step with the home (sync.py sync_area_list), a room's
default tiles once (defaults.py fill_area), new devices into the tile list
(defaults.py catalog_new_items), catalog_add and the edits as the
dashboard sends them (services.py + ops.py) - as shared test cases, tests/vectors/house.json, that the apps'
twins (frontend/src/core/house.ts) are checked against too (house.test.ts).
Home Assistant uses the Python; the app's Google Home (and Apple Home, once
it comes) the TypeScript: the same changes give the same house.

Written by Python, only read by the TypeScript tests: after a change to any
of those rules, regenerate it -

    UPDATE_VECTORS=1 python -m pytest tests/test_house_vectors.py

- and the TS twins must then pass the new cases too.
"""

from __future__ import annotations

import json
import os
import random
from pathlib import Path

from custom_components.room_tiles import ops
from custom_components.room_tiles.const import LAYOUTS
from custom_components.room_tiles.arealights import prune_lights
from custom_components.room_tiles.defaults import ORDER, auto_board_items, board_order, catalog_new_items, fill_area, fill_shown
from custom_components.room_tiles.services import (
    ACCEPT_SHORT_NAMES_SCHEMA,
    AUTO_BOARD_SCHEMA,
    RESET_SHORT_NAMES_SCHEMA,
    SET_AREA_LIGHT_ENTITY_SCHEMA,
    SET_AREA_LIGHTS_SCHEMA,
    SET_AREA_SCHEMA,
    SET_SETTINGS_SCHEMA,
    SET_SHORT_NAME_SCHEMA,
    CATALOG_ADD_SCHEMA,
    CATALOG_REMOVE_SCHEMA,
    CLEAR_TILE_SCHEMA,
    MOVE_TILE_SCHEMA,
    SET_TILE_SCHEMA,
)
import voluptuous as vol
from custom_components.room_tiles.mapgen import AreaInfo
from custom_components.room_tiles.model import Area, ModelError, RoomTilesData, Tile
from custom_components.room_tiles.ops import SECTION_AREAS
from custom_components.room_tiles.sync import area_order, sync_area_list

from test_board_vectors import _dump

FILE = Path(__file__).parent / "vectors" / "house.json"

# made-up rooms (id, name, floor) - long and non-English names for the short names
ROOMS = [
    ("kitchen", "Kitchen", "ground"),
    ("living", "Living Room", "ground"),
    ("dining", "Dining Room", "ground"),
    ("hall", "Entrance Hallway Downstairs", "ground"),
    ("bed1", "Bedroom", "upstairs"),
    ("bed2", "Second Bedroom Upstairs Corner", "upstairs"),
    ("bath", "Bathroom", "upstairs"),
    ("study", "Study", "upstairs"),
    ("garage", "Garage", None),
    ("patio", "Back Patio", None),
    ("kuche", "Große Wohnküche im Erdgeschoss", "ground"),
]
RENAMES = ["Family Room", "Guest Bedroom With A View", "Office", "Atelier du Rez-de-chaussée", "Den"]
FLOORS = ["ground", "upstairs", "basement", None]
LANGS = ["en", "de", "fr"]
DEVICE_NAMES = [
    "Ceiling Light", "Kitchen Island Pendant Lights", "Floor Lamp", "Ceiling Fan With Light", "Front Door Lock",
    "Garage Door", "Thermostat", "Robot Vacuum", "Window Blinds Left Side", "Wohnzimmer Stehlampe", "TV",
]
KINDS = [k for k in ORDER]


def _item(rng: random.Random, i: int) -> list:
    kind = rng.choice(KINDS)
    domain = {"color_light": "light", "dimmable_light": "light", "onoff_light": "light"}.get(kind, kind)
    if kind in ("water", "appliance"):
        domain = "sensor"
    group = kind.endswith("_light") and rng.random() < 0.2
    return [f"{domain}.d{i}", kind, rng.choice(DEVICE_NAMES), group]


def _area(rng: random.Random, room: tuple, lang: str) -> Area:
    rid, name, floor = room
    a = Area(id=rid, name=name, floor=floor, hidden=rng.random() < 0.3)
    if rng.random() < 0.3:
        a.short_name, a.review = rng.choice(["Mine", "Kit", "Hallway"]), False
    if rng.random() < 0.4:
        a.filled = True
    return a


def sync_cases(rng: random.Random) -> list[dict]:
    cases = []
    for _ in range(60):
        lang = rng.choice(LANGS)
        fresh = rng.random() < 0.25
        start = [] if fresh else rng.sample(ROOMS, rng.randint(1, len(ROOMS)))
        data = RoomTilesData(areas=[_area(rng, r, lang) for r in start])
        data.settings.auto_add_areas = rng.random() < 0.5
        home = []
        for rid, name, floor in rng.sample(ROOMS, rng.randint(0, len(ROOMS))):
            if rng.random() < 0.2:
                name = rng.choice(RENAMES)
            if rng.random() < 0.15:
                floor = rng.choice(FLOORS)
            home.append(AreaInfo(rid, name, floor))
        home = area_order(home)
        first = None
        if fresh and rng.random() < 0.6:
            first = {"areas": [h.id for h in home if rng.random() < 0.6], "auto_add_areas": rng.random() < 0.5}
        before = data.as_dict()
        changed, added = sync_area_list(data, home, first, lang)
        after = data.as_dict()
        cases.append({
            "doc": {"areas": before["areas"], "settings": before["settings"]},
            "home": [[h.id, h.name, h.floor] for h in home],
            "first_setup": first,
            "lang": lang,
            "changed": changed,
            "added": [a.id for a in added],
            "areas": after["areas"],
            "settings": after["settings"],
        })
    return cases


def fill_cases(rng: random.Random) -> list[dict]:
    cases = []
    for n in range(80):
        lang = rng.choice(LANGS)
        items = board_order([tuple(_item(rng, i)) for i in range(rng.randint(0, 22))])
        first = ("light.room_lights", "color_light", "Room Lights", True) if rng.random() < 0.4 else None
        area = Area(id="room", name=rng.choice(ROOMS)[1])
        area.layout = rng.choice([None, None, "5x2", "6x3"])
        for layout in LAYOUTS:
            if items and rng.random() < 0.25:
                # a board the user already put something on: left alone
                area.tiles[layout][rng.randrange(LAYOUTS[layout])] = Tile(kind=items[0][1], entity=items[0][0])
        data = RoomTilesData(areas=[area])
        for it in items:
            if rng.random() < 0.2:
                ops.catalog_add(data, it[0], it[1], it[2], short_name="Own Name")
        if items and rng.random() < 0.3:
            data.catalog.hidden.append(items[-1][0])
        before = data.as_dict()
        sections = fill_area(data, area, first, list(items), lang)
        after = data.as_dict()
        cases.append({
            "doc": {"areas": before["areas"], "catalog": before["catalog"], "settings": before["settings"]},
            "first": list(first) if first else None,
            "items": [list(i) for i in items],
            "lang": lang,
            "sections": sorted(sections),
            "areas": after["areas"],
            "catalog": after["catalog"],
        })
    return cases


def catalog_new_cases(rng: random.Random) -> list[dict]:
    cases = []
    for _ in range(60):
        lang = rng.choice(LANGS)
        rooms = rng.sample(ROOMS, 4)
        data = RoomTilesData(areas=[Area(id=r[0], name=r[1], floor=r[2], hidden=rng.random() < 0.3) for r in rooms])
        cands = []
        for i in range(rng.randint(0, 10)):
            it = tuple(_item(rng, i)) if rng.random() < 0.85 else None
            eid = it[0] if it else f"sensor.x{i}"
            cands.append((eid, it, rng.choice([*[r[0] for r in rooms], None, "elsewhere"])))
            if it and rng.random() < 0.2:
                ops.catalog_add(data, eid, it[1], it[2])
            elif rng.random() < 0.15:
                data.catalog.hidden.append(eid)
        before = data.as_dict()
        sections = catalog_new_items(data, cands, lang)
        cases.append({
            "doc": {"areas": before["areas"], "catalog": before["catalog"], "settings": before["settings"]},
            "new": [[e, list(it) if it else None, a] for e, it, a in cands],
            "lang": lang,
            "sections": sorted(sections),
            "catalog": data.as_dict()["catalog"],
        })
    return cases


CATALOG_ADD = [
    # entity, kind, full name, short name, auto, lang
    ("light.a", "color_light", "Kitchen Island Pendant Lights", None, False, "en"),
    ("light.a", "color_light", "Lamp", None, True, "en"),
    ("light.a", "color_light", "Lamp", "  My   Lamp  ", False, "en"),
    ("light.a", "color_light", "Lamp", "A Very Long Short Name", False, "en"),
    ("light.a", "map", "Lamp", None, False, "en"),
    ("light.a", "blank", "Lamp", None, False, "en"),
    ("light.a", "toaster", "Lamp", None, False, "en"),
    ("light.b", "dimmable_light", "", None, False, "en"),
    ("light.hidden", "onoff_light", "Wohnzimmer Stehlampe Links", None, False, "de"),
    ("light.known", "onoff_light", "Something Else", None, False, "en"),
]


def catalog_add_cases() -> list[dict]:
    cases = []
    for entity, kind, full, short, auto, lang in CATALOG_ADD:
        data = RoomTilesData()
        ops.catalog_add(data, "light.known", "color_light", "Known Light")
        data.catalog.hidden = ["light.hidden"]
        before = data.as_dict()["catalog"]
        try:
            sections, _ = ops.catalog_add(data, entity, kind, full, short, auto, lang)
            out = {"sections": list(sections), "catalog": data.as_dict()["catalog"]}
        except ModelError:
            out = {"error": True}
        cases.append({"catalog_in": before, "args": [entity, kind, full, short, auto, lang], **out})
    return cases


# ---- the edits, as the dashboard sends them: the service's schema, then
# its op on a copy (services.py _edit: a refused edit changes nothing)

TILE_KIND_CHOICES = [None, None, None, None, "blank", "map", "color_light", "switch", "lock", "toaster"]
NAMES = [None, "", "  Big   Lamp ", "A Name Too Long For A Tile", "Lamp"]


def _house(rng: random.Random, lang: str) -> tuple[RoomTilesData, dict]:
    """A house with a few filled rooms - and what the home has in each."""
    rooms = rng.sample(ROOMS, rng.randint(1, 2))
    data = RoomTilesData(areas=[Area(id=r[0], name=r[1], floor=r[2], hidden=rng.random() < 0.2) for r in rooms])
    home: dict[str, list] = {}
    n = 0
    for a in data.areas:
        items = board_order([tuple(_item(rng, n + i)) for i in range(rng.randint(0, 12))])
        n += 20
        first = (f"light.{a.id}_lights", "color_light", f"{a.name} Lights", True) if rng.random() < 0.4 else None
        home[a.id] = [list(first) if first else None, [list(i) for i in items]]
        if not a.hidden and rng.random() < 0.8:
            fill_area(data, a, first, list(items), lang)
            if items and rng.random() < 0.4:
                # a board the user changed (it's theirs: no automatic tiles)
                ops.move_tile(data, a.id, rng.choice(list(LAYOUTS)), 0, 1)
    if rng.random() < 0.5:
        # one Room Tiles added by itself (a new device)
        it = _item(rng, 99)
        ops.catalog_add(data, it[0], it[1], it[2], auto=True, lang=lang)
    return data, home


def _entity(rng: random.Random, data: RoomTilesData) -> str | None:
    known = [e.entity for e in data.catalog.entries]
    if rng.random() < 0.6 and known:
        return rng.choice(known)
    return rng.choice(["light.unknown_lamp", "Light.Mixed_Case", "switch.new_plug", "bad id", "light._x", None])


def _slot(rng: random.Random):
    if rng.random() < 0.85:
        return rng.choice([0, 1, 2, 3, 5, 9, "2", 12, 17])
    return rng.choice([10, 18, -1, "x"])


def _edit_args(rng: random.Random, data: RoomTilesData, edit: str) -> dict:
    area = rng.choice([a.id for a in data.areas]) if rng.random() < 0.9 else "nowhere"
    layout = rng.choice(["5x2", "5x2", "6x3", "6x3", "5x2", "6x3", "5x2", "6x3", "7x7"])
    d: dict = {}
    if edit == "set_tile":
        d = {"area": area, "layout": layout, "slot": _slot(rng), "entity": _entity(rng, data), "kind": rng.choice(TILE_KIND_CHOICES), "name": rng.choice(NAMES)}
    elif edit == "clear_tile":
        d = {"area": area, "layout": layout, "slot": _slot(rng)}
    elif edit == "move_tile":
        d = {"area": area, "layout": layout, "from_slot": _slot(rng), "to_slot": _slot(rng)}
    elif edit == "auto_board":
        d = {"area": rng.choice([area, None]), "layout": rng.choice([layout, None])}
    elif edit == "catalog_add":
        d = {"entity": _entity(rng, data), "kind": rng.choice([None, None, "dimmable_light", "switch", "map"]), "short_name": rng.choice([None, None, "Mine", "  My   Plug ", "Way Too Long A Name"])}
    elif edit == "catalog_remove":
        d = {"entity": _entity(rng, data)}
    elif edit == "set_area":
        d = {"area": area, "hidden": rng.choice([None, True, False, "on", "off", 0, "maybe"]), "position": rng.choice([None, 0, 1, 2, 5, "1", -1])}
    elif edit == "set_short_name":
        target = rng.choice(["area", "entity", "both", "none"])
        d = {"short_name": rng.choice(["Den", "  Big   Den ", "", "WWWWWWWWWWWW", "A Name Too Long For A Tile", "Küche"])}
        if target in ("area", "both"):
            d["area"] = area
        if target in ("entity", "both"):
            d["entity"] = _entity(rng, data)
    elif edit in ("reset_short_names", "accept_short_names"):
        known = [e.entity for e in data.catalog.entries]
        d = {"entities": rng.choice([None, None, known[:2], known[:1] and known[0], ["bad id"], []])}
    elif edit == "set_settings":
        d = {"auto_add_areas": rng.choice([None, True, False, "yes"]), "auto_update_panels": rng.choice([None, False])}
    elif edit == "set_area_lights":
        d = {"area": area, "entity": rng.choice([None, "", "light.group", "nodot", _entity(rng, data)]), "exclude": rng.choice([None, [], ["light.b", "light.a", "light.b"], "light.x", ["", "light.a"]])}
    elif edit == "set_area_light_entity":
        d = {"area": area, "enabled": rng.choice([True, False, "off", "x"])}
    if rng.random() < 0.05:
        d["extra"] = 1  # (a key the service doesn't take)
    return {k: v for k, v in d.items() if v is not None}


# what the home tells about an entity the dashboard adds (services.py
# _catalog_add: its kind when not given, its full name)
HOME_ENTITIES = {
    "light.unknown_lamp": ["dimmable_light", "Unknown Lamp In The Hallway"],
    "light.mixed_case": [None, "Mixed Case"],
    "switch.new_plug": ["switch", "New Smart Plug By The Window"],
}


def _items_of(home: dict):
    def items_of(a: Area):
        first, items = home.get(a.id, [None, []])
        return (tuple(first) if first else None), [tuple(i) for i in items]

    return items_of


def _run_edit(data: RoomTilesData, edit: str, args: dict, home: dict, lang: str) -> dict:
    work = RoomTilesData.from_dict(data.as_dict())
    answer = None
    try:
        if edit == "set_tile":
            d = SET_TILE_SCHEMA(args)
            if d.get("kind") == "photo":
                raise AssertionError("no photo tiles in these cases")
            sections = ops.set_tile(work, d["area"], d["layout"], d["slot"], d.get("entity"), d.get("kind"), d.get("name"), d.get("photo"))
        elif edit == "clear_tile":
            d = CLEAR_TILE_SCHEMA(args)
            sections = ops.clear_tile(work, d["area"], d["layout"], d["slot"])
        elif edit == "move_tile":
            d = MOVE_TILE_SCHEMA(args)
            sections = ops.move_tile(work, d["area"], d["layout"], d["from_slot"], d["to_slot"])
        elif edit == "auto_board":
            d = AUTO_BOARD_SCHEMA(args)

            sections = tuple(sorted(auto_board_items(work, d.get("area"), d.get("layout"), _items_of(home), lang)))
        elif edit == "catalog_add":
            d = CATALOG_ADD_SCHEMA(args)
            entity = d["entity"]
            known = work.catalog.get(entity)
            inferred, full = HOME_ENTITIES.get(entity, [known.kind if known else None, entity])
            kind = d.get("kind") or inferred
            if kind is None:
                raise ModelError("no tile for it - give its kind")
            sections, entry = ops.catalog_add(work, entity, kind, full, d.get("short_name"), lang=lang)
            entry = work.catalog.get(entity)
            answer = {"entity": entity, "kind": entry.kind, "short_name": entry.short_name, "review": entry.review}
        elif edit == "catalog_remove":
            d = CATALOG_REMOVE_SCHEMA(args)
            sections = ops.catalog_remove(work, d["entity"])
        elif edit == "set_area":
            d = SET_AREA_SCHEMA(args)
            sections = ops.set_area(work, d["area"], d.get("hidden"), d.get("position"))
        elif edit == "set_short_name":
            d = SET_SHORT_NAME_SCHEMA(args)
            sections = ops.set_short_name(work, d["short_name"], area_id=d.get("area"), entity=d.get("entity"))
        elif edit == "reset_short_names":
            d = RESET_SHORT_NAMES_SCHEMA(args)
            sections, changed = ops.reset_short_names(work, d.get("entities"), lambda e: HOME_ENTITIES.get(e, [None, e])[1], lang=lang)
            answer = {"changed": changed}
        elif edit == "accept_short_names":
            d = ACCEPT_SHORT_NAMES_SCHEMA(args)
            sections, left = ops.accept_short_names(work, d.get("entities"))
            answer = {"left": left}
        elif edit == "set_settings":
            d = SET_SETTINGS_SCHEMA(args)
            sections = ops.set_settings(work, d.get("auto_add_areas"), d.get("auto_update_panels"))
        elif edit == "set_area_lights":
            d = SET_AREA_LIGHTS_SCHEMA(args)
            sections = ops.set_area_lights(work, d["area"], d.get("entity") or None, d.get("exclude"))
        elif edit == "set_area_light_entity":
            d = SET_AREA_LIGHT_ENTITY_SCHEMA(args)
            sections = ops.set_area_light_entity(work, d["area"], d["enabled"])
        work.validate()
        if SECTION_AREAS in sections:
            # (__init__.py areas_changed: an area shown for the first time gets its defaults then)
            sections = tuple(sorted({*sections, *fill_shown(work, _items_of(home), lang=lang)}))
    except (vol.Invalid, ModelError):
        return {"error": True}
    out = work.as_dict() if sections else data.as_dict()
    return {
        "sections": sorted(sections),
        "areas": out["areas"],
        "catalog": out["catalog"],
        "settings": out["settings"],
        **({"answer": answer} if answer is not None else {}),
    }


EDITS = [
    "set_tile", "set_tile", "clear_tile", "move_tile", "move_tile", "auto_board", "catalog_add", "catalog_remove",
    "set_area", "set_area", "set_short_name", "set_short_name", "reset_short_names", "accept_short_names",
    "set_settings", "set_area_lights", "set_area_light_entity",
]


def edit_cases(rng: random.Random) -> list[dict]:
    cases = []
    for _ in range(420):
        lang = rng.choice(LANGS)
        data, home = _house(rng, lang)
        edit = rng.choice(EDITS)
        args = _edit_args(rng, data, edit)
        before = data.as_dict()
        cases.append({
            "edit": edit,
            "data": args,
            # (the home's devices: only where the edit can use them - auto_board,
            # or an area not filled yet: shown, it gets its tiles)
            **({"home": home} if edit == "auto_board" or any(not a.filled for a in data.areas) else {}),
            "lang": lang,
            "doc": {"areas": before["areas"], "catalog": before["catalog"], "settings": before["settings"]},
            **_run_edit(data, edit, args, home, lang),
        })
    return cases


# ---- as the home changes (__init__.py refresh): too-wide short names
# flagged, Area lights choices of lights gone dropped, a renamed device's
# short name following it

WIDE = ["WWWWWWWWWWWW", "Mmmmmmmmmmmmm", "Lamp", "Den", "MMMMMMMMMMMMMMM"]


def home_rule_cases(rng: random.Random) -> list[dict]:
    cases = []
    for _ in range(60):
        lang = rng.choice(LANGS)
        data, _home = _house(rng, lang)
        for a in data.areas:
            if rng.random() < 0.4:
                a.short_name, a.review = rng.choice(WIDE), False
            a.lights = rng.choice([None, "light.group", "light.gone"])
            a.lights_exclude = sorted(rng.sample(["light.a", "light.b", "light.c"], rng.randint(0, 2)))
        for e in data.catalog.entries:
            if rng.random() < 0.3:
                e.short_name, e.review = rng.choice(WIDE), False
        index = {a.id: sorted(rng.sample(["light.a", "light.b", "light.c", "light.d"], rng.randint(0, 3))) for a in data.areas}
        exists = ["light.group", "light.a", "light.b"]
        renamed = [[e.entity, rng.choice([*DEVICE_NAMES, ""])] for e in data.catalog.entries if rng.random() < 0.3]
        before = data.as_dict()
        flagged = ops.flag_short_names(data)
        dropped = prune_lights(data, index, lambda e: e in exists)
        followed = sorted({s for eid, name in renamed for s in ops.follow_entity_name(data, eid, name, lang)})
        after = data.as_dict()
        cases.append({
            "doc": {"areas": before["areas"], "catalog": before["catalog"]},
            "lang": lang,
            "index": index,
            "exists": exists,
            "renamed": renamed,
            "flagged": flagged,
            "dropped": dropped,
            "followed": followed,
            "areas": after["areas"],
            "catalog": after["catalog"],
        })
    return cases


def build() -> dict:
    rng = random.Random(20261208)
    return {
        "_about": "Generated by tests/test_house_vectors.py from sync.py, defaults.py, ops.py - do not edit; regenerate (UPDATE_VECTORS=1).",
        "sync": sync_cases(rng),
        "fill": fill_cases(rng),
        "catalog_new": catalog_new_cases(rng),
        "catalog_add": catalog_add_cases(),
        "edits": edit_cases(rng),
        "edit_entities": HOME_ENTITIES,
        "home_rules": home_rule_cases(rng),
    }


def test_shared_house_cases_are_up_to_date():
    want = build()
    if os.environ.get("UPDATE_VECTORS"):
        FILE.parent.mkdir(exist_ok=True)
        FILE.write_text(_dump(want), encoding="utf-8")
    assert FILE.exists(), "no shared house cases yet: UPDATE_VECTORS=1"
    have = json.loads(FILE.read_text(encoding="utf-8"))
    assert have == json.loads(json.dumps(want)), "house rules changed: regenerate the shared cases (UPDATE_VECTORS=1) and check the TS twins"
