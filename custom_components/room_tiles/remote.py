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

The dashboard (an admin) sends touches with TYPE_INPUT and sees which panels
are connected with TYPE_PANELS.
"""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
import hmac
import logging
import time
from typing import Any

import voluptuous as vol
from aiohttp import web
from homeassistant.components import websocket_api
from homeassistant.const import EVENT_HOMEASSISTANT_STOP
from homeassistant.core import Event, HomeAssistant, callback

from .const import DOMAIN

_LOGGER = logging.getLogger(__name__)

REMOTE_URL = "/api/room_tiles/panel/remote"
TYPE_PANELS = f"{DOMAIN}/remote_panels"
TYPE_INPUT = f"{DOMAIN}/remote_input"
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

    @callback
    def connect(self, device_id: str) -> _Link:
        """A panel's new stream - an older one of the same panel ends."""
        old = self.links.get(device_id)
        if old is not None:
            old.close()
        link = self.links[device_id] = _Link()
        return link

    @callback
    def closed(self, device_id: str, link: _Link) -> None:
        if self.links.get(device_id) is link:
            del self.links[device_id]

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
        hass.data[_HUB] = RemoteHub()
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

    return PanelRemoteView


@callback
def async_register(hass: HomeAssistant, store_of: Any) -> None:
    """The panels' stream and the dashboard's commands (DEV_BUILD only - the
    caller checks)."""
    hass.http.register_view(_view_class()(store_of))
    websocket_api.async_register_command(hass, ws_remote_panels)
    websocket_api.async_register_command(hass, ws_remote_input)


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
