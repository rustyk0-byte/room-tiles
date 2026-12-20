"""The house rules a stored house follows as the home changes and as it's
edited - rooms in step with the home (sync.py sync_area_list), a room's
default tiles once (defaults.py fill_area), new devices into the tile list
(defaults.py catalog_new_items), catalog_add and the edits as the
dashboard sends them (services.py + ops.py) - as shared test cases, tests/vectors/house.json, that the apps'
twins (frontend/src/core/house.ts) are checked against too (house.test.ts).
The map editor's edits (maps, markers, photo links) are in their own file,
tests/vectors/house_maps.json.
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
    ADD_MARKER_SCHEMA,
    UPDATE_MARKER_SCHEMA,
    REMOVE_MARKER_SCHEMA,
    SET_MARKERS_SCHEMA,
    SET_MAP_SCHEMA,
    ADD_MAP_SCHEMA,
    REMOVE_MAP_SCHEMA,
    ORDER_MAPS_SCHEMA,
    SET_PHOTO_SCHEMA,
    REMOVE_PHOTO_SCHEMA,
    ORDER_PHOTOS_SCHEMA,
)
from custom_components.room_tiles import wording
from custom_components.room_tiles.defaults import place_area_marker, place_room_markers
from custom_components.room_tiles.mapgen import FloorInfo, add_area_zone, generate_maps, grid_shape
from custom_components.room_tiles.model import Map, Zone
from custom_components.room_tiles.sync import sync_maps
import voluptuous as vol
from custom_components.room_tiles.mapgen import AreaInfo
from custom_components.room_tiles.model import Area, ModelError, RoomTilesData, Tile
from custom_components.room_tiles.ops import SECTION_AREAS
from custom_components.room_tiles.const import MAX_PHOTOS
from custom_components.room_tiles.model import Photo
from custom_components.room_tiles.photos import crop_box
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
        # a whole-home kind (weather): joins whatever its area - usually none
        if rng.random() < 0.4:
            w = (f"weather.home{len(cands)}", "weather", "Forecast Home", False)
            cands.append((w[0], w, rng.choice([None, None, "elsewhere", rooms[0][0]])))
            if rng.random() < 0.2:
                data.catalog.hidden.append(w[0])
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

TILE_KIND_CHOICES = [None, None, None, None, "blank", "map", "color_light", "switch", "lock", "toaster", "calendar", "calendar"]
CALENDAR_CHOICES = [[], ["calendar.family"], ["calendar.family", "calendar.work", "calendar.family"], ["light.lamp"], [f"calendar.c{i}" for i in range(7)], "calendar.family", ["calendar."]]
SHOW_NAMES_CHOICES = [True, False, "off", "maybe"]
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
        if d["kind"] == "calendar":  # (a calendar tile: no entity, its calendars)
            if rng.random() < 0.8:
                d.pop("entity")
            if rng.random() < 0.8:
                d["calendars"] = rng.choice(CALENDAR_CHOICES)
            if rng.random() < 0.6:
                d["show_names"] = rng.choice(SHOW_NAMES_CHOICES)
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
        d = {"auto_add_areas": rng.choice([None, True, False, "yes"]), "auto_update_panels": rng.choice([None, False]),
             "idle_weather": rng.choice([None, None, "", "weather.home", "Weather.Home", "sensor.temp", "bad id"]),
             "idle_calendars": rng.choice([None, None, [], "calendar.family", ["calendar.work", "calendar.family", "calendar.work"], ["light.a"]]),
             "idle_times_only": rng.choice([None, True, "off"]),
             "home_temperature": rng.choice([None, None, "", "sensor.air_temp", "weather.home", "bad id"])}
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


def _apply_edit(work: RoomTilesData, edit: str, args: dict, home: dict, lang: str) -> tuple[tuple[str, ...], dict | None]:
    """An edit as services.py carries it out (its schema, then ops.py): (sections, answer)."""
    answer = None
    if edit == "set_tile":
        d = SET_TILE_SCHEMA(args)
        sections = ops.set_tile(
            work, d["area"], d["layout"], d["slot"], d.get("entity"), d.get("kind"), d.get("name"), d.get("photo"), d.get("calendars"), d.get("show_names")
        )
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
        sections = ops.set_settings(
            work, d.get("auto_add_areas"), d.get("auto_update_panels"),
            d.get("idle_weather"), d.get("idle_calendars"), d.get("idle_times_only"),
            d.get("home_temperature"),
        )
    elif edit == "set_area_lights":
        d = SET_AREA_LIGHTS_SCHEMA(args)
        sections = ops.set_area_lights(work, d["area"], d.get("entity") or None, d.get("exclude"))
    elif edit == "set_area_light_entity":
        d = SET_AREA_LIGHT_ENTITY_SCHEMA(args)
        sections = ops.set_area_light_entity(work, d["area"], d["enabled"])
    elif edit == "set_photo":
        d = SET_PHOTO_SCHEMA(args)
        sections = ops.set_photo(work, d["photo"], {k: v for k, v in d.items() if k != "photo"})
    elif edit == "remove_photo":
        sections, _ = ops.remove_photo(work, REMOVE_PHOTO_SCHEMA(args)["photo"])
    elif edit == "order_photos":
        sections = ops.order_photos(work, list(ORDER_PHOTOS_SCHEMA(args)["order"]))
    elif edit == "add_photo":
        # (photos.py PhotoUploadView: refused before the picture is processed, then added)
        ops.check_new_photo(work, args["name"], args["area"])
        sections, pid = ops.add_photo(work, args["name"], args["file"], tuple(args["size"]), args["area"], photo_id=args["photo"], crop=tuple(args["crop"]) if args.get("crop") else None)
    else:
        raise AssertionError(edit)
    return sections, answer


def _run_edit(data: RoomTilesData, edit: str, args: dict, home: dict, lang: str) -> dict:
    work = RoomTilesData.from_dict(data.as_dict())
    try:
        sections, answer = _apply_edit(work, edit, args, home, lang)
        work.validate()
        if SECTION_AREAS in sections:
            # (__init__.py areas_changed: an area shown for the first time gets its defaults then)
            sections = tuple(sorted({*sections, *fill_shown(work, _items_of(home), lang=lang)}))
    except (vol.Invalid, ModelError, TypeError, AttributeError, KeyError):
        # (TypeError...: a photo's own checks on odd values - HA fails the call)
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


# ---- maps and markers (the map editor's edits: services.py + ops.py), on
# houses with maps, markers and photos (their markers, their links on the
# maps) - in their own file (tests/vectors/house_maps.json)

MAP_FILE = Path(__file__).parent / "vectors" / "house_maps.json"
MAP_LAYERS = [
    {"id": "house", "name": "Main", "min_zoom": 1.0, "max_zoom": None},
    {"id": "rooms", "name": "Rooms", "min_zoom": 2.0, "max_zoom": None},
    {"id": "overview", "name": "Overview", "min_zoom": 1.0, "max_zoom": 3.0},
]
MARKER_ENTITIES = ["light.lamp", "light.ceiling", "switch.fan", "lock.front", "Light.Mixed_Case", "bad id", "light._x"]
TRI = [[0, 0], [100, 0], [100, 80]]


def _map_house(rng: random.Random, full: bool = False) -> RoomTilesData:
    """A house with maps, markers, photos. `full`: every map has every layer,
    markers on each, photos linked on them (what a map edit can move)."""
    rooms = rng.sample(ROOMS, rng.randint(1, 3))
    area_ids = [r[0] for r in rooms]
    map_ids = rng.sample(["home", "upstairs", "yard"], rng.randint(2 if full else 1, 3))
    if rng.random() < 0.1:
        map_ids += [f"extra{i}" for i in range(8 - len(map_ids))]  # (as many as there can be)
    maps = []
    for mid in map_ids:
        zones = [
            {"id": f"z{i}", "name": f"Zone {i}", "points": TRI, "area": rng.choice([*area_ids, None]), "label": rng.choice([None, [50, 40]])}
            for i in range(rng.randint(0, 2))
        ]
        links = [{"to": to, "at": [10, 20], "label": rng.choice(["", "Stairs"])} for to in map_ids if to != mid and rng.random() < 0.3]
        maps.append({
            "id": mid, "name": mid.title(), "bounds": [0, 0, 400, 240], "generated": rng.random() < 0.5,
            "walls": [[0, 0, 400, 0]] if rng.random() < 0.3 else [], "zones": zones, "links": links,
            "layers": MAP_LAYERS if full else [MAP_LAYERS[0], *rng.sample(MAP_LAYERS[1:], rng.randint(0, 2))],
        })
    markers = []
    for n in range(rng.randint(6, 9) if full else rng.randint(0, 4)):
        m = rng.choice(maps)
        markers.append({
            "id": f"m{n}", "map": m["id"], "entity": rng.choice(MARKER_ENTITIES[:4]), "x": rng.randint(0, 400), "y": rng.randint(0, 240),
            "layer": rng.choice(m["layers"])["id"], "show_name": rng.random() < 0.3,
        })
    photos = []
    for i in range(2 if full else rng.choice([0, 0, 1, 2])):
        photos.append({
            "id": f"photo_{i}", "name": f"Photo {i}", "file": f"photo_{i}-0000000{i}.jpg", "size": [800, 600], "area": rng.choice(area_ids),
            "markers": [{"id": f"p{i}m{j}", "entity": rng.choice(MARKER_ENTITIES[:4]), "x": 5 * j, "y": 7} for j in range(rng.randint(0, 2))],
            "links": [{"to": rng.choice(map_ids), "at": [5, 5], "label": ""}] if rng.random() < 0.4 else [],
            "pins": [],
        })
    for p in photos:
        views = [*map_ids, *(q["id"] for q in photos if q["id"] != p["id"])]
        for v in rng.sample(views, min(3, len(views)) if full else rng.randint(0, min(2, len(views)))):
            on = next((m for m in maps if m["id"] == v), None)
            layer = rng.choice(on["layers"])["id"] if on else "house"
            p["pins"].append({"map": v, "x": 10, "y": 10, "layer": layer, "label": rng.choice(["", "Door"])})
    return RoomTilesData.from_dict({"areas": [Area(id=r[0], name=r[1], floor=r[2]).as_dict() for r in rooms], "maps": maps, "markers": markers, "photos": photos})


def _coord(rng: random.Random, bad: float = 0.25):
    if rng.random() < bad:
        return rng.choice([250.5, "35", -20, True, "1e3", " 12 ", "nan", "inf", "x", None, [1]])
    return rng.randint(0, 400)


def _set_map_values(rng: random.Random, field: str, data: RoomTilesData, mid: str) -> list:
    """What set_map gets for a field: good values and bad ones."""
    other = rng.choice([m.id for m in data.maps])
    pts = rng.choice([TRI, TRI, [[0, 0]], [[0, 0], [1, "2"], [3, 4]], "x"])
    return {
        "name": ["New Name", "New Name", "", "   ", 5, None],
        "bounds": [[0, 0, 500, 300], [0, 0, 500, 300], [10, 10, 10, 50], [0, 0, "600", 400], [1, 2, 3], "x", [0, 0, "nan", 1]],
        "ha_floor": ["ground", None, 3],
        "wall_width": [4, "8", 2.5, "x", None],
        "walls": [[], [[0, 0, 10, 0]], [[0, 0, 10, 0], [5, 5, 5, "9"]], [[0, 0, 10]], "x", None],
        "windows": [[], [[0, 0, 10, 0]], [[1, 2]], None],
        "openings": [[], [[0, 0, 10, 0]], 7],
        "shapes": [[], [{"style": "grass", "points": pts}], [{"style": "deck", "points": [[0, 0], [1, "2"], [3, 4]]}], [{"style": "water", "points": [[0, 0]]}],
                   [{"style": "paving", "points": "x"}], [{"style": "lava", "points": TRI}], [{"points": TRI}], None, ["x"]],
        "zones": [
            [],
            [{"id": "z", "name": "Z", "points": pts, "area": rng.choice([*(a.id for a in data.areas), None, "nowhere"])}],
            [{"id": "z", "name": "Z", "points": TRI}, {"id": "z", "name": "Y", "points": TRI}],
            [{"id": "z", "name": "Z", "points": TRI, "vacuum": rng.choice(["light.x", "vacuum.robo", "", None]), "outdoor": rng.choice([1, 0, "", [0]]),
              "label_vertical": rng.choice(["yes", "", 0, {}]), "label": rng.choice([[1, 2], [1, "2.5"], None, [1]])}],
            [{"id": "z", "name": "Z", "points": TRI, "vacuum": ""}], [{"id": "z", "name": "Z", "points": TRI, "label": [3, 4]}],
            [{"id": 5, "name": "Z", "points": TRI}],
        ],
        "links": [[], [{"to": other, "at": [1, 2]}], [{"to": "nowhere", "at": [1, 2]}], [{"to": mid, "at": [1, 2], "label": rng.choice([None, "Up", True, 3])}],
                  [{"to": mid, "at": [1, 2], "label": None}], [{"to": mid, "at": [1, 2], "label": False}], [{"to": other}]],
        "layers": [
            [], None, [MAP_LAYERS[0]], MAP_LAYERS, MAP_LAYERS, list(reversed(MAP_LAYERS)),
            [{"id": "rooms", "name": "Rooms", "min_zoom": 2}, {"id": "top", "name": "Top", "min_zoom": 1}],
            [{"id": "a", "name": "A", "min_zoom": -1}], [{"id": "a", "name": "A", "min_zoom": 2, "max_zoom": 2}],
            [{"id": "a", "name": "A", "min_zoom": "1.5", "max_zoom": "4"}], [{"id": "a", "name": "A"}, {"id": "a", "name": "B"}],
            [{"id": f"l{i}", "name": "L"} for i in range(7)], [{"id": f"l{i}", "name": "L", "min_zoom": 6 - i} for i in range(6)],
            [{"name": "A"}], [{"id": "a", "name": "A", "min_zoom": None}], [{"id": "a", "name": "A", "min_zoom": 0}],
            [{"id": "house", "name": "Main", "min_zoom": True}], "abc", "abcdefgh", {"id": "x"}, 3,
        ],
    }[field]


def _map_edit_args(rng: random.Random, data: RoomTilesData, edit: str) -> dict:
    maps = [m.id for m in data.maps]
    views = [*maps, *(p.id for p in data.photos)]
    markers = [m.id for m in data.all_markers()]
    view = rng.choice(views) if rng.random() < 0.9 else "nowhere"
    layers = [lay.id for lay in data.view(view).layers] if data.view(view) else ["house"]
    layer = rng.choice([*layers, *layers, None, None, "", "gone"])
    marker = rng.choice(markers) if markers and rng.random() < 0.9 else "gone"
    d: dict = {}
    if edit == "add_marker":
        d = {"map": view, "entity": rng.choice(MARKER_ENTITIES[:5] if rng.random() < 0.8 else MARKER_ENTITIES), "x": _coord(rng, 0.15), "y": _coord(rng, 0.15), "layer": layer, "show_name": rng.choice([None, True, "on", "maybe"])}
    elif edit == "update_marker":
        d = {"marker": marker, "map": rng.choice([None, None, *views, "nowhere"]), "layer": layer}
        for k in rng.sample(["x", "y", "show_name"], rng.randint(0, 3)):
            d[k] = rng.choice([True, False, "no"]) if k == "show_name" else _coord(rng)
    elif edit == "remove_marker":
        d = {"marker": marker}
    elif edit == "set_markers":
        items = []
        for _ in range(rng.randint(0, 3)):
            item = {"id": rng.choice([None, None, marker, "m0", "", "new1"]), "entity": rng.choice(MARKER_ENTITIES[:5] if rng.random() < 0.9 else MARKER_ENTITIES),
                    "x": _coord(rng, 0.05), "y": _coord(rng, 0.05), "layer": rng.choice([*layers, *layers, None, "", "gone"]), "show_name": rng.choice([None, True])}
            if rng.random() < 0.2:
                item["name"] = "dropped"  # (a key the service drops)
            items.append({k: v for k, v in item.items() if v is not None})
        d = {"map": view, "markers": items if rng.random() < 0.95 else "x"}
        if rng.random() < 0.5:
            d["photos"] = [
                {k: v for k, v in {"photo": rng.choice([*(p.id for p in data.photos), *(p.id for p in data.photos), "photo_0", view, "nophoto"]), "x": _coord(rng, 0.05), "y": 3,
                                   "layer": rng.choice([*layers, *layers, None, "gone"]), "label": rng.choice([None, "  A   Door ", ""])}.items() if v is not None}
                for _ in range(rng.choice([0, 1, 1, 2]))
            ]
    elif edit == "set_map":
        mid = rng.choice(maps) if rng.random() < 0.9 else "nowhere"
        d = {"map": mid}
        for f in rng.sample(list(ops.MAP_FIELDS), rng.choice([1, 1, 1, 2, 3])):
            d[f] = rng.choice(_set_map_values(rng, f, data, mid))
        return d  # (None is a value here: the drawing's own checks)
    elif edit == "add_map":
        d = {"name": rng.choice(["Ground Floor", "Upstairs", "Home", "Keller / Lager", "Étage", "  Back   Yard ", "", "!!!", "Yard", None]),
             "ha_floor": rng.choice([None, "", "ground", 5])}
    elif edit == "remove_map":
        d = {"map": rng.choice(maps) if rng.random() < 0.9 else "nowhere"}
    elif edit == "order_maps":
        d = {"order": rng.choice([list(reversed(maps)), list(reversed(maps)), maps, maps[:-1], [*maps, maps[0]], [*maps, "x"], maps[0]])}
    if rng.random() < 0.04:
        d["extra"] = 1  # (a key the service doesn't take)
    return {k: v for k, v in d.items() if v is not None}


class _Ids:
    """uuid4 for the cases: 1, 2, 3... first (ops.py's new marker ids; a map
    backup's id is the first 12 characters)"""

    def __init__(self):
        self.n = 0

    def uuid4(self):
        self.n += 1
        return type("U", (), {"hex": f"{self.n:012x}" + "0" * 20})()


def _run_map_edit(data: RoomTilesData, edit: str, args: dict) -> dict:
    work = RoomTilesData.from_dict(data.as_dict())
    answer = None
    real = ops.uuid
    ops.uuid = _Ids()
    try:
        if edit == "add_marker":
            d = ADD_MARKER_SCHEMA(args)
            sections, mid = ops.add_marker(work, d["map"], d["entity"], d["x"], d["y"], d.get("layer"), d["show_name"])
            answer = {"marker": mid}
        elif edit == "update_marker":
            d = UPDATE_MARKER_SCHEMA(args)
            sections = ops.update_marker(work, d["marker"], **{k: v for k, v in d.items() if k != "marker"})
        elif edit == "remove_marker":
            sections = ops.remove_marker(work, REMOVE_MARKER_SCHEMA(args)["marker"])
        elif edit == "set_markers":
            d = SET_MARKERS_SCHEMA(args)
            photos = d.get("photos")
            sections = ops.set_markers(work, d["map"], [dict(m) for m in d["markers"]], None if photos is None else [dict(p) for p in photos])
        elif edit == "set_map":
            d = SET_MAP_SCHEMA(args)
            sections = ops.set_map(work, d["map"], {k: v for k, v in d.items() if k != "map"})
        elif edit == "add_map":
            d = ADD_MAP_SCHEMA(args)
            sections, mid = ops.add_map(work, d["name"], d.get("ha_floor"))
            answer = {"map": mid}
        elif edit == "remove_map":
            sections = ops.remove_map(work, REMOVE_MAP_SCHEMA(args)["map"])
        elif edit == "order_maps":
            sections = ops.order_maps(work, list(ORDER_MAPS_SCHEMA(args)["order"]))
        work.validate()
    except (vol.Invalid, ModelError, TypeError, AttributeError, KeyError):
        # (TypeError...: the drawing's own checks on odd values - HA fails the call)
        return {"error": True}
    finally:
        ops.uuid = real
    out = work.as_dict() if sections else data.as_dict()
    return {
        "sections": sorted(sections),
        "maps": out["maps"],
        "markers": out["markers"],
        "photos": out["photos"],
        **({"answer": answer} if answer is not None else {}),
    }


MAP_EDITS = [
    "add_marker", "add_marker", "update_marker", "update_marker", "remove_marker", "set_markers", "set_markers", "set_markers",
    "set_map", "set_map", "set_map", "set_map", "add_map", "remove_map", "order_maps",
]


def map_edit_cases(rng: random.Random) -> list[dict]:
    cases = []
    for _ in range(300):
        lang = rng.choice(LANGS)
        data = _map_house(rng)
        edit = rng.choice(MAP_EDITS)
        cases.append(_map_case(data, edit, _map_edit_args(rng, data, edit), lang))
    return cases


def _map_case(data: RoomTilesData, edit: str, args: dict, lang: str) -> dict:
    before = data.as_dict()
    wording.set_language(lang)  # (a new map's first layer: named in the house's language)
    try:
        done = _run_map_edit(data, edit, args)
    finally:
        wording.set_language("en")
    # (smaller: the areas by id - all a map edit checks; a section left as it was: not repeated)
    doc = {"areas": [a["id"] for a in before["areas"]], **{k: before[k] for k in ("maps", "markers", "photos")}}
    return {"edit": edit, "data": args, "lang": lang, "doc": doc, **{k: v for k, v in done.items() if k not in doc or v != doc[k]}}


def map_sweep_cases(rng: random.Random) -> list[dict]:
    """Each value alone, on a house where an edit can move things: every
    set_map value, every new map's name, orders, a marker's numbers, photo links."""
    cases = []
    for f in ops.MAP_FIELDS:
        probe = _map_house(rng, full=True)
        for i in range(len(_set_map_values(random.Random(0), f, probe, "home"))):
            data = _map_house(rng, full=True)
            m = rng.choice(data.maps)
            m.generated = True
            value = _set_map_values(rng, f, data, m.id)[i]
            cases.append(_map_case(data, "set_map", {"map": m.id, f: value}, rng.choice(LANGS)))
    for name in ["Ground Floor", "Home", "Keller / Lager", "Étage", "  Back   Yard ", "(Garage)", "!!!", "", "Yard 2", "_x_"]:
        data = _map_house(rng)
        cases.append(_map_case(data, "add_map", {"name": name, "ha_floor": rng.choice(["", "ground", None])}, rng.choice(LANGS)))
    for pick in range(7):
        data = _map_house(rng, full=True)
        ids = [m.id for m in data.maps]
        order = [list(reversed(ids)), ids[1:] + ids[:1], ids[:-1], [*ids, ids[0]], ids[:-1] + [ids[0]], [ids[0]] * len(ids), [*ids[:-1], "x"]][pick]
        cases.append(_map_case(data, "order_maps", {"order": order}, "en"))
    for value in [250.5, "35", -20, True, False, "1e3", " 12 ", "1_000", "nan", "inf", "-inf", "x", [1], ".5", "5."]:
        data = _map_house(rng, full=True)
        m = rng.choice(data.maps)
        cases.append(_map_case(data, "add_marker", {"map": m.id, "entity": "light.lamp", "x": value, "y": 3}, "en"))
    for links in [
        [{"photo": "photo_0", "x": 1, "y": 2}], [{"photo": "photo_1", "x": 1, "y": 2, "label": "  A   Door "}],
        [{"photo": "photo_0", "x": 1, "y": 2}, {"photo": "photo_0", "x": 3, "y": 4}], [{"photo": "photo_1", "x": 1, "y": 2, "layer": "gone"}],
        [{"photo": "photo_1", "x": 1, "y": 2, "layer": "rooms"}], [{"photo": "photo_0", "x": 1, "y": 2, "layer": ""}], [],
    ]:
        for view in ("home", "photo_0"):
            data = _map_house(rng, full=True)
            view = view if data.view(view) else data.maps[0].id
            items = [{"entity": "light.lamp", "x": 1, "y": 1}, {"id": "m0", "entity": "light.lamp", "x": 2, "y": 2, "layer": "house"}]
            cases.append(_map_case(data, "set_markers", {"map": view, "markers": items, "photos": links}, "en"))
    for view, layer in [("photo_0", "gone"), ("photo_0", ""), ("photo_1", "house"), ("home", "gone"), ("home", "")]:
        data = _map_house(rng, full=True)
        cases.append(_map_case(data, "add_marker", {"map": view, "entity": "switch.fan", "x": 1, "y": 2, "layer": layer}, "en"))
    for items in [
        [{"id": "a", "entity": "light.lamp", "x": 1, "y": 1}, {"id": "a", "entity": "light.lamp", "x": 2, "y": 2}],
        [{"id": "m1", "entity": "light.lamp", "x": 1, "y": 1}, {"id": "p0m0", "entity": "light.lamp", "x": 2, "y": 2}, {"entity": "light.lamp", "x": 2, "y": 2}],
    ]:
        for view in ("home", "upstairs", "photo_1"):
            data = _map_house(rng, full=True)
            view = view if data.view(view) else data.maps[0].id
            cases.append(_map_case(data, "set_markers", {"map": view, "markers": items}, "en"))
    for layer in ["rooms", "gone", None]:
        for _ in range(3):
            data = _map_house(rng, full=True)
            mk = rng.choice(data.all_markers())
            to = rng.choice([m.id for m in data.maps])
            if mk.map == to:
                # (a map with only its first layer: a marker moved there lands on it)
                data.maps = [m if m.id != to else type(m).from_dict({**m.as_dict(), "layers": [MAP_LAYERS[0]]}) for m in data.maps]
                data.markers = [x for x in data.markers if x.map != to or x.layer == "house"]
                for p in data.photos:
                    p.pins = [x for x in p.pins if x.map != to or x.layer == "house"]
                mk = next((x for x in data.all_markers() if x.map != to), mk)
            cases.append(_map_case(data, "update_marker", {k: v for k, v in {"marker": mk.id, "map": to, "layer": layer}.items() if v is not None}, "en"))
    return cases


# ---- generated maps (mapgen.py): starter maps, a new area's square, the
# maps after the areas changed (sync.py sync_maps), a room's lights marker

GEN_NAMES = [
    "Kitchen", "Living Room", "Den", "Bedroom", "Bath", "Office", "Wohnzimmer", "Hall", "Laundry", "Guest Room", "Spa Room",
    "Pool", "Back Patio", "Front Yard", "Driveway", "Garten", "Pool Deck", "Hot Tub", "Deck", "Courtyard", "Yardley Study", "Balcón",
]
GEN_FLOORS = [("ground", "Ground Floor", 0), ("upstairs", "Upstairs", 1), ("basement", "basement", -1), ("attic", "Attic", None), ("annex", "Annex", None), ("b", "Basement", -1)]


def _gen_areas(rng: random.Random, n: int, floors: list) -> list[AreaInfo]:
    names = rng.sample(GEN_NAMES, n)
    return [AreaInfo(f"a{i}_{rng.randint(0, 9)}", nm, rng.choice([*(f.id for f in floors), None, "nofloor"])) for i, nm in enumerate(names)]


def _gen_floors(rng: random.Random) -> list[FloorInfo]:
    return [FloorInfo(*f) for f in rng.sample(GEN_FLOORS, rng.randint(0, len(GEN_FLOORS)))]


def _info(a: AreaInfo) -> list:
    return [a.id, a.name, a.floor]


def generate_cases(rng: random.Random) -> list[dict]:
    cases = []
    for k in range(70):
        lang = rng.choice(LANGS)
        floors = _gen_floors(rng)
        areas = _gen_areas(rng, rng.choice([0, 1, 2, 3, 5, 7, 9, 12, 16]) if k else 0, floors)
        if k == 1:  # more floors with areas than there can be maps
            floors = [FloorInfo(f"f{i}", f"Floor {i}", i % 3 if i % 4 else None) for i in range(10)]
            areas = [AreaInfo(f"r{i}", f"Room {i}", f"f{i % 10}") for i in range(12)]
        wording.set_language(lang)
        try:
            maps = [m.as_dict() for m in generate_maps(areas, floors)]
        finally:
            wording.set_language("en")
        cases.append({"areas": [_info(a) for a in areas], "floors": [[f.id, f.name, f.level] for f in floors], "lang": lang, "maps": maps})
    return cases


LEGACY_WIDTHS = [434.0, 316.0, 540.0, 400.0, 600.0, 700.0]  # (the column count rounded up, down, a half to even)


def _legacy_map(rng: random.Random, areas: list[AreaInfo], width: float | None = None) -> Map:
    """A map generated before walls: squares with a 12 unit gap."""
    m = Map(id="home", name="Home", bounds=(0.0, 0.0, width or rng.choice(LEGACY_WIDTHS), 240.0), generated=True)
    for a in areas:
        add_area_zone(m, a)  # (no walls, no outdoor areas: the old way)
    return m


def add_zone_cases(rng: random.Random) -> list[dict]:
    cases = []
    for k in range(60):
        start = _gen_areas(rng, 3 if k < len(LEGACY_WIDTHS) else rng.choice([0, 1, 2, 3, 4, 6, 8]), [])
        kind = "legacy" if k < len(LEGACY_WIDTHS) else rng.choice(["new", "new", "new", "legacy", "outdoor", "drawn"])
        if kind == "legacy":
            m = _legacy_map(rng, start, LEGACY_WIDTHS[k] if k < len(LEGACY_WIDTHS) else None)
        elif kind == "outdoor":
            from custom_components.room_tiles.mapgen import outdoor_kind, square_map

            m = square_map("yard", "Yard", [a for a in start if outdoor_kind(a.name)] or [AreaInfo("p", "Pool", None)], None)
        else:
            m = generate_maps(start, [])[0]
            if kind == "drawn":
                m.generated = False
        if rng.random() < 0.15 and m.zones:
            m.zones[0].points = [(-250.0, 10.0), (-150.0, 10.0), (-150.0, 110.0)]  # (a square moved by hand)
        if rng.random() < 0.15 and m.zones:
            m.zones[-1].points = [(74.0, 24.0), (174.0, 24.0), (174.0, 124.0), (74.0, 124.0)]  # (half a square over: rounds to even)
        if rng.random() < 0.2:
            m.zones.append(Zone("v", "Bar", [(924.0, 24.0), (1024.0, 24.0), (1024.0, 124.0)], area=None, vacuum="vacuum.robo"))
        add = _gen_areas(rng, rng.randint(1, 4), [])
        if rng.random() < 0.2:
            m.zones.append(Zone(add[0].id, "Drawn", [(0.0, 0.0), (5.0, 0.0), (5.0, 5.0)]))  # (a zone with the new area's id)
        before = m.as_dict()
        known = [z.area for z in m.zones if z.area]
        if known and rng.random() < 0.3:
            add.insert(0, AreaInfo(known[0], "Again", None))  # (already has a square)
        for a in add:
            add_area_zone(m, a)
        cases.append({"map": before, "add": [_info(a) for a in add], "after": m.as_dict()})
    return cases


def sync_maps_cases(rng: random.Random) -> list[dict]:
    cases = []
    for k in range(40):
        lang = rng.choice(LANGS)
        floors = _gen_floors(rng)
        areas = _gen_areas(rng, rng.randint(0, 6), floors)
        data = RoomTilesData(areas=[Area(id=a.id, name=a.name, floor=a.floor, hidden=rng.random() < 0.25) for a in areas])
        if rng.random() < 0.6:
            data.maps = generate_maps([a for a in areas[:3]], floors) + ([Map(id="drawn", name="Drawn", bounds=(0.0, 0.0, 9.0, 9.0), ha_floor=rng.choice([None, *(f.id for f in floors)]))] if rng.random() < 0.4 else [])
        added = [a for a in data.areas if rng.random() < 0.5]
        before = data.as_dict()
        wording.set_language(lang)
        try:
            made = sync_maps(data, added, floors)
        finally:
            wording.set_language("en")
        cases.append({
            "areas": before["areas"], "maps": before["maps"], "added": [a.id for a in added], "floors": [[f.id, f.name, f.level] for f in floors],
            "lang": lang, "made": made, "after": data.as_dict()["maps"],
        })
    return cases


def place_marker_cases(rng: random.Random) -> list[dict]:
    cases = []
    for k in range(40):
        areas = _gen_areas(rng, rng.randint(1, 5), [])
        maps = generate_maps(areas, [])
        if rng.random() < 0.3:
            maps.append(Map(id="drawn", name="Drawn", bounds=(0.0, 0.0, 9.0, 9.0), zones=[Zone("z", "Z", [(0.0, 0.0), (5.0, 0.0), (5.0, 5.0)], area=areas[0].id)]))
            maps.reverse()
        if rng.random() < 0.3:
            m = maps[-1]
            m.zones.insert(0, Zone("v", "Bar", [(0.0, 0.0), (5.0, 0.0), (5.0, 5.0)], area=areas[0].id, vacuum="vacuum.robo"))
        if rng.random() < 0.2:
            m = next(m for m in maps if m.generated)
            m.zones[0].points = [(10.0, 10.0), (50.5, 10.0), (50.5, 33.3), (10.0, 33.3)]
        data = RoomTilesData(areas=[Area(id=a.id, name=a.name) for a in areas], maps=maps)
        eid = rng.choice(["light.a", "light.b"])
        if rng.random() < 0.4:
            on = rng.choice([m.id for m in maps])
            ops.add_marker(data, on, rng.choice(["light.a", "light.b"]), 1, 1, marker_id="old")
        area = rng.choice(data.areas + [Area(id="nowhere", name="Nowhere")])
        only = rng.choice([None, None, {"home"}, {"drawn"}, set()])
        before = data.as_dict()
        real = ops.uuid
        ops.uuid = _Ids()
        try:
            sections = place_area_marker(data, area, eid, None, only)
        finally:
            ops.uuid = real
        cases.append({
            "maps": before["maps"], "markers": before["markers"], "area": area.id, "entity": eid, "only": None if only is None else sorted(only),
            "sections": sorted(sections), "after": data.as_dict()["markers"],
        })
    return cases


def room_markers_cases(rng: random.Random) -> list[dict]:
    """place_room_markers: a room's 5x2 board tiles in a ring on the Rooms layer."""
    entities = [f"light.l{i}" for i in range(14)] + ["fan.f", "cover.c", "lock.k"]
    cases = []
    for k in range(40):
        areas = _gen_areas(rng, rng.randint(1, 9), [])
        maps = generate_maps(areas, [])
        if rng.random() < 0.2:
            maps.append(Map(id="drawn", name="Drawn", bounds=(0.0, 0.0, 9.0, 9.0), zones=[Zone("z", "Z", [(0.0, 0.0), (5.0, 0.0), (5.0, 5.0)], area=areas[0].id)]))
            maps.reverse()
        if rng.random() < 0.2:
            m = next(m for m in maps if m.generated)
            m.layers = m.layers[:1]  # (a starter map from before the Rooms layer)
        if rng.random() < 0.2:
            m = next(m for m in maps if m.generated)
            if m.zones:
                m.zones[0].points = [(10.0, 10.0), (50.5, 10.0), (50.5, 33.3), (10.0, 33.3)]
        data = RoomTilesData(areas=[Area(id=a.id, name=a.name) for a in areas], maps=maps)
        area = rng.choice(data.areas + [Area(id="nowhere", name="Nowhere")])
        board = [
            Tile() if rng.random() < 0.3 else Tile(kind="switch", entity=rng.choice(entities))
            for _ in range(LAYOUTS["5x2"])
        ]
        area.tiles = {"5x2": board, "6x3": [Tile(kind="switch", entity="light.only_6x3")] + [Tile() for _ in range(17)]}
        if rng.random() < 0.3:
            on = next((m for m in maps if m.generated), maps[0])
            have = next((t.entity for t in board if t is not None and t.entity), "light.l0")
            layer = "rooms" if any(lay.id == "rooms" for lay in on.layers) else "house"
            ops.add_marker(data, on.id, have, 1, 1, layer=layer, marker_id="old")
        only = rng.choice([None, None, {"home"}, {"drawn"}, set()])
        before = data.as_dict()
        real = ops.uuid
        ops.uuid = _Ids()
        try:
            sections = place_room_markers(data, area, only)
        finally:
            ops.uuid = real
        cases.append({
            "maps": before["maps"], "markers": before["markers"], "area": area.as_dict(), "only": None if only is None else sorted(only),
            "sections": sorted(sections), "after": data.as_dict()["markers"],
        })
    return cases


# ---- map backups and "Start over" (services.py backup_map, map_backups,
# restore_map_backup, delete_map_backup, remove_map, regenerate_maps - run
# as they are, on a stand-in store): steps on a house, each step's outcome

BACKUP_AT = "2026-12-08T10:00:00+00:00"


class _FakeStore:
    """What services.py reaches through _store(hass): the data, its map backups."""

    def __init__(self, data: RoomTilesData, backups: list[dict]):
        from custom_components.room_tiles import map_backups

        self.data = data
        real = map_backups.Store
        map_backups.Store = lambda *a, **k: type("S", (), {"async_delay_save": lambda self, *a: None})()
        try:
            self.map_backups = map_backups.MapBackups(None)
        finally:
            map_backups.Store = real
        self.map_backups.items = backups

    def async_changed(self, sections, why=None):
        pass


def _call(store: _FakeStore, data: dict):
    hass = type("H", (), {})()
    hass.config_entries = type("C", (), {"async_loaded_entries": lambda self, d: [type("E", (), {"runtime_data": store})()]})()
    return type("Call", (), {"hass": hass, "data": data})()


BACKUP_STEPS = ["backup_map", "backup_map", "map_backups", "restore_map_backup", "restore_map_backup", "delete_map_backup", "remove_map",
                "regenerate_maps", "set_markers", "set_map"]


def _backup_step(rng: random.Random, store: _FakeStore) -> tuple[str, dict]:
    maps = [m.id for m in store.data.maps]
    ids = [b["id"] for b in store.map_backups.items]
    step = rng.choice(BACKUP_STEPS)
    mid = rng.choice(maps) if rng.random() < 0.9 else "nowhere"
    if step in ("backup_map", "map_backups", "remove_map"):
        return step, {"map": mid}
    if step == "restore_map_backup":
        d = {"backup": rng.choice(ids) if ids and rng.random() < 0.9 else "gone"}
        if rng.random() < 0.5:
            d["backup_first"] = rng.choice([True, False, "off"])
        return step, d
    if step == "delete_map_backup":
        return step, {"backup": rng.choice(ids) if ids and rng.random() < 0.9 else "gone"}
    if step == "regenerate_maps":
        return step, {k: v for k, v in {"maps": rng.choice([None, None, [mid], mid, maps[:1], []])}.items() if v is not None}
    if step == "set_markers":
        return step, {"map": mid, "markers": [{"entity": "light.lamp", "x": rng.randint(0, 99), "y": 5}]}
    return step, {"map": mid, "walls": rng.choice([[], [[0, 0, 50, 0]]]), "layers": rng.choice([MAP_LAYERS[:1], MAP_LAYERS])}


def _run_backup_step(store: _FakeStore, step: str, args: dict, home: dict) -> dict:
    import asyncio

    from custom_components.room_tiles import defaults, map_backups, services, sync
    from homeassistant.exceptions import ServiceValidationError

    schema, handler = {
        "backup_map": (services.MAP_BACKUP_SCHEMA, services._backup_map),
        "map_backups": (services.MAP_BACKUP_SCHEMA, services._map_backups),
        "restore_map_backup": (services.RESTORE_BACKUP_SCHEMA, services._restore_map_backup),
        "delete_map_backup": (services.BACKUP_ID_SCHEMA, services._delete_map_backup),
        "remove_map": (REMOVE_MAP_SCHEMA, services._remove_map),
        "regenerate_maps": (services.REGENERATE_MAPS_SCHEMA, services._regenerate_maps),
        "set_markers": (SET_MARKERS_SCHEMA, services._set_markers),
        "set_map": (SET_MAP_SCHEMA, services._set_map),
    }[step]
    # (the home: its areas and floors; a room's lights marker - defaults.py _marker_entity)
    patched = [
        (sync, "ha_areas_and_floors", lambda hass: ([AreaInfo(*a) for a in home["areas"]], [FloorInfo(*f) for f in home["floors"]])),
        (defaults, "place_marker", lambda hass, data, area, maps=None: (
            defaults.place_area_marker(data, area, home["lights"][area.id], None, maps) if home["lights"].get(area.id) else set())),
        (map_backups.dt_util, "utcnow", lambda: __import__("datetime").datetime.fromisoformat(BACKUP_AT)),
    ]
    saved = [(mod, name, getattr(mod, name)) for mod, name, _ in patched]
    for mod, name, fn in patched:
        setattr(mod, name, fn)
    try:
        answer = asyncio.run(handler(_call(store, schema(args))))
    except (vol.Invalid, ServiceValidationError):
        return {"error": True}
    finally:
        for mod, name, fn in saved:
            setattr(mod, name, fn)
    return {"answer": answer} if answer is not None else {}


def _backup_case(data: RoomTilesData, home: dict, lang: str, steps_of, backups: list[dict] | None = None) -> dict:
    """One case: `steps_of(rng-free store) -> [(step, args or fn(store) -> args)]`, run in order."""
    from custom_components.room_tiles import map_backups

    store = _FakeStore(data, [dict(b) for b in backups or []])
    before = data.as_dict()
    steps = []
    real = ops.uuid
    ops.uuid = map_backups.uuid = _Ids()
    wording.set_language(lang)
    try:
        # (each step: what it changed - a section left as it was is not repeated)
        prev = json.loads(json.dumps({**{k: before[k] for k in ("maps", "markers", "photos")}, "backups": store.map_backups.items}))
        for step, args in steps_of(store):
            args = args(store) if callable(args) else args
            out = _run_backup_step(store, step, args, home)
            now = json.loads(json.dumps({**{k: v for k, v in store.data.as_dict().items() if k in prev}, "backups": store.map_backups.items}))
            steps.append({"edit": step, "data": args, **out, **{k: v for k, v in now.items() if v != prev[k]}})
            prev = now
    finally:
        ops.uuid = map_backups.uuid = real
        wording.set_language("en")
    return {
        "doc": {"areas": [{"id": a["id"], "name": a["name"], "hidden": a["hidden"]} for a in before["areas"]], **{k: before[k] for k in ("maps", "markers", "photos")}},
        "backups": json.loads(json.dumps(backups or [])),
        "home": home, "lang": lang, "steps": json.loads(json.dumps(steps)),
    }


def _latest(store) -> dict:
    return {"backup": store.map_backups.items[-1]["id"]}


def backup_sweep_cases(rng: random.Random) -> list[dict]:
    """The paths random steps seldom take, one scenario each."""
    cases = []
    two = [{"entity": "light.lamp", "x": 1, "y": 1, "layer": "house"}, {"entity": "light.lamp", "x": 2, "y": 2, "layer": "rooms"}, {"entity": "light.lamp", "x": 2, "y": 1}]
    nolights = {"areas": [], "floors": [], "lights": {}}

    def house():
        seed = 0
        while [m.id for m in _map_house(random.Random(seed), full=True).maps] != ["home", "upstairs", "yard"]:
            seed += 1
        data = _map_house(random.Random(seed), full=True)
        home = {"areas": [[a.id, a.name, None] for a in data.areas], "floors": [], "lights": {a.id: f"light.{a.id}" for a in data.areas}}
        return data, home

    # the same markers in another order: still backed up; a restore keeps no copy
    data, home = house()
    cases.append(_backup_case(data, home, "en", lambda st: [
        ("set_markers", {"map": "home", "markers": two}), ("backup_map", {"map": "home"}),
        ("set_markers", {"map": "home", "markers": list(reversed(two))}), ("map_backups", {"map": "home"}),
        ("restore_map_backup", _latest), ("map_backups", {"map": "home"}),
    ]))
    # newest first; a restore backs up first by default (the map changed)
    data, home = house()
    cases.append(_backup_case(data, home, "de", lambda st: [
        ("backup_map", {"map": "home"}), ("set_markers", {"map": "home", "markers": two[:1]}), ("backup_map", {"map": "home"}),
        ("set_markers", {"map": "home", "markers": two[1:]}), ("map_backups", {"map": "home"}),
        ("restore_map_backup", {"backup": "000000000001"}), ("map_backups", {"map": "home"}),
        ("restore_map_backup", {"backup": "000000000001", "backup_first": False}), ("delete_map_backup", {"backup": "000000000001"}),
        ("map_backups", {"map": "home"}), ("map_backups", {"map": "nowhere"}),
    ]))
    # more than a map keeps: the oldest go
    data, home = house()
    cases.append(_backup_case(data, home, "en", lambda st: [("backup_map", {"map": "home"})] * 12 + [("map_backups", {"map": "home"})]))
    # a backup with a link to its own map, one to a map gone since
    data, home = house()
    cases.append(_backup_case(data, home, "en", lambda st: [
        ("set_map", {"map": "home", "links": [{"to": "home", "at": [1, 2]}, {"to": "upstairs", "at": [3, 4]}]}), ("backup_map", {"map": "home"}),
        ("set_map", {"map": "home", "links": []}), ("remove_map", {"map": "upstairs"}), ("restore_map_backup", _latest),
    ]))
    # backups of a map that's gone, of a marker that isn't an entity
    data, home = house()
    snap = {"id": "orphan", "map": "gone", "at": BACKUP_AT, "auto": False, "drawing": {"bounds": [0, 0, 9, 9], "layers": MAP_LAYERS[:1]}, "markers": []}
    odd = {**snap, "id": "odd", "map": "home", "markers": [{"entity": "nodot", "x": 1, "y": 2}]}
    cases.append(_backup_case(data, home, "en", lambda st: [
        ("restore_map_backup", {"backup": "orphan"}), ("restore_map_backup", {"backup": "odd"}), ("map_backups", {"map": "gone"}),
        ("delete_map_backup", {"backup": "orphan"}),
    ], [snap, odd]))
    # starting over: floors and the maps on them
    for variant in range(6):
        data, home = house()
        floors = [["ground", "Ground", 0], ["upstairs", "Upstairs", 1], ["basement", "Basement", -1], ["home", "Home Floor", None], ["loft", "loft", None], ["attic", "Attic", None]]
        ids = [m.id for m in data.maps]
        data.maps[0].ha_floor = "ground"
        if len(ids) > 1:
            data.maps[1].ha_floor = "ground" if variant % 2 else None  # (a second map on a floor: left alone)
        if len(ids) > 2:
            data.maps[2].ha_floor = None
        if variant == 2:  # "Home" and "Other" without floors: the rest on the first
            data.maps[0].ha_floor, data.maps[2].ha_floor = None, "ground"
            data.maps.append(Map(id="other", name="Other", bounds=(0.0, 0.0, 9.0, 9.0)))
        if variant == 3:  # as many maps as there can be: no new ones
            data.maps += [Map(id=f"m{i}", name=f"M{i}", bounds=(0.0, 0.0, 9.0, 9.0)) for i in range(8 - len(data.maps) - 1)]
        names = [a.id for a in data.areas]
        areas = [[aid, aid.title(), [None, "ground", "upstairs", "basement", "home", "loft", "attic"][(i + variant) % 7]] for i, aid in enumerate(names)]
        areas += [[f"x{i}", f"Extra {i}", f] for i, f in enumerate(["upstairs", "basement", "home", "loft", None, "attic"])]
        data.areas += [Area(id=a[0], name=a[1], floor=a[2], hidden=a[0] == "x5") for a in areas[len(names):]]
        home = {"areas": areas, "floors": floors, "lights": {a[0]: f"light.{a[0]}" for a in areas}}
        only = [None, None, None, None, ["nowhere"], [ids[0]]][variant]
        cases.append(_backup_case(data, home, ["en", "de", "fr"][variant % 3], lambda st, only=only: [
            ("regenerate_maps", {"maps": only} if only else {}), ("map_backups", {"map": ids[0]}),
        ]))
    return cases


def backup_cases(rng: random.Random) -> list[dict]:
    cases = []
    for _ in range(50):
        data = _map_house(rng, full=rng.random() < 0.5)
        for m in data.maps:
            m.generated = rng.random() < 0.5
        lang = rng.choice(LANGS)
        floors = _gen_floors(rng)
        home = {
            "areas": [[a.id, a.name, rng.choice([None, *(f.id for f in floors)])] for a in data.areas],
            "floors": [[f.id, f.name, f.level] for f in floors],
            "lights": {a.id: f"light.{a.id}" for a in data.areas if rng.random() < 0.7},
        }
        for a in data.areas:
            a.hidden = rng.random() < 0.2
        store = _FakeStore(data, [])
        before = data.as_dict()
        steps = []
        real = ops.uuid
        from custom_components.room_tiles import map_backups

        ids = _Ids()
        ops.uuid = map_backups.uuid = ids
        wording.set_language(lang)
        try:
            # (each step: what it changed - a section left as it was is not repeated)
            prev = {**{k: before[k] for k in ("maps", "markers", "photos")}, "backups": []}
            for i in range(rng.randint(2, 6)):
                step, args = _backup_step(rng, store) if i else ("backup_map", {"map": rng.choice(data.maps).id})
                out = _run_backup_step(store, step, args, home)
                now = json.loads(json.dumps({**{k: v for k, v in store.data.as_dict().items() if k in prev}, "backups": store.map_backups.items}))
                steps.append({"edit": step, "data": args, **out, **{k: v for k, v in now.items() if v != prev[k]}})
                prev = now
        finally:
            ops.uuid = map_backups.uuid = real
            wording.set_language("en")
        cases.append({
            "doc": {"areas": [{"id": a["id"], "name": a["name"], "hidden": a["hidden"]} for a in before["areas"]], **{k: before[k] for k in ("maps", "markers", "photos")}},
            "home": home, "lang": lang, "steps": json.loads(json.dumps(steps)),
        })
    return cases


def build_maps() -> dict:
    return {
        "_about": "Generated by tests/test_house_vectors.py from ops.py, model.py, services.py - do not edit; regenerate (UPDATE_VECTORS=1).",
        "edits": map_edit_cases(random.Random(20261209)) + map_sweep_cases(random.Random(20261210)),
        "generate": generate_cases(random.Random(20261211)),
        "add_zone": add_zone_cases(random.Random(20261212)),
        "sync_maps": sync_maps_cases(random.Random(20261213)),
        "place_marker": place_marker_cases(random.Random(20261214)),
        "room_markers": room_markers_cases(random.Random(20261217)),
        "backups": backup_cases(random.Random(20261215)) + backup_sweep_cases(random.Random(20261216)),
        "grid": [[n, *grid_shape(n)] for n in range(0, 41)] + [[n, *grid_shape(n, 1.0)] for n in range(1, 21)],
    }


def test_shared_map_cases_are_up_to_date():
    want = build_maps()
    if os.environ.get("UPDATE_VECTORS"):
        MAP_FILE.write_text(_dump(want), encoding="utf-8")
    assert MAP_FILE.exists(), "no shared map cases yet: UPDATE_VECTORS=1"
    have = json.loads(MAP_FILE.read_text(encoding="utf-8"))
    assert have == json.loads(json.dumps(want)), "map rules changed: regenerate the shared cases (UPDATE_VECTORS=1) and check the TS twins"


# ---- room photos: the photo edits (ops.py; a new photo as photos.py
# PhotoUploadView adds it, the picture already made), photo tiles on boards,
# an area's default tiles with its photos (defaults.py fill_area), the
# dashboard's boards (model.py client_dict), the frame (photos.py crop_box)
# - tests/vectors/house_photos.json

PHOTO_FILE = Path(__file__).parent / "vectors" / "house_photos.json"
PHOTO_NAMES = [
    "Window", "  Big   Window ", "", "   ", "A Photo Name Too Long", "Photo 0", "PHOTO 1", "photo 2", "Straße", "STRASSE",
    "Ünïcödé 15 chr.", "Ünïcödé 16 chrs.", 5, 2.5, True, False, 0, None,
]
PHOTO_CROPS = [
    [0, 0, 0, 0], [10, 10, 400, 216], [0, 0, 800, 600], [700, 0, 200, 100], [-1, 0, 10, 10], [0, 0, 10, 0], [0, 0, 0, 10],
    [1.5, 0, 10, 10], [True, 0, 10, 10], [0, 0, 10], "x", None, [], 0, {"a": 1}, [0, 0, 800, 601], [100, 100, 700, 500],
]
PHOTO_LINKS = [
    [], [{"to": "home", "at": [1, 2]}], [{"to": "home", "at": [1, 2], "label": "Hall"}], [{"to": "gone", "at": [1, 2]}],
    [{"to": "home"}], "x", {"to": "home", "at": [1, 2]}, [{"to": "home", "at": ["1", 2], "label": 5}], None, [{"to": "photo_0", "at": [1, 2]}],
]


def _photo_pins(pid: str) -> list:
    return [
        [], [{"map": "home", "x": 1, "y": 2}], [{"map": "home", "x": 1, "y": 2, "layer": "rooms", "label": "  A  "}],
        [{"map": "home", "x": 1, "y": 2, "layer": "gone"}], [{"map": pid, "x": 1, "y": 2}], [{"map": "nope", "x": 1, "y": 2}],
        [{"map": "home", "x": 1, "y": 2}, {"map": "home", "x": 3, "y": 4}], [{"map": "home", "x": "1", "y": 2}],
        [{"map": "home", "x": True, "y": 2.5, "label": None}], [{"map": "photo_0" if pid != "photo_0" else "photo_1", "x": 1, "y": 2, "layer": "house"}],
        [{"map": "home", "y": 2}], None, [{"map": "home", "x": 1, "y": 2, "layer": None, "label": 7}],
    ]


def _photo_house(rng: random.Random, lang: str, photos: int | None = None) -> tuple[RoomTilesData, dict]:
    """A house with filled rooms (_house), a map, photos: their markers,
    links, pins, and photo tiles on the boards."""
    data, home = _house(rng, lang)
    data.maps = [Map.from_dict({"id": "home", "name": "Home", "bounds": [0, 0, 400, 240], "layers": MAP_LAYERS[:2]})]
    n = rng.choice([0, 1, 2, 3, 3, 4]) if photos is None else photos
    for i in range(n):
        size = rng.choice([[800, 600], [2560, 1380]])
        data.photos.append(Photo.from_dict({
            "id": f"photo_{i}", "name": f"Photo {i}", "file": f"photo_{i}-0000000{i % 10}.jpg", "size": size, "area": rng.choice(data.areas).id,
            "crop": rng.choice([[0, 0, 0, 0], [100, 50, 556, 300], [0, 0, *size]]),
            "markers": [{"id": f"p{i}m{j}", "entity": rng.choice(MARKER_ENTITIES[:4]), "x": 5 * j, "y": 7} for j in range(rng.randint(0, 2))],
            "links": [{"to": "home", "at": [5, 5], "label": ""}] if rng.random() < 0.4 else [],
        }))
    for p in data.photos:
        for v in rng.sample(["home", *(q.id for q in data.photos if q.id != p.id)], rng.randint(0, min(2, len(data.photos)))):
            layer = rng.choice(["house", "rooms"]) if v == "home" else "house"
            p.pins.append(_pin(v, layer))
    for _ in range(rng.randint(0, 4) if data.photos else 0):
        a = rng.choice(data.areas)
        layout = rng.choice(list(LAYOUTS))
        ops.set_tile(data, a.id, layout, rng.randrange(LAYOUTS[layout]), kind="photo", photo=rng.choice(data.photos).id)
    return data, home


def _pin(view: str, layer: str):
    from custom_components.room_tiles.model import PhotoPin

    return PhotoPin(map=view, x=10.0, y=10.0, layer=layer, label="")


def _photo_args(rng: random.Random, data: RoomTilesData, edit: str, n: int) -> dict:
    ids = [p.id for p in data.photos]
    pid = rng.choice(ids) if ids and rng.random() < 0.9 else rng.choice(["nope", "home"])
    if edit == "set_photo":
        d: dict = {"photo": pid}
        for f in rng.sample(list(ops.PHOTO_FIELDS), rng.randint(1, 2)):
            d[f] = {
                "name": lambda: rng.choice(PHOTO_NAMES),
                "area": lambda: rng.choice([*(a.id for a in data.areas), "nowhere", 5, None]),
                "crop": lambda: rng.choice(PHOTO_CROPS),
                "links": lambda: rng.choice(PHOTO_LINKS),
                "pins": lambda: rng.choice(_photo_pins(pid)),
            }[f]()
        if rng.random() < 0.05:
            d[rng.choice(["file", "size", "markers", "extra"])] = "x"
        return d
    if edit == "remove_photo":
        return {"photo": pid}
    if edit == "order_photos":
        order = rng.sample(ids, len(ids))
        return {"order": rng.choice([order, order, order[:-1], [*order, "x"], [*order[1:], *order[:1]], order and [*order[:-1], order[0]]])}
    if edit == "add_photo":
        new = rng.choice([f"photo_new{n}", f"photo_new{n}", pid, "home"])
        size = rng.choice([[800, 600], [2560, 1380]])
        return {
            "name": rng.choice(PHOTO_NAMES[:12] + ["New Photo"] * 12), "area": rng.choice([*(a.id for a in data.areas)] * 4 + ["nowhere", ""]),
            "photo": new, "file": rng.choice([f"{new}-abcdef01.jpg"] * 5 + ["x.jpg"]), "size": size,
            "crop": rng.choice([[0, 0, 0, 0], [10, 10, 400, 216], [0, 0, *size], [0, 0, 900, 600], None]),
        }
    if edit == "set_tile_photo":
        area = rng.choice([a.id for a in data.areas]) if rng.random() < 0.9 else "nowhere"
        d = {"area": area, "layout": rng.choice(["5x2", "6x3"]), "slot": _slot(rng), "kind": "photo", "photo": pid}
        if rng.random() < 0.1:
            del d["photo"]
        return d
    return _edit_args(rng, data, edit)


def _photo_case(data: RoomTilesData, home: dict, edit: str, args: dict, lang: str) -> dict:
    before = data.as_dict()
    real = edit if edit != "set_tile_photo" else "set_tile"
    done = _run_edit(data, real, args, home, lang)
    if real == "add_photo" and done.get("error"):
        # (photos.py PhotoUploadView's reason - the dashboard's words for it)
        why = "full" if len(data.photos) >= MAX_PHOTOS else "area" if data.area(args["area"]) is None else ""
        try:
            ops.check_new_photo(data, args["name"], args["area"])
        except ModelError:
            done["why"] = why or "name"
        else:
            done["why"] = "refused"
    if not done.get("error"):
        out = RoomTilesData.from_dict(data.as_dict())
        if done["sections"]:
            out = _after(data, real, args, home, lang)
        done["photos"] = out.as_dict()["photos"]
        done["client"] = out.client_dict()["areas"]
    doc = {k: before[k] for k in ("areas", "catalog", "settings", "maps", "photos")}
    return {
        "edit": real, "data": args, "lang": lang, "doc": doc,
        **({"home": home} if edit == "auto_board" or any(not a.filled for a in data.areas) else {}),
        **{k: v for k, v in done.items() if k not in doc or v != doc[k]},
    }


def _after(data: RoomTilesData, edit: str, args: dict, home: dict, lang: str) -> RoomTilesData:
    """The house after the edit (as _run_edit: its fill_shown too)."""
    work = RoomTilesData.from_dict(data.as_dict())
    sections, _ = _apply_edit(work, edit, args, home, lang)
    if SECTION_AREAS in sections:
        fill_shown(work, _items_of(home), lang=lang)
    return work


PHOTO_EDITS = [
    "set_photo", "set_photo", "set_photo", "set_photo", "remove_photo", "order_photos", "add_photo", "add_photo",
    "set_tile_photo", "set_tile_photo", "set_tile", "clear_tile", "move_tile", "move_tile", "auto_board", "set_area",
]


def photo_edit_cases(rng: random.Random) -> list[dict]:
    cases = []
    for n in range(320):
        lang = rng.choice(LANGS)
        data, home = _photo_house(rng, lang)
        edit = rng.choice(PHOTO_EDITS)
        cases.append(_photo_case(data, home, edit, _photo_args(rng, data, edit, n), lang))
    return cases


def photo_sweep_cases(rng: random.Random) -> list[dict]:
    """Each value alone: every name, crop, links, pins; a full house."""
    cases = []
    for name in PHOTO_NAMES:
        data, home = _photo_house(rng, "en", photos=3)
        cases.append(_photo_case(data, home, "set_photo", {"photo": "photo_0", "name": name}, "en"))
        data, home = _photo_house(rng, "en", photos=3)
        args = {"name": name, "area": data.areas[0].id, "photo": "photo_new", "file": "photo_new-abcdef01.jpg", "size": [800, 600], "crop": [0, 0, 0, 0]}
        cases.append(_photo_case(data, home, "add_photo", args, "en"))
    for crop in PHOTO_CROPS:
        data, home = _photo_house(rng, "en", photos=2)
        data.photos[0].size = (800, 600)
        data.photos[0].crop = (0, 0, 0, 0)
        cases.append(_photo_case(data, home, "set_photo", {"photo": "photo_0", "crop": crop}, "en"))
    for links in PHOTO_LINKS:
        data, home = _photo_house(rng, "en", photos=2)
        cases.append(_photo_case(data, home, "set_photo", {"photo": "photo_1", "links": links}, "en"))
    for i in range(len(_photo_pins("photo_0"))):
        data, home = _photo_house(rng, "en", photos=2)
        cases.append(_photo_case(data, home, "set_photo", {"photo": "photo_1", "pins": _photo_pins("photo_1")[i]}, "en"))
    for area in ["nowhere", 5, None, ""]:
        data, home = _photo_house(rng, "en", photos=2)
        cases.append(_photo_case(data, home, "set_photo", {"photo": "photo_0", "area": area}, "en"))
    # (an area's last: another area's photo moved in goes to the end)
    for _ in range(4):
        data, home = _photo_house(rng, "en", photos=4)
        cases.append(_photo_case(data, home, "set_photo", {"photo": "photo_0", "area": rng.choice(data.areas).id, "name": "Photo 0"}, "en"))
    # a house with as many photos as there can be
    data, home = _photo_house(rng, "en", photos=0)
    for i in range(MAX_PHOTOS):
        data.photos.append(Photo.from_dict({"id": f"p{i}", "name": f"P{i}", "file": f"p{i}-00000000.jpg", "size": [8, 6], "area": data.areas[0].id}))
    args = {"name": "One More", "area": data.areas[0].id, "photo": "photo_new", "file": "photo_new-abcdef01.jpg", "size": [800, 600], "crop": None}
    cases.append(_photo_case(data, home, "add_photo", args, "en"))
    data.photos.pop()
    cases.append(_photo_case(data, home, "add_photo", args, "en"))
    # a new photo's size; a pin label that's False / 0; casefold names; names
    # already alike (an older house): kept when unchanged; orders as long as the photos
    for size in [[0, 600], [800, 0], [-8, 6], [8, 6], [True, 6]]:
        data, home = _photo_house(rng, "en", photos=1)
        args = {"name": "New", "area": data.areas[0].id, "photo": "photo_new", "file": "photo_new-abcdef01.jpg", "size": size, "crop": None}
        cases.append(_photo_case(data, home, "add_photo", args, "en"))
    for label in [False, 0, "", None, 0.5, "False"]:
        data, home = _photo_house(rng, "en", photos=2)
        cases.append(_photo_case(data, home, "set_photo", {"photo": "photo_1", "pins": [{"map": "home", "x": 1, "y": 2, "label": label}]}, "en"))
    for have, name in [("Straße", "STRASSE"), ("STRASSE", "straße"), ("Σίσυφος", "ΣΊΣΥΦΟΣ"), ("Ǆemal", "ǆemal"), ("ﬃ", "FFI")]:
        data, home = _photo_house(rng, "en", photos=2)
        data.photos[1].name = have
        cases.append(_photo_case(data, home, "set_photo", {"photo": "photo_0", "name": name}, "en"))
        args = {"name": name, "area": data.areas[0].id, "photo": "photo_new", "file": "photo_new-abcdef01.jpg", "size": [8, 6], "crop": None}
        cases.append(_photo_case(data, home, "add_photo", args, "en"))
    for name in ["Photo 0", " Photo  0 ", "photo 0", "Other"]:
        data, home = _photo_house(rng, "en", photos=2)
        data.photos[1].name = "PHOTO 0"
        cases.append(_photo_case(data, home, "set_photo", {"photo": "photo_0", "name": name, "crop": [0, 0, 0, 0]}, "en"))
    for pick in range(4):
        data, home = _photo_house(rng, "en", photos=3)
        ids = [p.id for p in data.photos]
        order = [[ids[0], ids[0], ids[1]], [*ids[:2], "x"], [ids[2], ids[1], ids[0]], [*ids[1:], ids[0]]][pick]
        cases.append(_photo_case(data, home, "order_photos", {"order": order}, "en"))
    # a photo removed: other photos' pins on it go, its tiles go with it
    for _ in range(3):
        data, home = _photo_house(rng, "en", photos=3)
        for p in data.photos[1:]:
            p.pins = [_pin("photo_0", "house")]
        ops.set_tile(data, data.areas[0].id, "5x2", 4, kind="photo", photo="photo_0")
        cases.append(_photo_case(data, home, "remove_photo", {"photo": "photo_0"}, "en"))
    return cases


def photo_fill_cases(rng: random.Random) -> list[dict]:
    """fill_area with the area's photos (a board with only a photo tile isn't empty)."""
    cases = []
    for _ in range(60):
        lang = rng.choice(LANGS)
        items = board_order([tuple(_item(rng, i)) for i in range(rng.randint(0, 20))])
        first = ("light.room_lights", "color_light", "Room Lights", True) if rng.random() < 0.4 else None
        area = Area(id="room", name="Room")
        area.layout = rng.choice([None, None, "5x2", "6x3"])
        other = Area(id="other", name="Other")
        data = RoomTilesData(areas=[area, other])
        for i in range(rng.choice([0, 1, 1, 2])):
            data.photos.append(Photo.from_dict({"id": f"photo_{i}", "name": f"P{i}", "file": f"photo_{i}-00000000.jpg", "size": [8, 6], "area": rng.choice(["room", "room", "other"])}))
        for layout in LAYOUTS:
            if items and rng.random() < 0.2:
                area.tiles[layout][rng.randrange(LAYOUTS[layout])] = Tile(kind=items[0][1], entity=items[0][0])
            if data.photos and rng.random() < 0.25:
                ops.set_tile(data, rng.choice(["room", "other"]), layout, rng.randrange(LAYOUTS[layout]), kind="photo", photo=data.photos[0].id)
        area.edited = []
        before = data.as_dict()
        sections = fill_area(data, area, first, list(items), lang)
        after = data.as_dict()
        cases.append({
            "doc": {k: before[k] for k in ("areas", "catalog", "settings", "photos")},
            "first": list(first) if first else None,
            "items": [list(i) for i in items],
            "lang": lang,
            "sections": sorted(sections),
            "areas": after["areas"],
            "catalog": after["catalog"],
            "photos": after["photos"],
        })
    return cases


def photo_sync_cases(rng: random.Random) -> list[dict]:
    """Areas gone from the home: their photos go, other photos' tiles and pins there too."""
    cases = []
    for _ in range(20):
        data, _ = _photo_house(rng, "en", photos=rng.randint(1, 4))
        keep = [a for a in data.areas if rng.random() < 0.5]
        home = [AreaInfo(a.id, a.name, a.floor) for a in keep]
        before = data.as_dict()
        changed, added = sync_area_list(data, home, None, "en")
        after = data.as_dict()
        cases.append({
            "doc": {k: before[k] for k in ("areas", "settings", "maps", "photos")},
            "home": [[h.id, h.name, h.floor] for h in home],
            "changed": changed,
            "areas": after["areas"],
            "maps": after["maps"],
            "photos": after["photos"],
        })
    return cases


def crop_box_cases(rng: random.Random) -> list[list]:
    cases = []
    # small pictures, simple fractions: sizes and starts on a half (rounded to even)
    for _ in range(400):
        w, h = rng.randint(1, 60), rng.randint(1, 60)
        crop = [rng.choice([0.0, 0.125, 0.25, 0.5, 0.75, 1.0]) for _ in range(4)]
        cases.append([w, h, crop, list(crop_box(w, h, tuple(crop)))])
    for _ in range(150):
        w, h = rng.choice([(4000, 3000), (3000, 4000), (2560, 1380), (1024, 552), (1, 1), (7, 3000), (3000, 7), (rng.randint(1, 3000), rng.randint(1, 3000))])
        crop = None if rng.random() < 0.15 else [rng.choice([0.0, 1.0, -0.5, 1.5, rng.random(), round(rng.random(), 3)]) for _ in range(4)]
        cases.append([w, h, crop, list(crop_box(w, h, tuple(crop) if crop else None))])
    return cases


def photo_client_cases(rng: random.Random) -> list[dict]:
    """model.py client_dict: each photo tile on its board where the board's own slot is empty."""
    cases = []
    for _ in range(25):
        data, _ = _photo_house(rng, "en", photos=rng.randint(1, 3))
        for p in data.photos:
            for t in p.tiles:
                if rng.random() < 0.3:
                    # (a board changed by an older Room Tiles: something in the photo tile's slot)
                    data.area(t.area).tiles[t.layout][t.slot] = Tile(kind="map")
        d = data.as_dict()
        cases.append({"doc": {k: d[k] for k in ("areas", "photos")}, "areas": data.client_dict()["areas"]})
    return cases


def build_photos() -> dict:
    return {
        "_about": "Generated by tests/test_house_vectors.py from ops.py, model.py, defaults.py, photos.py - do not edit; regenerate (UPDATE_VECTORS=1).",
        "max_photos": MAX_PHOTOS,
        "edits": photo_edit_cases(random.Random(20261220)) + photo_sweep_cases(random.Random(20261221)),
        "fill": photo_fill_cases(random.Random(20261222)),
        "sync": photo_sync_cases(random.Random(20261223)),
        "client": photo_client_cases(random.Random(20261224)),
        "crop_box": crop_box_cases(random.Random(20261225)),
    }


def test_shared_photo_cases_are_up_to_date():
    want = build_photos()
    if os.environ.get("UPDATE_VECTORS"):
        PHOTO_FILE.write_text(_dump(want), encoding="utf-8")
    assert PHOTO_FILE.exists(), "no shared photo cases yet: UPDATE_VECTORS=1"
    have = json.loads(PHOTO_FILE.read_text(encoding="utf-8"))
    assert have == json.loads(json.dumps(want)), "photo rules changed: regenerate the shared cases (UPDATE_VECTORS=1) and check the TS twins"


# ---- appliances: the setup edits (services.py set_appliance, remove_appliance,
# combine_appliances, split_appliance, ignore_device - run as they are, on a
# stand-in store), on houses with appliances, pools, robots, ignored devices,
# their tiles and markers - in house.json "appliance_edits"

APPLIANCE_IDS = ["washer", "dryer", "dishwasher", "laundry", "drawers", "washer_2"]
PRESETS_BY = {
    "washer": ["lg_thinq_washer", "miele_washer", "power_washer", "matter_washer"],
    "dryer": ["lg_thinq_dryer", "home_connect_dryer", "power_dryer"],
    "dishwasher": ["ge_home_dishwasher", "fp_dishdrawer", "matter_dishwasher"],
}
UNIT_LABELS = ["Washer", "Dryer", "Dishwasher", "Upper Drawer", "  Lower   Drawer ", "Wäschetrockner"]
APPLIANCE_NAMES = ["Washer", "Dryer", "Laundry", "Dishwasher", "Kitchen Dishwasher With Drawers", "  Spaced  Name ", "Waschmaschine"]
APPLIANCE_KEYS = ("areas", "catalog", "settings", "maps", "markers", "photos", "appliances", "pools", "robots", "ignored")
POOL = {"id": "pool", "name": "Pool", "layout": "pool", "pool": {"temp": "sensor.pool_temp"}}
ROBOT = {"id": "robo", "name": "Robo", "vacuum": "vacuum.robo"}
ROBOT_FULL = {**ROBOT, "error": "sensor.robo_error", "preset": "matter", "overrides": {"odd_code": "attention"}, "rooms": {"135852919": "a0", "1472772133": "zone", "9": "none"}}
# set_robot input the model refuses / takes tidied (each a change to a good profile)
BAD_ROBOTS = [
    lambda p: p.update(vacuum="sensor.robo"), lambda p: p.pop("vacuum"), lambda p: p.update(vacuum=""), lambda p: p.update(vacuum=5),
    lambda p: p.update(overrides={"x": "maybe"}), lambda p: p.update(overrides=["x"]), lambda p: p.update(rooms={"1": ""}),
    lambda p: p.update(rooms={"1": 5}), lambda p: p.update(rooms=["1"]), lambda p: p.update(rooms={"": "a0"}), lambda p: p.pop("id"),
    lambda p: p.update(id=5), lambda p: p.update(name=None), lambda p: p.update(error="nodot"),
]
ODD_ROBOTS = [
    lambda p: p.update(preset=None), lambda p: p.update(preset=""), lambda p: p.update(error=""), lambda p: p.update(overrides=None),
    lambda p: p.update(overrides={" Odd_Code ": "none"}), lambda p: p.update(rooms=None), lambda p: p.update(rooms={}),
    lambda p: p.update(notes=[{"k": "x"}], clean_area=True), lambda p: p.update(name=""), lambda p: p.update(extra="kept out"),
]


def _unit(rng: random.Random, uid: str, kind: str, n: int, found: bool = False) -> dict:
    u = {"id": uid, "label": rng.choice(UNIT_LABELS), "appliance": kind, "preset": rng.choice(PRESETS_BY[kind]), "status": f"sensor.{uid}_status_{n}"}
    if found or rng.random() < 0.5:
        # (as setup finds it: every field)
        u.update({
            "time": rng.choice([None, f"sensor.{uid}_time_{n}"]), "door": rng.choice([None, "", f"binary_sensor.{uid}_door_{n}"]),
            "door_clears": rng.choice([True, False]), "finished": rng.choice(["done", "waiting", "idle"]),
            "clear": rng.choice([[], [f"binary_sensor.door_{n}"]]), "drawer": kind == "dishwasher" and rng.random() < 0.5,
            "overrides": rng.choice([{}, {"Rinse": "washing"}]), "power_on_w": 5.0, "power_off_min": 3.0,
        })
    return u


def _profile(rng: random.Random, aid: str, n: int, found: bool = False, kinds: list[str] | None = None) -> dict:
    kinds = kinds or rng.choice([["washer"], ["dryer"], ["dishwasher"], ["washer"], ["dryer"], ["dryer", "washer"], ["dishwasher", "dishwasher"]])
    units: list[dict] = []
    for i, k in enumerate(kinds):
        uid = k if all(u["id"] != k for u in units) else f"{k}_{i + 1}"
        units.append(_unit(rng, uid, k, n * 10 + i, found))
    if len(units) == 2 and units[1]["appliance"] == "washer" and rng.random() < 0.6:
        # (the washer on a laundry tile waits for the dryer)
        units[1]["finished"] = "waiting"
        units[1]["clear"] = [*units[1].get("clear", []), f"unit:{units[0]['id']}"]
    if rng.random() < 0.2:
        units[0]["clear"] = [*units[0].get("clear", []), f"appliance:{rng.choice(APPLIANCE_IDS)}"]
    p = {"id": aid, "name": rng.choice(APPLIANCE_NAMES), "units": units}
    if found and rng.random() < 0.5:
        p["notes"] = [{"k": "found"}]  # (a found profile's extra: not kept)
    return p


# set_appliance input the model refuses (each a change to a good profile)
BAD_PROFILES = [
    lambda p: p["units"][0].update(preset="acme_washer"), lambda p: p["units"][0].update(appliance="toaster"),
    lambda p: p["units"][0].pop("status"), lambda p: p["units"][0].update(status="nodot"), lambda p: p["units"][0].update(status=""),
    lambda p: p.update(units=[]), lambda p: p.update(units=[p["units"][0]] * 3), lambda p: p["units"][0].update(label=None),
    lambda p: p["units"][0].update(label="A Label Far Too Long"), lambda p: p["units"][0].update(label=5),
    lambda p: p["units"][0].update(finished="maybe"), lambda p: p["units"][0].update(finished=1),
    lambda p: p["units"][0].update(clear="binary_sensor.x"), lambda p: p["units"][0].update(clear=[5]),
    lambda p: p["units"][0].update(overrides=["x"]), lambda p: p["units"][0].update(power_on_w="x"),
    lambda p: p["units"][0].update(power_on_w=None), lambda p: p["units"][0].update(power_off_min="inf"), lambda p: p.pop("id"),
    lambda p: p.update(id=5), lambda p: p.update(name=None), lambda p: p.update(units="abc"), lambda p: p.update(units={"a": 1}),
    lambda p: p.update(units=[5]), lambda p: p["units"][0].update(clear=["unit:nobody"]),
    lambda p: p["units"][0].update(clear=[f"unit:{p['units'][0]['id']}"]), lambda p: p["units"][0].update(id=None),
    lambda p: p["units"][0].update(time="notanentity"), lambda p: p["units"][0].update(door=7),
    lambda p: p.update(units=[p["units"][0], dict(p["units"][0])]),
]
# odd input the model takes (tidied / defaulted)
ODD_PROFILES = [
    lambda p: p["units"][0].update(finished=None), lambda p: p["units"][0].update(finished=""), lambda p: p["units"][0].update(clear=None),
    lambda p: p["units"][0].update(overrides=None), lambda p: p["units"][0].update(overrides={"Spin": 5, "DRY": True, "x": None, "y": 1.5}),
    lambda p: p["units"][0].update(power_on_w="7.5"), lambda p: p["units"][0].update(power_on_w=True), lambda p: p["units"][0].update(door_clears="no"),
    lambda p: p["units"][0].update(door_clears=None), lambda p: p["units"][0].update(drawer=1), lambda p: p["units"][0].update(label="   "),
    lambda p: p["units"][0].update(label="  Big   Washer "), lambda p: p["units"][0].update(time=""), lambda p: p.update(name=""),
    lambda p: p["units"][0].update(extra="kept out"), lambda p: p.update(units=[{**p["units"][0], "power_off_min": " 12 "}]),
]


def _appliance_house(rng: random.Random, lang: str) -> tuple[RoomTilesData, dict]:
    """_house plus appliances (some on tiles, markers, in the catalog), maybe a
    pool and a robot vacuum, ignored devices - and the home: each area's
    items, the area of each device's entities."""
    from custom_components.room_tiles.model import Appliance, Marker, PoolSystem, RobotProfile

    data, items = _house(rng, lang)
    areas = [a.id for a in data.areas]
    for n, aid in enumerate(rng.sample(APPLIANCE_IDS, rng.choice([0, 1, 2, 2, 3, 3]))):
        data.appliances.append(Appliance.from_dict(_profile(rng, aid, n)))
    if rng.random() < 0.3:
        data.pools.append(PoolSystem.from_dict(POOL))
    if rng.random() < 0.3:
        data.robots.append(RobotProfile.from_dict(rng.choice([ROBOT, ROBOT_FULL])))
    data.maps = [Map.from_dict({"id": "home", "name": "Home", "bounds": [0, 0, 400, 240]})]
    if rng.random() < 0.4:
        data.photos.append(Photo.from_dict({"id": "photo_0", "name": "Photo 0", "file": "photo_0-00000000.jpg", "size": [800, 600], "area": areas[0]}))
    entity_areas: dict[str, str] = {}
    for k, ap in enumerate(data.appliances):
        eid = f"sensor.room_tiles_{ap.id}"
        if rng.random() < 0.6:
            ops.catalog_add(data, eid, "appliance", ap.name, lang=lang)
        if rng.random() < 0.4:
            a = rng.choice(data.areas)
            layout = rng.choice(list(LAYOUTS))
            if rng.random() < 0.5:
                a.tiles[layout][rng.randrange(LAYOUTS[layout])] = Tile(kind="appliance", entity=eid)
            else:
                ops.set_tile(data, a.id, layout, rng.randrange(LAYOUTS[layout]), entity=eid, kind="appliance")
        if rng.random() < 0.4:
            data.markers.append(Marker.from_dict({"id": f"m{k}", "map": "home", "entity": eid, "x": 5, "y": 5}))
        if data.photos and rng.random() < 0.4:
            data.photos[0].markers.append(Marker.from_dict({"id": f"pm{k}", "map": "photo_0", "entity": eid, "x": 1, "y": 1}))
        for u in ap.units:
            if rng.random() < 0.7:
                entity_areas[u.status] = rng.choice([*areas, "elsewhere"])
    ignored = ["sensor.washer_status_0", "sensor.dryer_status_10", "sensor.pool_temp", "vacuum.robo", "sensor.dishwasher_status_20"]
    data.ignored = rng.sample(ignored, rng.randint(0, 3))
    return data, {"items": items, "areas": entity_areas}


class _ChangeStore(_FakeStore):
    """_FakeStore that keeps the sections an edit changed."""

    def __init__(self, data: RoomTilesData):
        super().__init__(data, [])
        self.changed: tuple[str, ...] = ()

    def async_changed(self, sections, why=None):
        self.changed = tuple(sections)


APPLIANCE_ACTIONS = {
    "set_appliance": ("SET_APPLIANCE_SCHEMA", "_set_appliance"),
    "remove_appliance": ("REMOVE_APPLIANCE_SCHEMA", "_remove_appliance"),
    "combine_appliances": ("COMBINE_APPLIANCES_SCHEMA", "_combine_appliances"),
    "split_appliance": ("SPLIT_APPLIANCE_SCHEMA", "_split_appliance"),
    "ignore_device": ("IGNORE_SCHEMA", "_ignore_device"),
    "set_robot": ("SET_ROBOT_SCHEMA", "_set_robot"),
}


def _appliance_case(data: RoomTilesData, home: dict, edit: str, args: dict, lang: str) -> dict:
    """One edit run by its services.py action (the home: sensors not
    registered - sensor.room_tiles_<id> - each entity's area from `home`),
    then what Home Assistant does after it (fill_shown)."""
    import asyncio

    from custom_components.room_tiles import defaults, services, shortnames
    from homeassistant.exceptions import ServiceValidationError

    before = data.as_dict()
    store = _ChangeStore(RoomTilesData.from_dict(before))
    items_of = _items_of(home["items"])

    def area_of(entity):
        return home["areas"].get(entity) if entity else None

    schema, handler = (getattr(services, n) for n in APPLIANCE_ACTIONS[edit])
    patched = [
        (services, "_appliance_entity", lambda hass, aid: f"sensor.room_tiles_{aid}"),
        (services, "_robot_entity", lambda hass, rid: f"sensor.room_tiles_{rid}"),
        (services, "found_appliances", lambda hass, w: {}),
        (defaults, "place_new", lambda hass, w, new, found: defaults.place_new_items(w, new, area_of, items_of)),
    ]
    saved = [(mod, name, getattr(mod, name)) for mod, name, _ in patched]
    for mod, name, fn in patched:
        setattr(mod, name, fn)
    wording.set_language(lang)
    shortnames.set_language(lang)  # (the edits' short names: in HA's language)
    try:
        answer = asyncio.run(handler(_call(store, schema(args))))
        sections = set(store.changed)
        if SECTION_AREAS in sections:
            # (__init__.py areas_changed: an area shown for the first time gets its defaults then)
            sections |= fill_shown(store.data, items_of, lang=lang)
        done = {"sections": sorted(sections), **{k: store.data.as_dict()[k] for k in APPLIANCE_KEYS}}
        if answer is not None:
            done["answer"] = answer
    except (vol.Invalid, ServiceValidationError, TypeError, AttributeError, KeyError):
        # (TypeError...: odd input the model's own checks fail on - HA fails the call)
        done = {"error": True}
    finally:
        for mod, name, fn in saved:
            setattr(mod, name, fn)
        wording.set_language("en")
        shortnames.set_language("en")
    doc = {k: before[k] for k in APPLIANCE_KEYS}
    # (a section left as it was: not repeated)
    out = {"edit": edit, "data": args, "lang": lang, "home": home, "doc": doc, **{k: v for k, v in done.items() if k not in doc or v != doc[k]}}
    return json.loads(json.dumps(out))


def _appliance_args(rng: random.Random, data: RoomTilesData, home: dict, edit: str, n: int) -> dict:
    ids = [a.id for a in data.appliances]
    some = rng.choice(ids) if ids and rng.random() < 0.85 else "nope"
    areas = [a.id for a in data.areas]
    if edit == "set_appliance":
        if ids and rng.random() < 0.35:
            # an appliance set up again: its own profile, maybe renamed / changed
            p = next(a for a in data.appliances if a.id == some).as_dict() if some != "nope" else _profile(rng, "nope", n)
            if rng.random() < 0.5:
                p["name"] = rng.choice(APPLIANCE_NAMES)
            if rng.random() < 0.3:
                p["units"][0]["label"] = rng.choice(UNIT_LABELS)
        else:
            p = _profile(rng, rng.choice([x for x in APPLIANCE_IDS if x not in ids] or ["new"]), 50 + n, found=rng.random() < 0.5)
        if rng.random() < 0.2:
            p = json.loads(json.dumps(p))
            rng.choice(BAD_PROFILES)(p)
        elif rng.random() < 0.15:
            p = json.loads(json.dumps(p))
            rng.choice(ODD_PROFILES)(p)
        for u in p.get("units") if isinstance(p.get("units"), list) else []:
            # (the home: where the device is - maybe nowhere it can tell)
            if isinstance(u, dict) and isinstance(u.get("status"), str) and rng.random() < 0.7:
                home["areas"][u["status"]] = rng.choice([*areas, *areas, "elsewhere"])
            if isinstance(u, dict) and isinstance(u.get("status"), str) and rng.random() < 0.15 and data.ignored:
                data.ignored.append(u["status"])  # (it was ignored: setting it up takes it back)
        if isinstance(p.get("id"), str) and rng.random() < 0.1:
            home["areas"][f"sensor.room_tiles_{p['id']}"] = rng.choice(areas)  # (its sensor has an area itself)
        d = {"appliance": p}
        if rng.random() < 0.03:
            d = rng.choice([{"appliance": "x"}, {"appliance": p, "extra": 1}, {}])
        return d
    if edit == "remove_appliance":
        return {"appliance": some}
    if edit == "set_robot":
        p = json.loads(json.dumps(rng.choice([ROBOT, ROBOT_FULL, {"id": "other", "name": "Other Vac", "vacuum": "vacuum.other"}])))
        if rng.random() < 0.3:
            for k in ("overrides", "rooms"):
                p.pop(k, None)  # (an edit without them: the ones it had stay)
        if rng.random() < 0.3:
            p["rooms"] = rng.choice([{"1": "a0"}, {"1": areas[-1], "2": "zone"}, {"7": "none"}])
        if rng.random() < 0.2:
            rng.choice(BAD_ROBOTS)(p)
        elif rng.random() < 0.2:
            rng.choice(ODD_ROBOTS)(p)
        if isinstance(p.get("vacuum"), str) and rng.random() < 0.7:
            home["areas"][p["vacuum"]] = rng.choice([*areas, "elsewhere"])
        if isinstance(p.get("vacuum"), str) and rng.random() < 0.15 and data.ignored is not None:
            data.ignored.append(p["vacuum"])  # (it was ignored: setting it up takes it back)
        return {"robot": p}
    if edit == "combine_appliances":
        other = rng.choice(ids) if ids and rng.random() < 0.9 else "nope"
        d = {"appliance": some, "with": other}
        name = rng.choice([None, None, None, "", "   ", "Utility Room", "  Laundry   Room "])
        if name is not None:
            d["name"] = name
        return d
    if edit == "split_appliance":
        ap = next((a for a in data.appliances if a.id == some), None)
        unit = rng.choice([u.id for u in ap.units]) if ap and rng.random() < 0.85 else "nope"
        return {"appliance": some, "unit": unit}
    if edit == "ignore_device":
        kind = rng.choice(["appliance", "appliance", "pool", "robot", "toaster"])
        if kind == "pool":
            device = rng.choice([POOL, {"pool": {"temp": "sensor.pool_temp"}, "spa": {"heater": "climate.spa"}}, {"spa": {"temp": None, "heater": "climate.spa_heat"}}, {"pool": "x"}, {"pool": None}, {}])
            set_up = rng.choice([None, None, "pool", "nope"])
        elif kind == "robot":
            device = rng.choice([ROBOT, {"vacuum": "vacuum.other"}, {}])
            set_up = rng.choice([None, None, "robo", "nope"])
        else:
            device = rng.choice([
                *(a.as_dict() for a in data.appliances), _profile(rng, "found", 80 + n, found=True), {"units": "x"}, {"units": [5]}, {"units": []}, {},
                {"units": [{"status": "sensor.washer_status_0"}, {"status": ""}, {"id": "x"}]},
            ])
            set_up = rng.choice([None, some, some, "nope"])
        d = {"kind": kind, "device": device}
        if set_up is not None:
            d["set_up_id"] = set_up
        if rng.random() < 0.03:
            d["device"] = "x"
        return d
    raise AssertionError(edit)


APPLIANCE_EDITS = [
    "set_appliance", "set_appliance", "set_appliance", "set_appliance", "remove_appliance", "combine_appliances", "combine_appliances",
    "split_appliance", "split_appliance", "ignore_device", "ignore_device", "set_robot", "set_robot",
]


def appliance_edit_cases(rng: random.Random) -> list[dict]:
    cases = []
    for n in range(300):
        lang = rng.choice(LANGS)
        data, home = _appliance_house(rng, lang)
        edit = rng.choice(APPLIANCE_EDITS)
        args = _appliance_args(rng, data, home, edit, n)
        cases.append(_appliance_case(data, home, edit, args, lang))
    return cases


def appliance_sweep_cases(rng: random.Random) -> list[dict]:
    """The paths random edits seldom take, one each."""
    from custom_components.room_tiles.model import Appliance

    cases = []

    def house(lang="en", *profiles):
        data, home = _appliance_house(random.Random(rng.random()), lang)
        data.appliances = [Appliance.from_dict(p) for p in profiles]
        return data, home

    def single(aid, kind, n, **unit):
        p = _profile(random.Random(n), aid, n, kinds=[kind])
        p["units"][0].update(unit)
        return p

    # every bad profile, every odd one: as a new appliance
    for i, bad in enumerate([*BAD_PROFILES, *ODD_PROFILES]):
        data, home = house()
        p = _profile(rng, "washer", 90 + i, found=True, kinds=rng.choice([["washer"], ["dryer", "washer"]]))
        bad(p)
        cases.append(_appliance_case(data, home, "set_appliance", {"appliance": p}, "en"))
    # combined: the wording in each language; a dryer goes on top; the same unit ids; an idle washer
    for lang in LANGS:
        for kinds in (["washer", "dryer"], ["dryer", "washer"], ["dishwasher", "dishwasher"], ["washer", "dishwasher"], ["washer", "washer"]):
            data, home = house(lang, single("a", kinds[0], 1), single("b", kinds[1], 2))
            cases.append(_appliance_case(data, home, "combine_appliances", {"appliance": "a", "with": "b"}, lang))
    for finished in ("idle", "done", "waiting"):
        data, home = house("en", single("w", "washer", 3, finished=finished, clear=["appliance:d", "binary_sensor.door"]), single("d", "dryer", 4, clear=["appliance:w"]))
        cases.append(_appliance_case(data, home, "combine_appliances", {"appliance": "w", "with": "d", "name": "  Utility   Room "}, "en"))
    # combined: the second one's tiles, markers and catalog entry go to the first's
    data, home = house("en", single("a", "washer", 5), single("b", "dryer", 6))
    ops.catalog_add(data, "sensor.room_tiles_b", "appliance", "Dryer")
    data.areas[0].tiles["5x2"][3] = Tile(kind="appliance", entity="sensor.room_tiles_b")
    data.markers = [m for m in data.markers if m.map == "home"]
    from custom_components.room_tiles.model import Marker

    data.markers.append(Marker.from_dict({"id": "mb", "map": "home", "entity": "sensor.room_tiles_b", "x": 1, "y": 1}))
    if data.photos:
        data.photos[0].markers.append(Marker.from_dict({"id": "pb", "map": "photo_0", "entity": "sensor.room_tiles_b", "x": 1, "y": 1}))
    cases.append(_appliance_case(data, home, "combine_appliances", {"appliance": "a", "with": "b"}, "en"))
    # combined with both on one board: one tile stays, the other slot empties
    data, home = house("en", single("a", "washer", 5), single("b", "dryer", 6))
    for ent, i in (("sensor.room_tiles_a", 2), ("sensor.room_tiles_b", 3), ("sensor.room_tiles_b", 4)):
        data.areas[0].tiles["5x2"][i] = Tile(kind="appliance", entity=ent)
    data.areas[0].tiles["6x3"][7] = Tile(kind="appliance", entity="sensor.room_tiles_b")
    cases.append(_appliance_case(data, home, "combine_appliances", {"appliance": "a", "with": "b"}, "en"))
    # split: each unit off a laundry tile (the washer waiting for the dryer); an id taken
    for unit in ("washer", "dryer"):
        for taken in ([], ["washer", "dryer", "washer_2"]):
            laundry = _profile(random.Random(7), "laundry", 7, kinds=["dryer", "washer"])
            laundry["units"][1].update(finished="waiting", clear=["unit:dryer", "binary_sensor.door"])
            data, home = house("en", laundry, *(single(t, "washer", 8 + i) for i, t in enumerate(taken)))
            cases.append(_appliance_case(data, home, "split_appliance", {"appliance": "laundry", "unit": unit}, "en"))
    # a new appliance's tile: boards automatic or changed, its area hidden / not filled / unknown, no area
    for variant in range(8):
        data, home = house("de" if variant % 3 == 0 else "en")
        area = data.areas[0]
        area.hidden, area.filled = variant == 2, variant != 3
        if variant in (4, 5):
            ops.move_tile(data, area.id, "5x2" if variant == 4 else "6x3", 0, 1)
        if variant == 5:
            ops.set_tile(data, area.id, "5x2", 2, entity="sensor.room_tiles_new", kind="appliance")
        p = _profile(rng, "new", 99, kinds=["washer"])
        status = p["units"][0]["status"]
        home["areas"] = {status: {6: "elsewhere", 7: None}.get(variant, area.id)}
        if variant == 7:
            home["areas"] = {"sensor.room_tiles_new": area.id}
        if variant == 1:
            home["items"][area.id][1].append(["sensor.room_tiles_new", "appliance", "Washer", False])  # (the home lists it already)
        cases.append(_appliance_case(data, home, "set_appliance", {"appliance": p}, "en"))
    # set up again: renamed (its tile follows the name), the same name; ignored before
    for name in ("Laundry", "Washing Machine In The Basement", ""):
        p = single("w", "washer", 11)
        p["name"] = "Laundry"
        data, home = house("en", p)
        ops.catalog_add(data, "sensor.room_tiles_w", "appliance", "Laundry")
        data.ignored = [p["units"][0]["status"], "vacuum.robo"]
        cases.append(_appliance_case(data, home, "set_appliance", {"appliance": {**p, "name": name}}, "en"))
    # ignored: each kind, set up or not
    for kind, device, set_up in [
        ("appliance", single("w", "washer", 12), "w"), ("appliance", single("w", "washer", 12), None), ("pool", POOL, "pool"),
        ("pool", POOL, None), ("robot", ROBOT, "robo"), ("robot", ROBOT, "nope"), ("pool", {"pool": {"temp": "", "heater": "climate.h"}}, None),
    ]:
        from custom_components.room_tiles.model import PoolSystem, RobotProfile

        data, home = house("en", single("w", "washer", 12, clear=["appliance:w"]), single("d", "dryer", 13, clear=["appliance:w"]))
        data.pools, data.robots = [PoolSystem.from_dict(POOL)], [RobotProfile.from_dict(ROBOT)]
        d = {"kind": kind, "device": device, **({"set_up_id": set_up} if set_up else {})}
        cases.append(_appliance_case(data, home, "ignore_device", d, "en"))
    # robot vacuums: every bad and odd profile, new and over one set up (its
    # answers and rooms kept when the edit leaves them out)
    from custom_components.room_tiles.model import RobotProfile

    for i, change in enumerate([*BAD_ROBOTS, *ODD_ROBOTS, lambda p: p.pop("rooms"), lambda p: p.pop("overrides"), lambda p: None]):
        for existing in (None, ROBOT_FULL):
            data, home = house("en")
            data.robots = [RobotProfile.from_dict(existing)] if existing else []
            p = json.loads(json.dumps(ROBOT_FULL))
            change(p)
            home["areas"]["vacuum.robo"] = data.areas[i % len(data.areas)].id
            cases.append(_appliance_case(data, home, "set_robot", {"robot": p}, "en"))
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
        # (their own random numbers: the cases above stay as they were)
        "appliance_edits": appliance_edit_cases(random.Random(20261230)) + appliance_sweep_cases(random.Random(20261231)),
    }


def test_shared_house_cases_are_up_to_date():
    want = build()
    if os.environ.get("UPDATE_VECTORS"):
        FILE.parent.mkdir(exist_ok=True)
        FILE.write_text(_dump(want), encoding="utf-8")
    assert FILE.exists(), "no shared house cases yet: UPDATE_VECTORS=1"
    have = json.loads(FILE.read_text(encoding="utf-8"))
    assert have == json.loads(json.dumps(want)), "house rules changed: regenerate the shared cases (UPDATE_VECTORS=1) and check the TS twins"
