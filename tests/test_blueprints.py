"""The blueprints (blueprints/automation/room_tiles/) inside a test HA: each
one HA's blueprint check accepts, builds a working automation, and the
link one stays home-network-only and never runs on a GET."""

from __future__ import annotations

import json
import shutil
from pathlib import Path

import pytest
from homeassistant.components import webhook
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.setup import async_setup_component
from homeassistant.util import yaml as yaml_util
from homeassistant.util.aiohttp import MockRequest
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.room_tiles.const import DOMAIN

BLUEPRINTS = Path(__file__).resolve().parent.parent / "blueprints" / "automation" / "room_tiles"
FEATURES = 29212  # (a Matter vacuum's: clean_area among them)


def _all() -> list[Path]:
    return sorted(BLUEPRINTS.glob("*.yaml"))


@pytest.mark.parametrize("path", _all(), ids=lambda p: p.name)
def test_blueprint_is_valid(path: Path) -> None:
    from homeassistant.components.automation.config import AUTOMATION_BLUEPRINT_SCHEMA
    from homeassistant.components.blueprint import models

    bp = models.Blueprint(
        yaml_util.load_yaml(path), expected_domain="automation", path=path.name, schema=AUTOMATION_BLUEPRINT_SCHEMA
    )
    assert bp.metadata["source_url"].endswith(f"/blueprints/{path.name}")
    for trig in bp.data["triggers"]:
        if trig["trigger"] == "webhook":
            # home network only, never a GET (link previews, browsers)
            assert trig["local_only"] is True
            assert set(trig["allowed_methods"]) <= {"POST", "PUT"}


@pytest.fixture
async def robot(hass: HomeAssistant, tmp_path: Path):
    """Room Tiles with one robot vacuum (docked, clean_area) and both
    blueprints in HA's blueprint folder; returns what the vacuum was sent."""
    hass.config.config_dir = str(tmp_path)
    dest = tmp_path / "blueprints" / "automation" / "room_tiles"
    dest.mkdir(parents=True)
    for p in _all():
        shutil.copy(p, dest / p.name)

    e = MockConfigEntry(domain=DOMAIN)
    e.add_to_hass(hass)
    assert await hass.config_entries.async_setup(e.entry_id)
    await hass.async_block_till_done()

    sent: list = []

    async def record(call):
        sent.append((call.service, call.data.get("cleaning_area_id") or call.data.get("area_id")))

    for name in ("clean_area", "start", "pause", "return_to_base"):
        hass.services.async_register("vacuum", name, record)
    hass.states.async_set("vacuum.downstairs", "docked", {"supported_features": FEATURES})
    robot = {"id": "downstairs", "name": "Downstairs", "vacuum": "vacuum.downstairs", "preset": "vacuum"}
    await hass.services.async_call(DOMAIN, "set_robot", {"robot": robot}, blocking=True)
    await hass.async_block_till_done()
    return sent


def _queue(hass: HomeAssistant) -> tuple:
    a = hass.states.get("sensor.room_tiles_downstairs").attributes
    return a["current"], a["queue"]


async def _automation(hass: HomeAssistant, name: str, inputs: dict) -> None:
    assert await async_setup_component(
        hass,
        "automation",
        {"automation": {"use_blueprint": {"path": f"room_tiles/{name}", "input": inputs}}},
    )
    await hass.async_block_till_done()


async def test_vacuum_queue_takes_the_vacuum(hass: HomeAssistant, robot) -> None:
    await hass.services.async_call(
        DOMAIN, "vacuum_queue", {"vacuum": "vacuum.downstairs", "action": "add", "area": "kitchen"}, blocking=True
    )
    assert _queue(hass) == (None, ["kitchen"])
    with pytest.raises(ServiceValidationError):
        await hass.services.async_call(
            DOMAIN, "vacuum_queue", {"vacuum": "vacuum.other", "action": "add", "area": "kitchen"}, blocking=True
        )
    with pytest.raises(Exception):  # neither robot nor vacuum
        await hass.services.async_call(DOMAIN, "vacuum_queue", {"action": "start"}, blocking=True)


async def test_tag_blueprint(hass: HomeAssistant, robot) -> None:
    await async_setup_component(hass, "tag", {})
    await _automation(
        hass, "vacuum_tag.yaml", {"tag_id": "kitchen-tag", "vacuum": "vacuum.downstairs", "room": "kitchen"}
    )
    hass.bus.async_fire("tag_scanned", {"tag_id": "another-tag"})
    await hass.async_block_till_done()
    assert robot == []
    hass.bus.async_fire("tag_scanned", {"tag_id": "kitchen-tag"})
    await hass.async_block_till_done()
    assert robot == [("clean_area", ["kitchen"])]
    assert _queue(hass) == ("kitchen", [])


async def _call(hass: HomeAssistant, method: str, remote: str, body: bytes = b"", query: str = "", ctype: str = "") -> None:
    req = MockRequest(
        content=body,
        mock_source="test",
        method=method,
        headers={"Content-Type": ctype} if ctype else {},
        query_string=query,
        remote=remote,
    )
    await webhook.async_handle_webhook(hass, "test-link-id", req)
    await hass.async_block_till_done()


async def test_link_blueprint(hass: HomeAssistant, robot) -> None:
    await async_setup_component(hass, "webhook", {})
    await _automation(
        hass,
        "vacuum_link.yaml",
        {"webhook_id": "test-link-id", "vacuum": "vacuum.downstairs", "rooms": ["kitchen", "hall"], "start": False},
    )
    # from outside the home network, or a GET (a browser, a link preview): nothing
    await _call(hass, "POST", "203.0.113.9", query="room=kitchen")
    await _call(hass, "GET", "192.168.1.20", query="room=kitchen")
    # a room the link may not add, or none: nothing
    await _call(hass, "POST", "192.168.1.20", query="room=attic")
    await _call(hass, "POST", "192.168.1.20")
    assert _queue(hass) == (None, [])

    # the room in the address, in JSON, in a form
    await _call(hass, "POST", "192.168.1.20", query="room=kitchen")
    await _call(hass, "POST", "192.168.1.20", body=json.dumps({"room": "hall"}).encode(), ctype="application/json")
    assert _queue(hass) == (None, ["kitchen", "hall"])
    await _call(hass, "PUT", "192.168.1.20", body=b"room=kitchen", ctype="application/x-www-form-urlencoded")
    assert _queue(hass) == (None, ["hall", "kitchen"])  # (queued again: to the end)
    assert robot == []  # start: off
