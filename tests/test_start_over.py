"""Starting the maps over (room_tiles.regenerate_maps), inside a test HA."""

import pytest
from homeassistant.core import Context, HomeAssistant
from homeassistant.exceptions import Unauthorized
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import floor_registry as fr
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.room_tiles import map_backups
from custom_components.room_tiles.const import DOMAIN


@pytest.fixture
async def entry(hass: HomeAssistant):
    floors = fr.async_get(hass)
    ground = floors.async_create("Ground", level=0).floor_id
    upstairs = floors.async_create("Upstairs", level=1).floor_id
    areas = ar.async_get(hass)
    areas.async_create("Kitchen", floor_id=ground)
    areas.async_create("Living Room", floor_id=ground)
    areas.async_create("Bedroom", floor_id=upstairs)
    areas.async_create("Garage")
    e = MockConfigEntry(domain=DOMAIN)
    e.add_to_hass(hass)
    assert await hass.config_entries.async_setup(e.entry_id)
    await hass.async_block_till_done()
    return e


async def _call(hass, service, response=False, context=None, **data):
    return await hass.services.async_call(
        DOMAIN, service, data, blocking=True, return_response=response, context=context
    )


def _data(entry):
    return entry.runtime_data.data


def _floor_map(entry, name: str):
    return next(m for m in _data(entry).maps if m.name == name)


def _saved(entry, map_id: str) -> dict:
    """The map's drawing and markers, as a backup holds them."""
    b = map_backups.snapshot(_data(entry), map_id)
    return {"drawing": b["drawing"], "markers": b["markers"]}


async def _draw_by_hand(hass, entry, map_id: str) -> None:
    await _call(hass, "set_map", map=map_id, walls=[[0, 0, 50, 0]], zones=[], bounds=[0, 0, 60, 40])
    layer = _data(entry).map(map_id).layers[0].id
    await _call(hass, "set_markers", map=map_id, markers=[{"entity": "light.porch", "x": 10, "y": 5, "layer": layer}])


async def test_start_over_then_restore(hass: HomeAssistant, entry) -> None:
    ground = _floor_map(entry, "Ground").id
    await _draw_by_hand(hass, entry, ground)
    assert not _data(entry).map(ground).generated
    drawn = _saved(entry, ground)

    out = await _call(hass, "regenerate_maps", response=True)
    redone = {r["map"]: r["backup"] for r in out["maps"]}
    assert ground in redone and out["new"] == []

    m = _data(entry).map(ground)
    assert m.generated and m.name == "Ground"
    assert sorted(z.name for z in m.zones) == ["Kitchen", "Living Room"]
    assert m.walls and m.openings
    assert not any(mk.entity == "light.porch" for mk in _data(entry).markers)

    # the backup says why it was made, and Restore gives the drawing back exactly
    summary = next(b for b in (await _call(hass, "map_backups", response=True, map=ground))["backups"]
                   if b["id"] == redone[ground])
    assert summary["auto"] and summary["reason"] == "start_over"
    await _call(hass, "restore_map_backup", response=True, backup=redone[ground])
    assert _saved(entry, ground) == drawn


async def test_floorless_maps_stay(hass: HomeAssistant, entry) -> None:
    yard = (await _call(hass, "add_map", response=True, name="Yard"))["map"]
    await _draw_by_hand(hass, entry, yard)
    before = _saved(entry, yard)
    out = await _call(hass, "regenerate_maps", response=True)
    assert yard not in {r["map"] for r in out["maps"]}
    assert _saved(entry, yard) == before
    # the floorless area goes on the starter "Other" map
    other = _data(entry).map("other")
    assert other is not None and [z.name for z in other.zones] == ["Garage"]


async def test_new_floor_gets_a_map(hass: HomeAssistant, entry) -> None:
    await _call(hass, "set_settings", auto_add_areas=True)
    basement = fr.async_get(hass).async_create("Basement", level=-1).floor_id
    ar.async_get(hass).async_create("Workshop", floor_id=basement)
    await hass.async_block_till_done()
    assert not any(m.ha_floor == basement for m in _data(entry).maps)
    out = await _call(hass, "regenerate_maps", response=True)
    assert len(out["new"]) == 1
    new = _data(entry).map(out["new"][0])
    assert new.ha_floor == basement and new.generated and [z.name for z in new.zones] == ["Workshop"]
    # a new map has nothing to back up
    assert new.id not in {r["map"] for r in out["maps"]}


async def test_only_some_maps(hass: HomeAssistant, entry) -> None:
    ground = _floor_map(entry, "Ground").id
    upstairs = _floor_map(entry, "Upstairs").id
    await _draw_by_hand(hass, entry, ground)
    await _draw_by_hand(hass, entry, upstairs)
    kept = _saved(entry, ground)
    out = await _call(hass, "regenerate_maps", response=True, maps=[upstairs])
    assert [r["map"] for r in out["maps"]] == [upstairs]
    assert _saved(entry, ground) == kept
    assert _data(entry).map(upstairs).generated


async def test_admins_only(hass: HomeAssistant, entry, hass_read_only_user) -> None:
    with pytest.raises(Unauthorized):
        await _call(hass, "regenerate_maps", response=True, context=Context(user_id=hass_read_only_user.id))
