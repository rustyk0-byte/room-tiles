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
from custom_components.room_tiles.remote import REMOTE_URL, TYPE_INPUT, TYPE_PANELS, TYPE_WATCH, remote_line_signature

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


def _frame(w: int, h: int, strips: list[tuple]) -> bytes:
    """RTF2: (x, y, w, h, raw RGB565) or (x, y, w, h, raw, "jpeg") strips."""
    import io
    import struct

    from PIL import Image

    out = b"RTF2" + struct.pack("<HHH", w, h, len(strips))
    for x, y, rw, rh, px, *jpeg in strips:
        kind = 0
        if jpeg:
            buf = io.BytesIO()
            Image.frombuffer("RGB", (rw, rh), px, "raw", "BGR;16", 0, 1).save(buf, "JPEG", quality=90)
            px, kind = buf.getvalue(), 1
        out += struct.pack("<HHHHBI", x, y, rw, rh, kind, len(px)) + px
    return out


def _pixels(canvas, x, y):
    return canvas.getpixel((x, y))


def test_a_frame_is_read_strip_by_strip():
    from PIL import Image

    from custom_components.room_tiles.remote import apply_frame, parse_frame

    red, blue, green = b"\x00\xf8", b"\x1f\x00", b"\xe0\x07"
    body = _frame(48, 48, [(16, 0, 16, 16, red * 256), (0, 32, 48, 16, blue * 768, "jpeg"), (0, 16, 16, 16, green * 256)])
    w, h, rects = parse_frame(body)
    assert (w, h) == (48, 48) and [r[:5] for r in rects] == [(16, 0, 16, 16, 0), (0, 32, 48, 16, 1), (0, 16, 16, 16, 0)]
    canvas = Image.new("RGB", (w, h))
    apply_frame(canvas, body, rects)
    assert _pixels(canvas, 24, 8) == (255, 0, 0)
    assert _pixels(canvas, 8, 8) == (0, 0, 0)  # (not sent: as it was)
    assert _pixels(canvas, 8, 24) == (0, 255, 0)
    assert all(abs(a - b) < 8 for a, b in zip(_pixels(canvas, 24, 40), (0, 0, 255)))  # (the JPEG strip)
    for bad in (
        b"",
        b"RTF1" + body[4:],
        body[:-1],
        body + b"\x00",
        _frame(48, 48, [(40, 0, 16, 1, red * 16)]),  # (off the screen)
        _frame(48, 48, [(0, 0, 0, 1, b"")]),
        _frame(0, 3, []),
        _frame(48, 48, [(0, 0, 2, 1, red * 3)]),  # (raw: not its size)
        body[:10] + body[10:18] + b"\x07" + body[19:],  # (no such kind)
    ):
        with pytest.raises(ValueError):
            parse_frame(bad)
    # a JPEG strip of another size than it says: not drawn
    import io
    import struct

    buf = io.BytesIO()
    Image.new("RGB", (8, 8)).save(buf, "JPEG")
    odd = b"RTF2" + struct.pack("<HHH", 48, 48, 1) + struct.pack("<HHHHBI", 0, 0, 16, 16, 1, len(buf.getvalue())) + buf.getvalue()
    with pytest.raises(ValueError):
        apply_frame(canvas, odd, parse_frame(odd)[2])


def test_the_picture_has_the_panels_colors():
    import base64
    import io

    from PIL import Image

    from custom_components.room_tiles.remote import apply_frame, encode_picture, parse_frame
    from custom_components.room_tiles.screenshots import rgb565_to_png

    # four 16 x 16 blocks (a JPEG keeps flat color; checked away from the edges)
    w, h = 32, 32
    colors = [b"\x00\xf8", b"\xe0\x07", b"\x1f\x00", b"\x55\xad"]
    fb = b"".join(colors[(y // 16) * 2 + x // 16] for y in range(h) for x in range(w))
    want = Image.open(io.BytesIO(rgb565_to_png(fb, w, h))).convert("RGB")
    canvas = Image.new("RGB", (w, h))
    body = _frame(w, h, [(0, 0, w, h, fb)])
    apply_frame(canvas, body, parse_frame(body)[2])
    assert canvas.tobytes() == want.tobytes()  # (raw strips: exactly the panel's)
    mime, data = encode_picture(canvas)
    got = Image.open(io.BytesIO(base64.b64decode(data))).convert("RGB")
    assert mime == "image/jpeg" and got.size == (w, h)
    for at in ((8, 8), (24, 8), (8, 24), (24, 24)):
        assert all(abs(a - b) < 10 for a, b in zip(got.getpixel(at), want.getpixel(at))), at


async def test_a_watched_panel_sends_its_screen(hass: HomeAssistant, hass_client_no_auth, hass_ws_client, monkeypatch) -> None:
    import base64
    import io

    from PIL import Image

    from custom_components.room_tiles.remote import FRAME_URL

    monkeypatch.setattr(remote, "KEEPALIVE_S", 30)
    device_id = await _setup(hass)
    client = await hass_client_no_auth()
    ws = await hass_ws_client(hass)
    now = int(time.time()) + 100
    q = signed("GET", REMOTE_URL, now)
    r = await client.get(REMOTE_URL, params=q)
    assert r.status == 200

    async def line() -> str:
        text, mac = (await asyncio.wait_for(r.content.readline(), 5)).decode().rstrip("\n").rsplit(" ", 1)
        assert mac == remote_line_signature(KEY, q["sig"], text)
        return text

    # nobody watching: a frame is taken for nothing, and the panel told so
    body = _frame(32, 32, [(0, 0, 32, 32, b"\x00\xf8" * 1024)])
    p = signed("POST", FRAME_URL, now + 1, body)
    resp = await client.post(FRAME_URL, params=p, data=body)
    assert resp.status == 200 and await resp.json() == {"watched": False}
    assert resp.headers["X-RT-Sig"] == answer_signature(KEY, p["sig"], 200, await resp.read())
    # a dashboard watches: the panel's told to send its screen
    await ws.send_json({"id": 1, "type": TYPE_WATCH, "panel": device_id})
    assert (await ws.receive_json())["success"]
    assert (await ws.receive_json())["event"] == {"connected": True}
    assert await line() == "1 s 0 0"
    resp = await client.post(FRAME_URL, params=signed("POST", FRAME_URL, now + 2, body), data=body)
    assert await resp.json() == {"watched": True}
    ev = (await ws.receive_json())["event"]
    assert (ev["w"], ev["h"], ev["seq"], ev["bytes"], ev["mime"]) == (32, 32, 1, len(body), "image/jpeg")
    pic = Image.open(io.BytesIO(base64.b64decode(ev["frame"]))).convert("RGB")
    assert all(abs(a - b) < 8 for a, b in zip(pic.getpixel((8, 8)), (255, 0, 0)))
    # a changed part: the whole picture again, with it
    part = _frame(32, 32, [(0, 16, 32, 16, b"\x1f\x00" * 512)])
    await client.post(FRAME_URL, params=signed("POST", FRAME_URL, now + 3, part), data=part)
    ev = (await ws.receive_json())["event"]
    pic = Image.open(io.BytesIO(base64.b64decode(ev["frame"]))).convert("RGB")
    assert ev["seq"] == 2 and pic.getpixel((16, 4))[0] > 240 and pic.getpixel((16, 28))[2] > 240
    # a JPEG strip (the panels' own encoder)
    part = _frame(32, 32, [(0, 0, 32, 16, b"\xe0\x07" * 512, "jpeg")])
    await client.post(FRAME_URL, params=signed("POST", FRAME_URL, now + 30, part), data=part)
    ev = (await ws.receive_json())["event"]
    pic = Image.open(io.BytesIO(base64.b64decode(ev["frame"]))).convert("RGB")
    assert ev["seq"] == 3 and pic.getpixel((16, 4))[1] > 240 and pic.getpixel((16, 28))[2] > 240
    # a frame that isn't one
    bad = body[:-2]
    assert (await client.post(FRAME_URL, params=signed("POST", FRAME_URL, now + 4, bad), data=bad)).status == 400
    # the panel's link goes: the dashboard's told; back: told, and asked again
    r.close()
    await hass.async_block_till_done()
    for _ in range(50):
        if device_id not in remote.hub(hass).links:
            break
        await asyncio.sleep(0.05)
    assert (await ws.receive_json())["event"] == {"connected": False}
    q = signed("GET", REMOTE_URL, now + 5)
    r = await client.get(REMOTE_URL, params=q)
    assert (await ws.receive_json())["event"] == {"connected": True}
    assert await line() == "1 s 0 0"
    # a second dashboard gets the last picture at once
    ws2 = await hass_ws_client(hass)
    await ws2.send_json({"id": 1, "type": TYPE_WATCH, "panel": device_id})
    assert (await ws2.receive_json())["success"]
    assert (await ws2.receive_json())["event"] == {"connected": True}
    assert (await ws2.receive_json())["event"]["seq"] == 3
    # the last one stops watching: the panel's told to stop
    await ws.send_json({"id": 2, "type": "unsubscribe_events", "subscription": 1})
    assert (await ws.receive_json())["success"]
    await ws2.send_json({"id": 2, "type": "unsubscribe_events", "subscription": 1})
    assert (await ws2.receive_json())["success"]
    assert await line() == "2 x 0 0"
    r.close()
