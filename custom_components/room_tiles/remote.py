"""Remote control of a panel from the dashboard - a DEVELOPER BUILD ONLY
(const.DEV_BUILD: Room Tiles running from its source; a released install has
none of it - nothing is registered).

A panel built with ROOM_TILES_REMOTE=1 (firmware: remote_link.cpp - never a
release's) keeps one signed GET to REMOTE_URL open. Room Tiles answers 200
(signed like any answer, for an empty body) and then writes a line per touch
the dashboard sends ("<n> <ev> <x> <y> <mac>": ev d press, m move, u lift; k
every KEEPALIVE_S to say the link is alive), each signed with the panel's own
key and tied to that request (remote_line_signature) and numbered from 1 - so
nothing on the network can add, change, reorder or replay a touch. The panel
feeds them to its touchscreen's input, exactly as a finger would.

The screen comes the other way: while a dashboard watches (TYPE_WATCH), the
stream also says "s" (send the screen; "x": stop) and the panel POSTs what
changed to FRAME_URL, at most a few times a second (parse_frame: strips,
each JPEG - the panel's own encoder - or RGB565). Room Tiles keeps each panel's whole picture, makes a JPEG of it off
the event loop and sends it to the watching dashboards.

The dashboard (an admin) sends touches with TYPE_INPUT and sees which panels
are connected with TYPE_PANELS.
"""

from __future__ import annotations

import asyncio
import base64
import contextlib
import hashlib
import hmac
import logging
import io
import struct
import time
from collections.abc import Callable
from typing import Any

import voluptuous as vol
from aiohttp import web
from homeassistant.components import websocket_api
from homeassistant.const import EVENT_HOMEASSISTANT_STOP
from homeassistant.core import Event, HomeAssistant, callback

from .const import DOMAIN

_LOGGER = logging.getLogger(__name__)

REMOTE_URL = "/api/room_tiles/panel/remote"
FRAME_URL = "/api/room_tiles/panel/frame"
TYPE_PANELS = f"{DOMAIN}/remote_panels"
TYPE_INPUT = f"{DOMAIN}/remote_input"
TYPE_WATCH = f"{DOMAIN}/remote_watch"
FRAME_MAGIC = b"RTF2"
STRIP_RAW, STRIP_JPEG = 0, 1
FRAME_MAX_BYTES = 1280 * 800 * 2 + 65536  # (the biggest panel screen, RGB565, and its strips' headers)
JPEG_QUALITY = 80
KEEPALIVE_S = 15  # (the panel gives up on a link silent for 40 s)
QUEUE_MAX = 256  # (touches waiting for one panel)
EVENTS_MAX = 64  # (in one TYPE_INPUT)
COORD_MAX = 4095
EVENTS = ("d", "m", "u")
_HUB = f"{DOMAIN}_remote"


# MIRRORED: firmware/components/room_tiles/signing.cpp remote_line_ok - a change here must be made there too.
def remote_line_signature(key: bytes, request_sig: str, text: str) -> str:
    """One line of the input stream ("<n> <ev> <x> <y>"), signed with the
    panel's key and tied to the request that opened the stream (its sig)."""
    msg = f"RT2-REMOTE\n{request_sig.lower()}\n{text}"
    return hmac.new(key, msg.encode(), hashlib.sha256).hexdigest()


# MIRRORED: firmware/components/room_tiles/remote_screen.cpp send_ - a change here must be made there too.
def parse_frame(body: bytes) -> tuple[int, int, list[tuple[int, int, int, int, int, int, int]]]:
    """A panel's changed parts: "RTF2", the screen's width, height and the
    strips' count (uint16, little-endian), then each strip: x, y, w, h
    (uint16), its kind (uint8: STRIP_RAW - w * h RGB565 pixels, row by row -
    or STRIP_JPEG), its length (uint32) and its bytes. (w, h, [(x, y, w, h,
    kind, where its bytes start, length)]); ValueError: not one."""
    if len(body) < 10 or body[:4] != FRAME_MAGIC:
        raise ValueError("not a frame")
    w, h, count = struct.unpack_from("<HHH", body, 4)
    if not (0 < w <= 4096 and 0 < h <= 4096):
        raise ValueError("no size")
    at, rects = 10, []
    for _ in range(count):
        if at + 13 > len(body):
            raise ValueError("cut short")
        x, y, rw, rh, kind, size = struct.unpack_from("<HHHHBI", body, at)
        at += 13
        if rw == 0 or rh == 0 or x + rw > w or y + rh > h or at + size > len(body):
            raise ValueError("a strip off the screen")
        if kind not in (STRIP_RAW, STRIP_JPEG) or (kind == STRIP_RAW and size != rw * rh * 2):
            raise ValueError("not a strip")
        rects.append((x, y, rw, rh, kind, at, size))
        at += size
    if at != len(body):
        raise ValueError("more than its strips")
    return w, h, rects


def apply_frame(canvas: Any, body: bytes, rects: list[tuple[int, int, int, int, int, int, int]]) -> None:
    """The strips into the whole picture (a Pillow RGB image). In the
    executor. ValueError: a JPEG strip that isn't its strip's size."""
    from PIL import Image

    src = memoryview(body)  # (slices without copies)
    for x, y, rw, rh, kind, at, size in rects:
        if kind == STRIP_RAW:
            part = Image.frombuffer("RGB", (rw, rh), src[at:at + size], "raw", "BGR;16", 0, 1)
        else:
            part = Image.open(io.BytesIO(src[at:at + size])).convert("RGB")
            if part.size != (rw, rh):
                raise ValueError("a JPEG strip of another size")
        canvas.paste(part, (x, y))


def encode_picture(canvas: Any) -> tuple[str, str]:
    """The picture for a browser: (mime type, base64). In the executor."""
    out = io.BytesIO()
    canvas.save(out, "JPEG", quality=JPEG_QUALITY)
    return "image/jpeg", base64.b64encode(out.getvalue()).decode()


class _Screen:
    """A panel's whole picture, as its frames have drawn it."""

    def __init__(self, w: int, h: int) -> None:
        from PIL import Image

        self.w, self.h = w, h
        self.canvas = Image.new("RGB", (w, h))
        self.seq = 0
        self.pending: list[tuple[bytes, list[tuple[int, int, int, int, int, int, int]]]] = []
        self.working = False
        self.last: dict[str, Any] | None = None  # (the last picture sent)


def _apply_and_encode(screen: _Screen, frames: list[tuple[bytes, list[tuple[int, int, int, int, int, int, int]]]]) -> tuple[str, str]:
    """The frames into the picture, in order, then the picture. In the executor."""
    for body, rects in frames:
        try:
            apply_frame(screen.canvas, body, rects)
        except (ValueError, OSError) as err:  # (a strip Pillow can't read: the rest still drawn)
            _LOGGER.debug("Remote control: a frame not drawn (%s)", err)
    return encode_picture(screen.canvas)


class _Link:
    """One panel's open stream: the touches waiting for it."""

    def __init__(self) -> None:
        self.queue: asyncio.Queue[tuple[str, int, int] | None] = asyncio.Queue(QUEUE_MAX)
        self.since = time.time()

    def close(self) -> None:
        with contextlib.suppress(asyncio.QueueFull):
            self.queue.put_nowait(None)


class RemoteHub:
    """The panels connected for remote control, by device id."""

    def __init__(self) -> None:
        self.links: dict[str, _Link] = {}
        self.viewers: dict[str, set[Callable[[dict[str, Any]], None]]] = {}
        self.screens: dict[str, _Screen] = {}

    @callback
    def connect(self, device_id: str) -> _Link:
        """A panel's new stream - an older one of the same panel ends."""
        old = self.links.get(device_id)
        if old is not None:
            old.close()
        link = self.links[device_id] = _Link()
        if self.viewers.get(device_id):
            self._tell_panel(link, "s")  # (watched already: the screen, at once)
        self._tell(device_id, {"connected": True})
        return link

    @callback
    def closed(self, device_id: str, link: _Link) -> None:
        if self.links.get(device_id) is link:
            del self.links[device_id]
            self._tell(device_id, {"connected": False})

    @staticmethod
    def _tell_panel(link: _Link, ev: str) -> None:
        with contextlib.suppress(asyncio.QueueFull):
            link.queue.put_nowait((ev, 0, 0))

    @callback
    def _tell(self, device_id: str, msg: dict[str, Any]) -> None:
        for viewer in list(self.viewers.get(device_id, ())):
            viewer(msg)

    @callback
    def watch(self, device_id: str, viewer: Callable[[dict[str, Any]], None]) -> Callable[[], None]:
        """A dashboard watching a panel: told whether it's connected and sent
        its pictures; the panel sends its screen while anyone watches."""
        first = not self.viewers.get(device_id)
        self.viewers.setdefault(device_id, set()).add(viewer)
        viewer({"connected": device_id in self.links})
        screen = self.screens.get(device_id)
        if screen is not None and screen.last is not None:
            viewer(screen.last)
        link = self.links.get(device_id)
        if first and link is not None:
            self._tell_panel(link, "s")

        @callback
        def stop() -> None:
            viewers = self.viewers.get(device_id)
            if viewers is None:
                return
            viewers.discard(viewer)
            if not viewers:
                del self.viewers[device_id]
                link = self.links.get(device_id)
                if link is not None:
                    self._tell_panel(link, "x")

        return stop

    @callback
    def watched(self, device_id: str) -> bool:
        return bool(self.viewers.get(device_id))

    @callback
    def frame(self, hass: HomeAssistant, device_id: str, w: int, h: int, body: bytes,
              rects: list[tuple[int, int, int, int, int, int, int]]) -> None:
        """A panel's changed parts: into its picture (in order), then to the
        viewers - the newest picture, made once the one before is done."""
        screen = self.screens.get(device_id)
        if screen is None or (screen.w, screen.h) != (w, h):
            screen = self.screens[device_id] = _Screen(w, h)
        screen.pending.append((body, rects))
        if not screen.working:
            screen.working = True
            hass.async_create_task(self._send_picture(hass, device_id, screen))

    async def _send_picture(self, hass: HomeAssistant, device_id: str, screen: _Screen) -> None:
        try:
            while screen.pending:
                frames, screen.pending = screen.pending, []
                received = sum(len(body) for body, _ in frames)
                mime, data = await hass.async_add_executor_job(_apply_and_encode, screen, frames)
                screen.seq += 1
                screen.last = {"frame": data, "mime": mime, "w": screen.w, "h": screen.h, "seq": screen.seq, "bytes": received}
                self._tell(device_id, screen.last)
        finally:
            screen.working = False

    @callback
    def send(self, device_id: str, events: list[tuple[str, int, int]]) -> bool:
        """False: that panel isn't connected, or too much is waiting for it."""
        link = self.links.get(device_id)
        if link is None or link.queue.qsize() + len(events) > QUEUE_MAX - 1:
            return False
        for ev in events:
            link.queue.put_nowait(ev)
        return True

    @callback
    def close_all(self, _event: Event | None = None) -> None:
        for link in list(self.links.values()):
            link.close()


def hub(hass: HomeAssistant) -> RemoteHub:
    if _HUB not in hass.data:
        hass.data[_HUB] = RemoteHub()  # (one per HA run: the views stay)
        hass.bus.async_listen_once(EVENT_HOMEASSISTANT_STOP, hass.data[_HUB].close_all)
    return hass.data[_HUB]


def _view_class() -> type:
    from .panels import REPLAYS, _PanelRequest, answer_signature, signing_key

    class PanelRemoteView(_PanelRequest):
        """A panel's input stream (see the module doc)."""

        url = REMOTE_URL
        name = "api:room_tiles:panel:remote"

        async def get(self, request: web.Request) -> web.StreamResponse:
            found = self._panel(request)
            if isinstance(found, web.Response):
                return found
            _store, _panel, dev = found
            q = request.query
            sig = q.get("sig", "")
            # (each stream's request is good once: a copy of it can't take
            # the panel's stream away)
            if not REPLAYS.first_time(f"{request.path}|{sig}", time.time()):
                return self._signed(request, dev, web.Response(status=409, text="already done"))
            key = signing_key(dev, q.get("schema", ""))
            if key is None:
                return web.Response(status=403)
            hass: HomeAssistant = request.app["hass"]
            remote = hub(hass)
            resp = web.StreamResponse(status=200)
            resp.content_type = "text/plain"
            resp.headers["X-RT-Sig"] = answer_signature(key, sig, 200, b"")
            resp.headers["Cache-Control"] = "no-store"
            await resp.prepare(request)
            link = remote.connect(dev.device_id)
            _LOGGER.info("Remote control: %s connected", dev.name)
            n = 0
            try:
                while True:
                    try:
                        ev = await asyncio.wait_for(link.queue.get(), KEEPALIVE_S)
                    except TimeoutError:
                        ev = ("k", 0, 0)
                    if ev is None:
                        break
                    n += 1
                    text = f"{n} {ev[0]} {ev[1]} {ev[2]}"
                    await resp.write(f"{text} {remote_line_signature(key, sig, text)}\n".encode())
            except (ConnectionResetError, asyncio.CancelledError):
                pass
            finally:
                remote.closed(dev.device_id, link)
                _LOGGER.info("Remote control: %s disconnected", dev.name)
            return resp

    class PanelFrameView(_PanelRequest):
        """A panel's changed parts while it's watched (see the module doc)."""

        url = FRAME_URL
        name = "api:room_tiles:panel:frame"

        async def post(self, request: web.Request) -> web.Response:
            if request.content_length is None or request.content_length > FRAME_MAX_BYTES:
                return web.Response(status=413)
            raw = await request.read()
            found = self._panel(request, raw)
            if isinstance(found, web.Response):
                return found
            _store, _panel, dev = found
            try:
                w, h, rects = parse_frame(raw)
            except ValueError as err:
                return self._signed(request, dev, web.Response(status=400, text=str(err)))
            hass: HomeAssistant = request.app["hass"]
            remote = hub(hass)
            watched = remote.watched(dev.device_id)
            if watched:
                remote.frame(hass, dev.device_id, w, h, raw, rects)
            # (nobody watching - a lost "x": the panel stops)
            return self._signed(request, dev, web.json_response({"watched": watched}))

    return PanelRemoteView, PanelFrameView


@callback
def async_register(hass: HomeAssistant, store_of: Any) -> None:
    """The panels' stream and the dashboard's commands (DEV_BUILD only - the
    caller checks)."""
    for view in _view_class():
        hass.http.register_view(view(store_of))
    websocket_api.async_register_command(hass, ws_remote_panels)
    websocket_api.async_register_command(hass, ws_remote_input)
    websocket_api.async_register_command(hass, ws_remote_watch)


@websocket_api.require_admin
@websocket_api.websocket_command({vol.Required("type"): TYPE_PANELS})
@callback
def ws_remote_panels(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """The panels connected for remote control (device ids)."""
    connection.send_result(msg["id"], {"panels": sorted(hub(hass).links)})


@websocket_api.require_admin
@websocket_api.websocket_command(
    {
        vol.Required("type"): TYPE_INPUT,
        vol.Required("panel"): str,
        vol.Required("events"): vol.All(
            [vol.ExactSequence([vol.In(EVENTS), vol.All(int, vol.Range(0, COORD_MAX)), vol.All(int, vol.Range(0, COORD_MAX))])],
            vol.Length(min=1, max=EVENTS_MAX),
        ),
    }
)
@callback
def ws_remote_input(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """Touches for one panel: [[ev, x, y], ...] in the panel's own pixels."""
    events = [(e[0], e[1], e[2]) for e in msg["events"]]
    if not hub(hass).send(msg["panel"], events):
        connection.send_error(msg["id"], "not_connected", "That panel isn't connected for remote control")
        return
    connection.send_result(msg["id"], {"sent": len(events)})


@websocket_api.require_admin
@websocket_api.websocket_command({vol.Required("type"): TYPE_WATCH, vol.Required("panel"): str})
@callback
def ws_remote_watch(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """Watch a panel: {"connected": bool} as that changes, and each picture
    ({"frame": base64, "mime", "w", "h", "seq", "bytes": what the panel sent
    for it})."""

    @callback
    def send(event: dict[str, Any]) -> None:
        connection.send_message(websocket_api.event_message(msg["id"], event))

    connection.send_result(msg["id"])
    connection.subscriptions[msg["id"]] = hub(hass).watch(msg["panel"], send)
