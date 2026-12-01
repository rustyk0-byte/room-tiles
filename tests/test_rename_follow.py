"""Renamed in HA by the user: the short name follows (a hand-edited one
too - it sticks until the next rename in HA); other changes leave it."""

from datetime import timedelta

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import MockConfigEntry, async_fire_time_changed

from custom_components.room_tiles.const import DOMAIN
from custom_components.room_tiles.shortnames import suggest


@pytest.fixture
async def entry(hass: HomeAssistant):
    ar.async_get(hass).async_create("Pool")
    e = MockConfigEntry(domain=DOMAIN)
    e.add_to_hass(hass)
    assert await hass.config_entries.async_setup(e.entry_id)
    await hass.async_block_till_done()
    return e


def _short(entry, eid: str) -> str:
    return entry.runtime_data.data.catalog.get(eid).short_name


async def _settle(hass) -> None:
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=2))
    await hass.async_block_till_done()


async def _switch(hass, object_id: str, name: str, **kw) -> str:
    reg = er.async_get(hass)
    eid = reg.async_get_or_create("switch", "test", object_id, suggested_object_id=object_id, **kw).entity_id
    if "device_id" not in kw:  # (one on a device is in its device's area)
        reg.async_update_entity(eid, area_id="pool")
    hass.states.async_set(eid, "off", {"friendly_name": name})
    await hass.async_block_till_done()
    return eid


async def _hand_edit(hass, eid: str, short: str) -> None:
    await hass.services.async_call(DOMAIN, "set_short_name", {"entity": eid, "short_name": short}, blocking=True)


async def test_a_rename_in_ha_replaces_a_hand_edited_short_name(hass: HomeAssistant, entry) -> None:
    eid = await _switch(hass, "aux2", "Air Blower")
    await _hand_edit(hass, eid, "Bubbles")
    assert _short(entry, eid) == "Bubbles"
    # the user renames it in HA; the entity writes its new name
    er.async_get(hass).async_update_entity(eid, name="Spa Jets")
    hass.states.async_set(eid, "off", {"friendly_name": "Spa Jets"})
    await _settle(hass)
    assert _short(entry, eid) == suggest("Spa Jets")[0]


async def test_other_changes_keep_the_short_name(hass: HomeAssistant, entry) -> None:
    reg = er.async_get(hass)
    eid = await _switch(hass, "aux3", "Air Blower")
    await _hand_edit(hass, eid, "Bubbles")
    # a new entity id: followed, the short name stays
    reg.async_update_entity(eid, new_entity_id="switch.blower")
    await _settle(hass)
    assert _short(entry, "switch.blower") == "Bubbles"
    # the integration renames it (not the user): the short name stays
    reg.async_update_entity("switch.blower", original_name="Aux 3")
    await _settle(hass)
    assert _short(entry, "switch.blower") == "Bubbles"


async def test_a_device_renamed_by_the_user(hass: HomeAssistant, entry) -> None:
    devices = dr.async_get(hass)
    dev = devices.async_get_or_create(config_entry_id=entry.entry_id, identifiers={("test", "blower")}, name="Blower")
    devices.async_update_device(dev.id, area_id="pool")
    eid = await _switch(hass, "blower_power", "Blower", device_id=dev.id, has_entity_name=True)
    await _hand_edit(hass, eid, "Bubbles")
    devices.async_update_device(dev.id, name_by_user="Spa Jets")
    hass.states.async_set(eid, "off", {"friendly_name": "Spa Jets"})
    await _settle(hass)
    assert _short(entry, eid) == suggest("Spa Jets")[0]


async def test_an_area_renamed_in_ha(hass: HomeAssistant, entry) -> None:
    await hass.services.async_call(DOMAIN, "set_short_name", {"area": "pool", "short_name": "Swim"}, blocking=True)
    ar.async_get(hass).async_update("pool", name="Pool Deck")
    await hass.async_block_till_done()
    area = entry.runtime_data.data.area("pool")
    assert area.short_name == suggest("Pool Deck")[0]
