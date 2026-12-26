"""A thermostat's new sensor learns from Home Assistant's history (sensor.py
ThermostatTimeSensor)."""

from datetime import timedelta

import pytest
from homeassistant.components.recorder import get_instance
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from test_thermostat_ha import HELPER
from test_thermostat_ha import _climate as climate
from test_thermostat_ha import _place as place
from test_thermostat_ha import _setup as setup


@pytest.fixture(autouse=True)
def auto_enable_custom_integrations(recorder_mock, enable_custom_integrations):
    """(conftest's, with HA's history on: that has to come before `hass`)"""
    yield


async def test_a_new_one_learns_from_history(hass: HomeAssistant, freezer) -> None:
    start = dt_util.utcnow().replace(microsecond=0) - timedelta(hours=10)
    freezer.move_to(start)
    await setup(hass)
    for run in range(3):
        for minute, action, temp in ((0, "idle", 74), (1, "cooling", 74), (11, "cooling", 73), (31, "cooling", 71), (41, "cooling", 70), (43, "idle", 70)):
            freezer.move_to(start + timedelta(hours=run + 1, minutes=minute))
            climate(hass, action, temp)
            await hass.async_block_till_done()
    await get_instance(hass).async_block_till_done()
    freezer.move_to(start + timedelta(hours=9))
    await place(hass)
    await hass.async_block_till_done(wait_background_tasks=True)
    assert hass.states.get(HELPER).attributes["runs"] == [["cooling", 4, 40, None]] * 3
