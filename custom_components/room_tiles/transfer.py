"""The whole setup as one file, for the dashboard's Back up and restore: a
download (a zip: room_tiles.json - the setup with its storage version and
the home it's from, home_tag - and photos/<file>, each photo's picture) and an upload that replaces the setup
with one (services.py replace_setup: the current one is saved to
room_tiles_backups/ first). The same file the apps' own homes make and read
(frontend/src/data/local-shared.ts exportFile / importFile), so a setup moves
between Home Assistant and an app.

An uploaded file is untrusted: its size is checked before it's read, a zip's
entries before they're unpacked; only the pictures its photos have are taken,
by their own names (never a path from the file). Admins only.
"""

from __future__ import annotations

import hashlib
import io
import json
import logging
import zipfile
from typing import Any

from aiohttp import web

from homeassistant.components.http import HomeAssistantView
from homeassistant.core import HomeAssistant

_LOGGER = logging.getLogger(__name__)

EXPORT_URL = "/api/room_tiles/export"
IMPORT_URL = "/api/room_tiles/import"
# MIRRORED: frontend/src/data/local-shared.ts EXPORT_DOC / IMPORT_LIMITS - a
# change here must be made there too.
EXPORT_DOC = "room_tiles.json"
PHOTO_DIR = "photos/"
MAX_FILE = 256 * 1024 * 1024  # the upload
MAX_ENTRIES = 1000
MAX_DOC = 16 * 1024 * 1024  # room_tiles.json, or a plain JSON file
MAX_UNPACKED = 256 * 1024 * 1024  # every entry taken, together


def home_tag(home_id: str) -> str:
    """Which home a copy is from, without saying which: HA's instance id (an
    app's home: its own id) hashed. The dashboard warns before loading a copy
    from another home. MIRRORED: frontend/src/data/local-shared.ts homeTag
    (tests/vectors/transfer.json)."""
    return hashlib.sha256(f"room-tiles-home:{home_id}".encode()).hexdigest()[:16] if home_id else ""


def make_zip(doc: dict[str, Any], pictures: dict[str, bytes]) -> bytes:
    """The download: the document and the pictures (stored: JPEGs already)."""
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_STORED) as z:
        z.writestr(EXPORT_DOC, json.dumps(doc, ensure_ascii=False))
        for name, jpeg in pictures.items():
            z.writestr(PHOTO_DIR + name, jpeg)
    return out.getvalue()


def read_upload(raw: bytes) -> tuple[Any, dict[str, bytes]] | str:
    """An uploaded file -> (its document, the pictures of its photos by file
    name) or why not: "too_big" / "format" (not a Room Tiles copy)."""
    from .model import PHOTO_FILE

    if len(raw) > MAX_FILE:
        return "too_big"
    if not raw.startswith(b"PK"):
        # a plain JSON file (import_data's, HA's storage file)
        if len(raw) > MAX_DOC:
            return "too_big"
        try:
            return json.loads(raw.decode("utf-8")), {}
        except (UnicodeDecodeError, ValueError):
            return "format"
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            infos = z.infolist()
            if len(infos) > MAX_ENTRIES:
                return "too_big"
            by_name = {i.filename: i for i in infos}
            info = by_name.get(EXPORT_DOC)
            if info is None:
                return "format"
            if info.file_size > MAX_DOC:
                return "too_big"
            doc = json.loads(z.read(info).decode("utf-8"))
            wanted = {
                p["file"]
                for p in (doc.get("data", doc) if isinstance(doc, dict) else {}).get("photos") or []
                if isinstance(p, dict) and isinstance(p.get("file"), str) and PHOTO_FILE.match(p["file"])
            }
            pictures: dict[str, bytes] = {}
            total = info.file_size
            for name in sorted(wanted):
                pi = by_name.get(PHOTO_DIR + name)
                if pi is None:
                    continue  # (a photo without its picture: kept, shown without it)
                total += pi.file_size
                if total > MAX_UNPACKED:
                    return "too_big"
                pictures[name] = z.read(pi)
            return doc, pictures
    except (zipfile.BadZipFile, zipfile.LargeZipFile, NotImplementedError, UnicodeDecodeError, ValueError, AttributeError, OSError):
        return "format"


class ExportView(HomeAssistantView):
    """GET the whole setup as a zip (an admin's)."""

    url = EXPORT_URL
    name = "api:room_tiles:export"
    requires_auth = True

    def __init__(self, store_of: Any) -> None:
        self._store_of = store_of

    async def get(self, request: web.Request) -> web.Response:
        if not request["hass_user"].is_admin:
            return web.Response(status=403)
        store = self._store_of()
        if store is None:
            return web.Response(status=503)
        hass: HomeAssistant = request.app["hass"]
        from . import photos
        from .backups import wrap
        from .const import STORAGE_MINOR_VERSION, STORAGE_VERSION

        data = store.data
        doc = {**wrap(STORAGE_VERSION, STORAGE_MINOR_VERSION, data.as_dict()), "home_id": store.home_id}
        folder = photos.folder_of(hass)
        files = [p.file for p in data.photos]

        def build() -> bytes:
            pictures = {}
            for name in files:
                try:
                    pictures[name] = (folder / name).read_bytes()
                except OSError:
                    pass  # (a picture lost: its photo goes without it)
            return make_zip(doc, pictures)

        body = await hass.async_add_executor_job(build)
        return web.Response(
            body=body,
            content_type="application/zip",
            headers={"Content-Disposition": 'attachment; filename="room-tiles.zip"', "Cache-Control": "no-store"},
        )


class ImportView(HomeAssistantView):
    """POST a copy (the file as the body) to replace the whole setup with it -
    an admin's. Answers {"ok": true} or {"ok": false, "error": admin /
    not_set_up / too_big / format / newer / invalid, "message"}."""

    url = IMPORT_URL
    name = "api:room_tiles:import"
    requires_auth = True

    def __init__(self, store_of: Any) -> None:
        self._store_of = store_of

    async def post(self, request: web.Request) -> web.Response:
        if not request["hass_user"].is_admin:
            return web.json_response({"ok": False, "error": "admin"}, status=403)
        store = self._store_of()
        if store is None:
            return web.json_response({"ok": False, "error": "not_set_up"}, status=503)
        if request.content_length and request.content_length > MAX_FILE:
            return web.json_response({"ok": False, "error": "too_big"})
        # (read in parts - larger than HA's own request limit - and never more than MAX_FILE)
        chunks, size = [], 0
        async for chunk in request.content.iter_chunked(1024 * 1024):
            size += len(chunk)
            if size > MAX_FILE:
                return web.json_response({"ok": False, "error": "too_big"})
            chunks.append(chunk)
        hass: HomeAssistant = request.app["hass"]
        got = await hass.async_add_executor_job(read_upload, b"".join(chunks))
        if isinstance(got, str):
            return web.json_response({"ok": False, "error": got})
        raw, pictures = got
        from . import photos
        from .const import STORAGE_MINOR_VERSION, STORAGE_VERSION
        from .model import ModelError
        from .services import parse_setup, replace_setup

        if isinstance(raw, dict) and "data" in raw and "version" in raw:
            v = (raw.get("version"), raw.get("minor_version") or 1)
            if isinstance(v[0], int) and isinstance(v[1], int) and v > (STORAGE_VERSION, STORAGE_MINOR_VERSION):
                return web.json_response({"ok": False, "error": "newer"})
        try:
            data = parse_setup(raw)
        except (ModelError, TypeError, ValueError, KeyError, AttributeError) as err:
            return web.json_response({"ok": False, "error": "invalid", "message": str(err)})
        folder = photos.folder_of(hass)

        def keep_pictures() -> None:
            for name, jpeg in pictures.items():
                if not (folder / name).is_file():
                    photos.save(folder, name, jpeg)

        await hass.async_add_executor_job(keep_pictures)
        done = await replace_setup(hass, store, data)
        _LOGGER.info("setup replaced from an upload (%d pictures; the one before: %s)", len(pictures), done["backup"])
        return web.json_response({"ok": True})
