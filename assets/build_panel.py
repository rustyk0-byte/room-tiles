#!/usr/bin/env python3
"""Build the panels' downloadable packs for the themes that come with Room
Tiles (assets/themes/) and the wording (needs Pillow with libimagequant).
docs/DESIGN.md "Panel firmware". The packager itself is the integration's
(custom_components/room_tiles/themes/panel.py - the same code builds the
themes users install, in Home Assistant).
  python3 assets/build_panel.py
Writes:
  custom_components/room_tiles/panel_packs/theme-<theme>.rtp.gz   images + colours
  custom_components/room_tiles/panel_packs/theme-<theme>-round.rtp.gz  the same,
            only what the round panel draws (panel.ROUND_SKIP: no 6x3 sizes, map
            markers, tile picker icons or large clock - its memory is small)
  custom_components/room_tiles/panel_packs/strings-<lang>.rtp.gz  wording
  custom_components/room_tiles/panel_packs/themes.json  the themes, in order (names, colours)
  (gzip in the repo - the theme is ~2.5 MB raw, ~230 KB packed; HA unpacks
  them once and serves them raw)
  firmware/components/room_tiles/rt_assets.h                   image slot ids
The pack format: themes/panel.py.
"""
from __future__ import annotations

import gzip
import hashlib
import json
import re
import sys
from pathlib import Path


sys.path.insert(0, str(Path(__file__).resolve().parent))
import theme_format  # noqa: E402  (assets/: the theme folders, read and checked)
from _themekit import ROOT, THEME_ART, panel  # noqa: E402

OUT = ROOT / "custom_components" / "room_tiles" / "panel_packs"
HEADER = ROOT / "firmware" / "components" / "room_tiles" / "rt_assets.h"
I18N = ROOT / "frontend" / "i18n"
WORDING = ROOT / "custom_components" / "room_tiles" / "wording"
MASTERS = panel.MASTERS

THEMES = theme_format.ids()  # the default first (assets/themes/*/theme.json)
OFF_BRIGHTNESS = panel.OFF_BRIGHTNESS
STRINGS_REGION = panel.STRINGS_REGION
THEME_MAX = panel.THEME_MAX
pack, KIND_JSON, PACK_STRINGS, off_gray = panel.pack, panel.KIND_JSON, panel.PACK_STRINGS, panel.off_gray


def theme_colours(theme: str) -> dict[str, str]:
    """The theme's colour tokens (its theme.json - the dashboard reads the same)."""
    return theme_format.colours(theme)


def theme_clock(theme: str) -> dict | None:
    """The theme's clock.json, checked (SystemExit) - None when it draws no clock."""
    return theme_format.source(theme).clock


def art(theme: str, sub: str, name: str) -> Path:
    """A picture's file: the theme's own, else the default art."""
    return panel.art(panel.Source(theme, THEME_ART / theme, {}), sub, name)


def build_theme(theme: str, round_panel: bool = False, images: list | None = None) -> tuple[bytes, list[str]]:
    src = theme_format.source(theme)
    try:
        return panel.build_theme(src, f"{theme}-round" if round_panel else theme, images, round_panel)
    except panel.fmt.ThemeError as err:
        raise SystemExit(str(err)) from None


# the app's own screens (frontend/src/app/: address, sign-in, tablet mode) -
# never on a panel
# the panel firmware's source: a pack carries only the strings it asks for
FIRMWARE_SRC = ROOT / "firmware" / "components" / "room_tiles"
_KEY = re.compile(r'"([a-z][a-z0-9_]*\.[a-z0-9_.]*[a-z0-9_])"')


_PLURAL = {"zero", "one", "two", "few", "many", "other"}


# keys the firmware builds at run time from the data, every one wanted: the
# calendar's holidays ("holiday." + a key of the integration's holidays.json)
PANEL_PREFIXES = ("holiday.",)


def on_panels(key: str, wanted: set[str]) -> bool:
    """A table key the panels ask for - or one of its plural forms (the
    firmware adds ".one" / ".other" to a count's key), or one of the keys it
    builds (PANEL_PREFIXES)."""
    base, _, last = key.rpartition(".")
    return key in wanted or (last in _PLURAL and base in wanted) or key.startswith(PANEL_PREFIXES)


def panel_keys() -> set[str]:
    """Every string key the panel firmware asks for: a quoted "section.key"
    in its source (its lookups built at run time pick from such lists - but
    "theme." + id, kept apart). A pack with every dashboard string took a
    round panel (ESP32-S3) longer to read than its watchdog allows."""
    keys: set[str] = set()
    for f in sorted(FIRMWARE_SRC.glob("*.[ch]*")):
        keys |= set(_KEY.findall(f.read_text(encoding="utf-8", errors="replace")))
    return keys


def build_strings(lang: str) -> bytes:
    """The language's table over English (a missing key = the English text):
    the dashboard's strings the panel firmware asks for (panel_keys), every
    one of the integration's wording (the status words the panel puts in its
    own language - tile_words) and the themes' names."""
    def read(folder: Path, code: str) -> dict:
        # (the tables keep their texts under "strings", next to "_about")
        f = folder / f"{code}.json"
        return json.loads(f.read_text(encoding="utf-8"))["strings"] if f.exists() else {}

    wanted = panel_keys()
    table: dict = {}
    for folder in (I18N, WORDING):
        part = read(folder, "en")
        if lang != "en":
            part.update(read(folder, lang))
        table.update(part if folder == WORDING else {k: v for k, v in part.items() if on_panels(k, wanted)})
    for theme in THEMES:  # (each theme's name: its theme.json - the panels say "theme.<id>")
        table[f"theme.{theme}"] = theme_format.name(theme, lang)
    data = json.dumps(table, ensure_ascii=False, separators=(",", ":"), sort_keys=True).encode()
    digest = hashlib.sha256(data).hexdigest()[:12]
    return pack(PACK_STRINGS, f"{lang}-{digest}", [("strings", KIND_JSON, 0, 0, 0, 0, data)])


def write_header(names: list[str]) -> None:
    lines = [
        "// GENERATED by assets/build_panel.py - don't edit. The theme pack's image",
        "// slots, in pack order: a pack lists the same names; the firmware looks",
        "// each one up by name when a pack is loaded.",
        "#pragma once",
        "",
        "namespace esphome::room_tiles {",
        "",
        "enum AssetId : int {",
    ]
    lines += [f"  IMG_{n.upper()}," for n in names]
    lines += ["  IMG_COUNT,", "};", "", "static const char *const ASSET_NAMES[IMG_COUNT] = {"]
    lines += [f'    "{n}",' for n in names]
    lines += ["};", ""]
    # a tile icon's "off" picture (a theme's: the image is missing from packs
    # that don't have one - then the icon looks the same on and off)
    pairs = [(n[: -len("_off")], n) for n in names if n.endswith("_off") and not n.endswith("_mk_off")]
    lines += [
        "// a tile icon's picture while its entity is off (IMG_COUNT: none)",
        "inline AssetId off_art(AssetId id) {",
        "  switch (id) {",
    ]
    lines += [f"    case IMG_{on.upper()}:\n      return IMG_{off.upper()};" for on, off in pairs if on in names]
    lines += ["    default:", "      return IMG_COUNT;", "  }", "}", "", "}  // namespace esphome::room_tiles", ""]
    HEADER.write_text("\n".join(lines), encoding="utf-8")


def _write(path: Path, data: bytes) -> None:
    # mtime=0: the same content gives the same file (no git noise); and an
    # unchanged pack isn't rewritten - the integration's update check
    # (update_watch.py) would take the new file time for an update
    packed = gzip.compress(data, 9, mtime=0)
    if path.exists() and path.read_bytes() == packed:
        return
    path.write_bytes(packed)


def main() -> int:
    if not panel.HAS_LIQ:
        raise SystemExit("this Pillow has no libimagequant - the packs that come with Room Tiles need it")
    OUT.mkdir(parents=True, exist_ok=True)
    keep: set[Path] = set()
    names: list[str] = []
    for theme in THEMES:
        # (the format's checks first - the same the integration will run on
        # installed themes; this build takes each picture at its size only)
        problems = theme_format.check_pictures(THEME_ART / theme, scaled_ok=False)
        if problems:
            raise SystemExit("\n".join(problems))
        images = panel.panel_images(theme_format.source(theme))  # (one pass: both packs)
        data, own = build_theme(theme, images=images)
        if len(data) > THEME_MAX:
            raise SystemExit(f"theme-{theme}: {len(data) / 1048576:.2f} MiB - more than the panels hold ({THEME_MAX / 1048576:.2f} MiB)")
        _write(OUT / f"theme-{theme}.rtp.gz", data)
        keep.add(OUT / f"theme-{theme}.rtp.gz")
        names += [n for n in own if n not in names]  # (every theme's slots)
        print(f"theme-{theme}: {len(data) / 1024:.0f} KB of {THEME_MAX // 1024} KB, {len(own)} images")
        # the round panel's: the same theme, only what it draws
        data, own = build_theme(theme, round_panel=True, images=images)
        _write(OUT / f"theme-{theme}-round.rtp.gz", data)
        keep.add(OUT / f"theme-{theme}-round.rtp.gz")
        print(f"theme-{theme}-round: {len(data) / 1024:.0f} KB, {len(own)} images")
    # every entity icon may have an "off" picture (a theme's <icon>_off.png,
    # any icon, any theme): its slots are always there, so a theme pack can
    # add one without a firmware update - a pack without it leaves it empty
    # (always last, in a fixed order: a theme gaining one never moves a slot)
    reserved = [f"{name}_off" for stem in OFF_BRIGHTNESS for name in (stem, f"{stem}_s") if name in names]
    # and every top-bar picture a theme may draw (theme_format.BAR_ART): the
    # same - a theme drawing its own grid or Help button needs no new firmware
    bar = [n for n in panel.fmt.BAR_ART if n != "icon_settings"]
    names = [n for n in names if n not in reserved and n not in bar] + bar + reserved
    langs = sorted(p.stem for p in I18N.glob("*.json"))
    for lang in langs:
        data = build_strings(lang)
        if len(data) > STRINGS_REGION:
            raise SystemExit(f"strings-{lang}: {len(data) // 1024} KB - more than the panels hold ({STRINGS_REGION // 1024} KB)")
        _write(OUT / f"strings-{lang}.rtp.gz", data)
        keep.add(OUT / f"strings-{lang}.rtp.gz")
    print(f"strings: {', '.join(langs)} ({len(build_strings('en')) / 1024:.0f} KB each, about)")
    for old in OUT.glob("*.rtp*"):
        if old not in keep:
            old.unlink()  # (a theme / language that's gone)
    write_header(names)
    # the themes the integration offers (its order: the default first)
    # (and their colours: an installed theme takes the default's for any it leaves out)
    themes_json = json.dumps(
        [{"id": t, "name": {"en": theme_format.name(t, "en"), **{
            lang: theme_format.name(t, lang) for lang in sorted(p.stem for p in I18N.glob("*.json"))}},
          "colors": theme_colours(t)} for t in THEMES],
        ensure_ascii=False, separators=(",", ":")).encode() + b"\n"
    if not (OUT / "themes.json").exists() or (OUT / "themes.json").read_bytes() != themes_json:
        (OUT / "themes.json").write_bytes(themes_json)
    return 0


if __name__ == "__main__":
    sys.exit(main())
