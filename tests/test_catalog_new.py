"""New HA entities join the catalog by themselves (defaults.catalog_new), so
a panel's tile picker - which offers only the catalog - has them right away."""

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.room_tiles.const import DOMAIN


@pytest.fixture
async def entry(hass: HomeAssistant):
    areas = ar.async_get(hass)
    areas.async_create("Pool")
    areas.async_create("Attic")
    e = MockConfigEntry(domain=DOMAIN)
    e.add_to_hass(hass)
    assert await hass.config_entries.async_setup(e.entry_id)
    await hass.async_block_till_done()
    return e


def _data(entry):
    return entry.runtime_data.data


def _hide(entry, area_id: str) -> None:
    next(a for a in _data(entry).areas if a.id == area_id).hidden = True


async def _new(hass, object_id: str, name: str, area: str | None = "pool", state: bool = True, **kw) -> str:
    """A switch HA adds now (registry first, its state after - as HA does)."""
    reg = er.async_get(hass)
    eid = reg.async_get_or_create("switch", "test", object_id, suggested_object_id=object_id, **kw).entity_id
    if area:
        reg.async_update_entity(eid, area_id=area)
    await hass.async_block_till_done()
    if state:
        hass.states.async_set(eid, "off", {"friendly_name": name})
        await hass.async_block_till_done()
    return eid


async def test_a_new_entity_joins_the_catalog(hass: HomeAssistant, entry) -> None:
    eid = await _new(hass, "aux2", "Air Blower")
    c = _data(entry).catalog.get(eid)
    assert c is not None and c.kind == "switch" and c.short_name == "Air Blower"
    assert c.auto and not c.review  # (it fits: nothing to review)


async def test_a_shortened_name_waits_for_review(hass: HomeAssistant, entry) -> None:
    eid = await _new(hass, "aux3", "Backyard Irrigation Pump Controller")
    c = _data(entry).catalog.get(eid)
    assert c is not None and c.review and len(c.short_name) <= 15


async def test_it_waits_for_its_state(hass: HomeAssistant, entry) -> None:
    eid = await _new(hass, "aux4", "Water Feature", state=False)
    assert _data(entry).catalog.get(eid) is None
    hass.states.async_set(eid, "off", {"friendly_name": "Water Feature"})
    await hass.async_block_till_done()
    assert _data(entry).catalog.get(eid) is not None


async def test_not_in_a_hidden_area_nor_without_one(hass: HomeAssistant, entry) -> None:
    _hide(entry, "attic")
    hidden = await _new(hass, "fan_attic", "Attic Fan", area="attic")
    nowhere = await _new(hass, "loose", "Loose Switch", area=None)
    assert _data(entry).catalog.get(hidden) is None
    assert _data(entry).catalog.get(nowhere) is None


async def test_not_a_settings_entity(hass: HomeAssistant, entry) -> None:
    eid = await _new(hass, "child_lock", "Child Lock", entity_category=er.EntityCategory.CONFIG)
    assert _data(entry).catalog.get(eid) is None


async def test_enabled_later_then_removed_stays_out(hass: HomeAssistant, entry) -> None:
    reg = er.async_get(hass)
    eid = await _new(hass, "aux5", "Spa Blower", state=False, disabled_by=er.RegistryEntryDisabler.INTEGRATION)
    assert _data(entry).catalog.get(eid) is None
    # enabled in HA: its integration adds its state a little later
    reg.async_update_entity(eid, disabled_by=None)
    await hass.async_block_till_done()
    hass.states.async_set(eid, "off", {"friendly_name": "Spa Blower"})
    await hass.async_block_till_done()
    assert _data(entry).catalog.get(eid) is not None

    # the user takes it out of the catalog: disabling and enabling again doesn't bring it back
    await hass.services.async_call(DOMAIN, "catalog_remove", {"entity": eid}, blocking=True)
    reg.async_update_entity(eid, disabled_by=er.RegistryEntryDisabler.USER)
    await hass.async_block_till_done()
    reg.async_update_entity(eid, disabled_by=None)
    await hass.async_block_till_done()
    assert _data(entry).catalog.get(eid) is None


async def test_a_device_moved_into_an_area(hass: HomeAssistant, entry) -> None:
    devices = dr.async_get(hass)
    dev = devices.async_get_or_create(config_entry_id=entry.entry_id, identifiers={("test", "blower")}, name="Blower")
    eid = await _new(hass, "blower", "Blower", area=None, device_id=dev.id)
    assert _data(entry).catalog.get(eid) is None
    devices.async_update_device(dev.id, area_id="pool")
    await hass.async_block_till_done()
    assert _data(entry).catalog.get(eid) is not None


async def test_new_scenes_and_scripts_too(hass: HomeAssistant, entry) -> None:
    from homeassistant.setup import async_setup_component

    reg = er.async_get(hass)
    assert await async_setup_component(
        hass,
        "script",
        {
            "script": {
                "pool_party": {"alias": "Pool Party", "sequence": []},
                # a required input: can't run from one tap, so never a tile
                "pool_temp": {"alias": "Pool Temp", "fields": {"temp": {"required": True}}, "sequence": []},
            }
        },
    )
    await hass.async_block_till_done()
    for eid in ("script.pool_party", "script.pool_temp"):
        reg.async_update_entity(eid, area_id="pool")
    scene = reg.async_get_or_create("scene", "test", "evening", suggested_object_id="pool_evening").entity_id
    reg.async_update_entity(scene, area_id="pool")
    hass.states.async_set(scene, "unknown", {"friendly_name": "Pool Evening"})
    await hass.async_block_till_done()
    cat = _data(entry).catalog
    assert cat.get("script.pool_party").kind == "script"
    assert cat.get(scene).kind == "scene"
    assert cat.get("script.pool_temp") is None
