"""Data model: round trips and validation."""

import pytest

from custom_components.room_tiles.const import LAYOUTS
from custom_components.room_tiles.model import (
    Area,
    ModelError,
    RoomTilesData,
    Tile,
)


def _doc():
    return {
        "areas": [
            {
                "id": "kitchen",
                "name": "Kitchen",
                "floor": "ground",
                "short_name": "Cook",
                "lights": "light.kitchen_lights",
                "tiles": {
                    "5x2": [
                        {"kind": "dimmable_light", "entity": "light.counter", "name": "Bench"},
                        None,
                        {"kind": "map"},
                    ]
                },
            }
        ],
        "maps": [
            {
                "id": "ground",
                "name": "Ground floor",
                "bounds": [0, 0, 400, 240],
                "walls": [[0, 0, 400, 0]],
                "shapes": [{"style": "water", "points": [[10, 10], [50, 10], [30, 40]]}],
                "zones": [
                    {
                        "id": "kitchen",
                        "name": "Kitchen",
                        "area": "kitchen",
                        "points": [[0, 0], [100, 0], [100, 100], [0, 100]],
                    }
                ],
            }
        ],
        "markers": [
            {"id": "m1", "map": "ground", "entity": "light.counter", "x": 50, "y": 50}
        ],
        "catalog": {
            "entries": [
                {"entity": "light.counter", "kind": "dimmable_light", "short_name": "Counter"}
            ]
        },
    }


def test_round_trip():
    data = RoomTilesData.from_dict(_doc())
    again = RoomTilesData.from_dict(data.as_dict())
    assert again.as_dict() == data.as_dict()


def test_grids_padded_to_layout_size():
    area = RoomTilesData.from_dict(_doc()).areas[0]
    for layout, count in LAYOUTS.items():
        assert len(area.tiles[layout]) == count
    assert area.tiles["5x2"][0].entity == "light.counter"
    assert area.tiles["5x2"][1].kind == "blank"
    assert area.tiles["6x3"][17].kind == "blank"


def test_blank_tile_serialises_as_none():
    assert Tile().as_dict() is None


def test_map_for_area():
    data = RoomTilesData.from_dict(_doc())
    found = data.map_for_area("kitchen")
    assert found is not None
    assert found[0].id == "ground"
    assert found[1].id == "kitchen"
    assert data.map_for_area("garage") is None


def test_empty_document():
    data = RoomTilesData.from_dict(None)
    assert data.areas == [] and data.maps == [] and data.markers == []


@pytest.mark.parametrize(
    "mutate, message",
    [
        (lambda d: d["areas"].append(dict(d["areas"][0])), "duplicate area"),
        (lambda d: d["markers"][0].update(map="attic"), "unknown map"),
        (lambda d: d["maps"][0]["zones"][0].update(area="garage"), "unknown area"),
        # (a vacuum's own room as a vacuum zone: only on that vacuum's zone)
        (lambda d: d["maps"][0]["zones"][0].update(area="vacuum.matic#42"), "unknown area"),
        (lambda d: d["maps"][0]["zones"][0].update(area="vacuum.matic#42", vacuum="vacuum.other"), "unknown area"),
        (
            lambda d: d["maps"][0].update(links=[{"to": "attic", "at": [1, 1]}]),
            "unknown map",
        ),
        (lambda d: d["maps"][0].update(bounds=[0, 0, 0, 10]), "bounds are empty"),
        (
            lambda d: d["areas"][0]["tiles"]["5x2"].append({"kind": "fan"}),
            "needs an entity",
        ),
        (
            lambda d: d["maps"][0]["shapes"].append({"style": "lava", "points": [[0, 0], [1, 0], [0, 1]]}),
            "unknown shape style",
        ),
    ],
)
def test_validation_errors(mutate, message):
    doc = _doc()
    mutate(doc)
    with pytest.raises(ModelError, match=message):
        RoomTilesData.from_dict(doc)


def test_a_newer_versions_tile_kind_loads_as_an_empty_slot():
    # going back to an older Room Tiles, or its backup restored: everything
    # else stays, only the tile it can't show is empty
    doc = _doc()
    tiles = doc["areas"][0]["tiles"]["5x2"]
    tiles[0] = {"kind": "toaster", "entity": "toaster.kitchen"}
    rest = tiles[1:]
    doc["catalog"]["entries"].append({"entity": "toaster.kitchen", "kind": "toaster", "short_name": "Toaster"})
    data = RoomTilesData.from_dict(doc)
    grid = data.areas[0].tiles["5x2"]
    assert grid[0].kind == "blank" and grid[0].entity is None
    assert [t.as_dict() for t in grid[1 : len(rest) + 1]] == [Tile.from_dict(t).as_dict() for t in rest]
    assert data.catalog.get("toaster.kitchen") is None
    assert len(data.catalog.entries) == len(doc["catalog"]["entries"]) - 1


def test_area_defaults():
    a = Area(id="x", name="X")
    assert all(t.kind == "blank" for grid in a.tiles.values() for t in grid)


def test_area_display_name_and_settings():
    data = RoomTilesData.from_dict(_doc())
    assert data.areas[0].short_name == "Cook"
    assert data.areas[0].floor == "ground"
    assert data.settings.auto_add_areas is False
    doc = _doc()
    doc["settings"] = {"auto_add_areas": True}
    assert RoomTilesData.from_dict(doc).settings.auto_add_areas is True
    assert data.settings.auto_update_panels is True  # (panels update by themselves unless turned off)
    doc["settings"] = {"auto_update_panels": False}
    assert RoomTilesData.from_dict(doc).settings.auto_update_panels is False


def test_short_names_default_and_limits():
    from custom_components.room_tiles.model import Area, CatalogEntry

    a = Area(id="b", name="Master Bathroom Closet")
    assert len(a.short_name) <= 15 and a.review is True
    assert Area(id="k", name="Kitchen").short_name == "Kitchen"
    assert Area(id="k", name="Kitchen").review is False
    doc = _doc()
    doc["catalog"]["entries"][0]["short_name"] = "x" * 16
    with pytest.raises(ModelError, match="longer than 15"):
        RoomTilesData.from_dict(doc)
    doc = _doc()
    del doc["catalog"]["entries"][0]["short_name"]
    with pytest.raises(ModelError, match="needs a short name"):
        RoomTilesData.from_dict(doc)
    doc = _doc()
    doc["areas"][0]["tiles"]["5x2"][0]["name"] = "y" * 16
    with pytest.raises(ModelError, match="longer than 15"):
        RoomTilesData.from_dict(doc)


def test_zone_label_vertical_round_trip():
    from custom_components.room_tiles.model import Zone

    z = Zone.from_dict({"id": "h", "name": "Hall", "points": [[0, 0], [1, 0], [1, 9]], "label_vertical": True})
    assert z.label_vertical and Zone.from_dict(z.as_dict()).label_vertical
    assert not Zone.from_dict({"id": "k", "name": "K", "points": [[0, 0], [1, 0], [1, 1]]}).label_vertical



def test_separate_pool_and_spa_cannot_share_one_heater():
    import pytest

    from custom_components.room_tiles.model import ModelError, PoolSystem

    base = {
        "id": "p",
        "name": "Pool & Spa",
        "layout": "separate",
        "pool": {"temp": "sensor.a", "heater": "climate.h", "pump": "switch.a"},
        "spa": {"temp": "sensor.b", "heater": "climate.h", "pump": "switch.b"},
    }
    with pytest.raises(ModelError, match="share one heater"):
        PoolSystem.from_dict(base)
    ok = {**base, "pool": {**base["pool"], "heater": None}}
    assert PoolSystem.from_dict(ok).spa.heater == "climate.h"


def test_numbers_must_be_finite():
    """NaN / infinity never get in: the panels' JSON can't carry them and HA's
    storage would turn them into null (Room Tiles then couldn't load)."""
    import math

    import pytest

    from custom_components.room_tiles.model import ModelError, RoomTilesData

    base = {"maps": [{"id": "house", "name": "House", "bounds": [0, 0, 100, 100]}]}
    for bad in (math.nan, math.inf):
        with pytest.raises(ModelError):
            RoomTilesData.from_dict({**base, "markers": [{"id": "m", "map": "house", "entity": "light.x", "x": bad, "y": 1}]})
        with pytest.raises(ModelError):
            RoomTilesData.from_dict({"maps": [{"id": "house", "name": "House", "bounds": [0, 0, bad, 100]}]})


def test_vacuum_zone_for_the_vacuums_own_room():
    """A vacuum zone can link to one of its vacuum's own rooms that has no
    room ("<vacuum>#<id>" - the app's Google homes match them there)."""
    doc = _doc()
    doc["maps"][0]["zones"][0].update(area="vacuum.matic#1472772133", vacuum="vacuum.matic")
    data = RoomTilesData.from_dict(doc)
    assert data.maps[0].zones[0].area == "vacuum.matic#1472772133"
