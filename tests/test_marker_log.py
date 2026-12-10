"""Changes to maps and markers are logged (store.py _log_marker_change)."""

import logging
from types import SimpleNamespace

from custom_components.room_tiles.model import RoomTilesData
from custom_components.room_tiles.store import RoomTilesStore, big_drop, marker_counts


def _data(maps: dict[str, int]) -> RoomTilesData:
    return RoomTilesData.from_dict(
        {
            "maps": [{"id": m, "name": m, "bounds": [0, 0, 100, 100]} for m in maps],
            "markers": [
                {"id": f"{m}{i}", "map": m, "entity": f"light.l{i}", "x": i, "y": i}
                for m, n in maps.items()
                for i in range(n)
            ],
        }
    )


def test_counts_and_big_drop():
    assert marker_counts(_data({"home": 3, "yard": 0})) == {"home": 3, "yard": 0}
    assert big_drop(58, 0) and big_drop(10, 5) and big_drop(3, 0)
    assert not big_drop(10, 6) and not big_drop(2, 0) and not big_drop(4, 5)


def test_logged_with_why(caplog):
    store = SimpleNamespace(data=_data({"home": 6}))
    store._marker_counts = marker_counts(store.data)
    caplog.set_level(logging.INFO, logger="custom_components.room_tiles.store")

    store.data = _data({"home": 7})
    RoomTilesStore._log_marker_change(store, "add_marker")
    assert caplog.records[-1].levelno == logging.INFO
    assert caplog.records[-1].getMessage() == "Maps changed (add_marker): home: 6 -> 7 markers"

    store.data = _data({"home": 0, "up": 0})
    RoomTilesStore._log_marker_change(store, None)
    assert caplog.records[-1].levelno == logging.WARNING
    assert caplog.records[-1].getMessage() == "Maps changed (Room Tiles' own rules): home: 7 -> 0 markers; map added: up"

    n = len(caplog.records)
    RoomTilesStore._log_marker_change(store, "set_area")  # (nothing changed: nothing logged)
    assert len(caplog.records) == n
