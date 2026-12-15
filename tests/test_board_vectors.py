"""The automatic-board rules (defaults.py), tile kinds (kinds.py) and short
names (shortnames.py + fontwidths.py) as shared test cases -
tests/vectors/boards.json - that the apps' twins (frontend/src/core/
boards.ts, kinds.ts, short-name.ts) are checked against too (boards.test.ts).
Home Assistant uses the Python; the app's Google Home (and Apple Home, once
it comes) the TypeScript: the same home gets the same boards and names.

The file is written by Python and only read by the TypeScript tests: after a
change to any of those rules, regenerate it -

    UPDATE_VECTORS=1 python -m pytest tests/test_board_vectors.py

- and the TS twins must then pass the new cases too.
"""

from __future__ import annotations

import json
import os
import random
from pathlib import Path

from custom_components.room_tiles.const import LAYOUTS, MAX_SHORT_NAME
from custom_components.room_tiles.defaults import ORDER, board_items, board_order, pick, start_layout
from custom_components.room_tiles.fontwidths import DEFAULT_WIDTH, ROBOTO_400
from custom_components.room_tiles.kinds import infer_kind
from custom_components.room_tiles.mapgen import AreaInfo
from custom_components.room_tiles.shortnames import RULES, TILE_NAME_PX, suggest
from custom_components.room_tiles.sync import area_order

FILE = Path(__file__).parent / "vectors" / "boards.json"

KIND_CASES = [
    ("light.a", {"supported_color_modes": ["hs"]}),
    ("light.a", {"supported_color_modes": ["xy", "color_temp"]}),
    ("light.a", {"supported_color_modes": ["color_temp"]}),
    ("light.a", {"supported_color_modes": ["brightness"]}),
    ("light.a", {"supported_color_modes": ["onoff"]}),
    ("light.a", {"supported_color_modes": None}),
    ("light.a", {}),
    ("light.a", None),
    ("switch.a", {}),
    ("input_boolean.a", {}),
    ("fan.a", {"percentage": 50}),
    ("cover.a", {}),
    ("lock.a", {}),
    ("climate.a", {}),
    ("vacuum.a", {}),
    ("scene.a", {}),
    ("script.a", {}),
    ("weather.a", {}),
    ("sensor.a", {"tile": "appliance"}),
    ("sensor.a", {"unit_of_measurement": "W"}),
    ("binary_sensor.a", {}),
    ("media_player.a", {}),
    ("camera.a", {}),
]

# names as homes write them (any language), and the corners
NAMES = [
    "", "a", "TV", "Lamp", "living room lamp", "  living   room   lamp  ", "Living Room Lamp",
    "Rusty's Office Ceiling Light", "Kitchen Island Pendant Lights", "Master Bedroom Ceiling Fan",
    "Downstairs Bathroom Vanity Lights", "Front Porch Lights", "Back of the House Floodlights",
    "Upstairs Hallway Light", "Basement Entrance Light", "Left Center Lighting", "Garage Door Opener",
    "Guest Bedroom Window Blinds", "Outdoor Projector", "Pool Perimeter Lights", "WWWWWWWWWWWWWWW",
    "MMMMMMMMMMMM", "Supercalifragilisticexpialidocious", "Light Light Light Light Light",
    "iPad Charger Smart Plug", "LED Strip Under Cabinets", "McDonald Family Room Fan", "Thermostat 2nd Floor",
    "Wohnzimmer Deckenleuchte", "Schlafzimmer Nachttischlampe", "Großküchenlicht", "Küche Arbeitsplatte",
    "Badezimmer Spiegelschrank Licht", "Arbeitszimmer Schreibtisch", "Erdgeschoss Flur Licht",
    "Lumière du salon principal", "Chambre d'amis plafonnier", "Cuisine éclairage îlot central",
    "Luz de la cocina principal", "Dormitorio principal ventilador", "Luce del soggiorno grande",
    "Camera da letto principale", "Woonkamer plafondlamp groot", "Slaapkamer ventilator boven",
    "Luz da sala de estar principal", "Quarto de hóspedes ventilador", "Señora Muñoz Lámpara",
    "Café Terrace Lights", "Ångström Lab Lamp", "Ünter Straße Licht", "東京 リビング ライト",
    "Living-Room Lamp", "Living_Room_Lamp", "Room 101 Lights", "Bedroom2 Lamp", "St. Mary's Kitchen Light",
    "the living room", "of the night", "Lights", "Light", "Lighting", "lights out", "Office",
    "ofc", "OFFICE CEILING FAN", "Großkitchen Island Lights", "Kitchenä Island Lights Over", "Ékitchen Island Pendant", "Kitchen", "KITCHEN island", "Bathroom bathroom BATHROOM",
]
LANGS = ["en", "de", "es", "fr", "it", "nl", "pt", "ja", "en-GB", "pt-BR", "es-419", "es-MX", "pt-PT"]

# (id, name, floor)
AREA_CASES = [
    [],
    [("o", "Office", None), ("k", "kitchen", None), ("b", "Bath", None)],
    [("o", "Office", "up"), ("k", "Kitchen", None), ("g", "Garage", "down"), ("a", "attic", "up"), ("z", "Zoo", "down")],
    [("1", "Ölraum", None), ("2", "Oven Room", None), ("3", "office", None), ("4", "Éclairage", None), ("5", "east", None)],
    [("x", "Same", "f"), ("y", "same", "f"), ("w", "SAME", None)],
]

FULL_NAMES = ["Lamp", "bookcase", "Ceiling", "Desk Lamp", "accent", "Zebra", "fan", "Fan 2", "Blinds", "Front Door", "garage", "Heater", "TV Plug", "Ölkessel", "Éclairage", "light", "Light", "a", "B", "porch"]


def _items(rng: random.Random) -> list[list]:
    n = rng.choice([0, 1, 2, 5, 9, 10, 11, 17, 18, 19, 25, 40])
    kinds = rng.sample(ORDER, rng.randint(1, len(ORDER)))
    out = []
    for i in range(n):
        kind = rng.choice(kinds)
        group = kind.endswith("_light") and rng.random() < 0.25
        out.append([f"{kind.split('_')[-1]}.e{i}", kind, rng.choice(FULL_NAMES) + ("" if rng.random() < 0.5 else f" {rng.randint(1, 3)}"), group])
    return out


def build() -> dict:
    rng = random.Random(20261207)
    boards = []
    for _ in range(300):
        items = _items(rng)
        ordered = board_order([tuple(i) for i in items])
        first = rng.choice([None, None, None, ("light.area", "color_light", "Area Lights", False)])
        photo = rng.random() < 0.3
        case = {"items": items, "first": list(first) if first else None, "photo": photo, "order": [i[0] for i in ordered]}
        for layout, count in LAYOUTS.items():
            slots = count - (1 if first else 0) - (1 if photo else 0)
            case[f"pick_{layout}"] = [i[0] for i in pick(ordered, slots)]
            case[f"pick_raw_{layout}"] = [i[0] for i in pick([tuple(i) for i in items], slots)]
            case[f"board_{layout}"] = [i[0] for i in board_items(first, ordered, count, photo)]
        case["start"] = start_layout(first, ordered, photo)
        boards.append(case)
    return {
        "_about": "Generated by tests/test_board_vectors.py from defaults.py, kinds.py, shortnames.py, fontwidths.py - do not edit; regenerate (UPDATE_VECTORS=1).",
        "max_short_name": MAX_SHORT_NAME,
        "tile_name_px": TILE_NAME_PX,
        "layouts": LAYOUTS,
        "languages": sorted(RULES),
        "widths": {"table": ROBOTO_400, "default": DEFAULT_WIDTH},
        "kinds": [[eid, attrs, infer_kind(eid, attrs)] for eid, attrs in KIND_CASES],
        "short_names": [[name, lang, *suggest(name, lang)] for lang in LANGS for name in NAMES],
        "areas": [[[a.id for a in area_order([AreaInfo(*x) for x in c])], c] for c in AREA_CASES],
        "boards": boards,
    }


def _dump(doc: dict) -> str:
    """One case a line: diffs stay readable."""
    lines = ["{"]
    keys = list(doc)
    for k in keys:
        v = doc[k]
        end = "," if k != keys[-1] else ""
        if isinstance(v, list) and v and isinstance(v[0], (list, dict)):
            rows = [json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in v]
            lines.append(f"{json.dumps(k)}: [\n" + ",\n".join(rows) + f"\n]{end}")
        else:
            lines.append(f"{json.dumps(k)}: {json.dumps(v, ensure_ascii=False)}{end}")
    lines.append("}")
    return "\n".join(lines) + "\n"


def test_shared_board_cases_are_up_to_date():
    want = build()
    if os.environ.get("UPDATE_VECTORS"):
        FILE.parent.mkdir(exist_ok=True)
        FILE.write_text(_dump(want), encoding="utf-8")
    assert FILE.exists(), "no shared board cases yet: UPDATE_VECTORS=1"
    have = json.loads(FILE.read_text(encoding="utf-8"))
    assert have == json.loads(json.dumps(want)), "board / short name rules changed: regenerate the shared cases (UPDATE_VECTORS=1) and check the TS twins"
