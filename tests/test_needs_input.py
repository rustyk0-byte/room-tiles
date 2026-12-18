"""A script on a tile that's edited to need an input (one tap can't run
it): its tiles say "Needs input", the panels' picker leaves it out - and all
comes back when the input is optional again."""

from unittest.mock import patch

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar
from homeassistant.setup import async_setup_component
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.room_tiles import panels
from custom_components.room_tiles.const import DOMAIN

PLAIN = {"script": {"pool_party": {"alias": "Pool Party", "sequence": []}}}
WITH_INPUT = {"script": {"pool_party": {"alias": "Pool Party", "fields": {"song": {"required": True}}, "sequence": []}}}


@pytest.fixture
async def entry(hass: HomeAssistant):
    ar.async_get(hass).async_create("Pool")
    assert await async_setup_component(hass, "script", PLAIN)
    e = MockConfigEntry(domain=DOMAIN)
    e.add_to_hass(hass)
    assert await hass.config_entries.async_setup(e.entry_id)
    await hass.async_block_till_done()
    await hass.services.async_call(DOMAIN, "catalog_add", {"entity": "script.pool_party"}, blocking=True)
    await hass.async_block_till_done()
    return e


async def _reload(hass: HomeAssistant, config: dict) -> None:
    with patch("homeassistant.config.load_yaml_config_file", return_value=config):
        await hass.services.async_call("script", "reload", blocking=True)
    await hass.async_block_till_done()


async def test_edited_to_need_an_input_and_back(hass: HomeAssistant, entry) -> None:
    store = entry.runtime_data
    assert store.needs_input == []
    assert "script.pool_party" in [c["entity"] for c in panels.picker_extras(hass, store.data)[0]]

    await _reload(hass, WITH_INPUT)
    assert store.needs_input == ["script.pool_party"]
    assert store.payload()["needs_input"] == ["script.pool_party"]
    assert "script.pool_party" not in [c["entity"] for c in panels.picker_extras(hass, store.data)[0]]

    await _reload(hass, PLAIN)
    assert store.needs_input == []


async def test_renamed_script_still_needs_its_input(hass: HomeAssistant, entry) -> None:
    """A script's action keeps its unique id when the entity id is renamed."""
    from homeassistant.helpers import entity_registry as er

    from custom_components.room_tiles.defaults import needs_inputs

    er.async_get(hass).async_update_entity("script.pool_party", new_entity_id="script.party_time")
    await hass.async_block_till_done()
    assert not needs_inputs(hass, "script.party_time")
    await _reload(hass, WITH_INPUT)
    assert needs_inputs(hass, "script.party_time")
    assert not needs_inputs(hass, "script.no_such_script")
    assert not needs_inputs(hass, "light.pool")
