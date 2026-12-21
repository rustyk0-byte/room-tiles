"""Remote control of a panel (remote.py - developer builds only)."""

from __future__ import annotations

import asyncio
import time

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.room_tiles import remote
from custom_components.room_tiles.const import DOMAIN
from custom_components.room_tiles.panels import answer_signature
from custom_components.room_tiles.remote import REMOTE_URL, TYPE_INPUT, TYPE_PANELS, remote_line_signature

from test_panels import KEY, signed


@pytest.fixture(autouse=True)
def _started_long_ago(monkeypatch):
    from custom_components.room_tiles import panels as p

    monkeypatch.setattr(p, "STARTED", 0)


async def _setup(hass: HomeAssistant) -> str:
    esp = MockConfigEntry(domain="esphome", data={"device_name": "panel-1"})
    esp.add_to_hass(hass)
    dev = dr.async_get(hass).async_get_or_create(
        config_entry_id=esp.entry_id,
        connections={(dr.CONNECTION_NETWORK_MAC, "aa:bb:cc:dd:ee:01")},
        manufacturer="room-tiles",
        model="panel",
        name="Hall panel",
    )
    e = MockConfigEntry(domain=DOMAIN)
    e.add_to_hass(hass)
    assert await hass.config_entries.async_setup(e.entry_id)
    await hass.async_block_till_done()
    e.runtime_data.panel_keys[dev.id] = KEY.hex()
    return dev.id


def test_a_line_is_signed_for_its_stream():
    a = remote_line_signature(KEY, "ab" * 32, "1 d 10 20")
    assert a == remote_line_signature(KEY, ("ab" * 32).upper(), "1 d 10 20")
    assert a != remote_line_signature(KEY, "cd" * 32, "1 d 10 20")  # (another stream)
    assert a != remote_line_signature(KEY, "ab" * 32, "2 d 10 20")  # (another place in it)
    assert a != remote_line_signature(KEY, "ab" * 32, "1 d 10 21")
    assert a != remote_line_signature(b"x" * 32, "ab" * 32, "1 d 10 20")


async def test_the_dashboards_touches_reach_the_panel(hass: HomeAssistant, hass_client_no_auth, hass_ws_client, monkeypatch) -> None:
    monkeypatch.setattr(remote, "KEEPALIVE_S", 0.2)
    device_id = await _setup(hass)
    client = await hass_client_no_auth()
    ws = await hass_ws_client(hass)
    q = signed("GET", REMOTE_URL, int(time.time()) + 70)
    r = await client.get(REMOTE_URL, params=q)
    assert r.status == 200
    # (the answer is HA's: signed for this request)
    assert r.headers["X-RT-Sig"] == answer_signature(KEY, q["sig"], 200, b"")
    await ws.send_json({"id": 1, "type": TYPE_PANELS})
    assert (await ws.receive_json())["result"] == {"panels": [device_id]}
    await ws.send_json({"id": 2, "type": TYPE_INPUT, "panel": device_id, "events": [["d", 10, 20], ["m", 12, 20], ["u", 12, 20]]})
    assert (await ws.receive_json())["result"] == {"sent": 3}
    lines = [(await asyncio.wait_for(r.content.readline(), 5)).decode().rstrip("\n") for _ in range(4)]
    texts = []
    for line in lines:
        text, mac = line.rsplit(" ", 1)
        assert mac == remote_line_signature(KEY, q["sig"], text)
        texts.append(text)
    assert texts == ["1 d 10 20", "2 m 12 20", "3 u 12 20", "4 k 0 0"]  # (then: alive, nothing to send)
    # a second stream from the panel takes over; the first one ends
    q2 = signed("GET", REMOTE_URL, int(time.time()) + 71)
    r2 = await client.get(REMOTE_URL, params=q2)
    assert r2.status == 200
    assert await asyncio.wait_for(r.content.read(), 5) == b""
    await ws.send_json({"id": 3, "type": TYPE_INPUT, "panel": device_id, "events": [["d", 1, 2]]})
    assert (await ws.receive_json())["success"]
    text, mac = (await asyncio.wait_for(r2.content.readline(), 5)).decode().rstrip("\n").rsplit(" ", 1)
    assert text == "1 d 1 2" and mac == remote_line_signature(KEY, q2["sig"], text)
    r2.close()
    r.close()


async def test_a_copied_stream_request_is_refused(hass: HomeAssistant, hass_client_no_auth) -> None:
    await _setup(hass)
    client = await hass_client_no_auth()
    q = signed("GET", REMOTE_URL, int(time.time()) + 80)
    r = await client.get(REMOTE_URL, params=q)
    assert r.status == 200
    assert (await client.get(REMOTE_URL, params=q)).status == 409
    assert (await client.get(REMOTE_URL, params=signed("GET", REMOTE_URL, int(time.time()) + 81, key=b"x" * 32))).status == 403
    r.close()


async def test_touches_for_a_panel_not_connected(hass: HomeAssistant, hass_ws_client) -> None:
    device_id = await _setup(hass)
    ws = await hass_ws_client(hass)
    await ws.send_json({"id": 1, "type": TYPE_INPUT, "panel": device_id, "events": [["d", 1, 2]]})
    msg = await ws.receive_json()
    assert not msg["success"] and msg["error"]["code"] == "not_connected"
    for i, bad in enumerate(([], [["x", 1, 2]], [["d", -1, 2]], [["d", 1, 5000]], [["d", 1]], [["d", 1, 2]] * 65)):
        await ws.send_json({"id": 2 + i, "type": TYPE_INPUT, "panel": device_id, "events": bad})
        msg = await ws.receive_json()
        assert not msg["success"] and msg["error"]["code"] == "invalid_format", bad


async def test_a_release_install_has_none_of_it(hass: HomeAssistant, hass_client_no_auth, hass_ws_client, monkeypatch) -> None:
    import custom_components.room_tiles as rt

    monkeypatch.setattr(rt, "DEV_BUILD", False)
    await _setup(hass)
    client = await hass_client_no_auth()
    assert (await client.get(REMOTE_URL, params=signed("GET", REMOTE_URL, int(time.time()) + 90))).status == 404
    ws = await hass_ws_client(hass)
    await ws.send_json({"id": 1, "type": TYPE_PANELS})
    msg = await ws.receive_json()
    assert not msg["success"] and msg["error"]["code"] == "unknown_command"
