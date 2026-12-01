"""The theme packager (custom_components/room_tiles/themes/): its copies of
other parts' facts stay the same as theirs."""

import re
from pathlib import Path

from custom_components.room_tiles.themes import panel

ROOT = Path(__file__).resolve().parent.parent


def test_off_brightness_matches_the_dashboards():
    text = (ROOT / "frontend" / "src" / "map.ts").read_text(encoding="utf-8")
    block = re.search(r"const OFF_BRIGHTNESS[^{]*\{(.*?)\};", text, re.S).group(1)
    web = {k: float(v) for k, v in re.findall(r"(icon_\w+):\s*([0-9.]+)", block)}
    assert list(web.items()) == list(panel.OFF_BRIGHTNESS.items())  # (and in the same order: the reserved slots)


def test_brand_icon_is_the_firmwares():
    assert panel.BRAND_ICON.read_bytes() == (ROOT / "firmware" / "images" / "brand_icon_36.png").read_bytes()


def test_theme_room_matches_the_partition_table():
    for table, size in (("partitions_16mb.csv", panel.ASSET_AREA), ("partitions_s3_16mb.csv", panel.ASSET_AREA_ROUND)):
        for line in (ROOT / "firmware" / table).read_text(encoding="utf-8").splitlines():
            cols = [c.strip() for c in line.split(",")]
            if cols[0] == "assets":
                assert int(cols[4], 0) == size, table
                break
        else:
            raise AssertionError(f"{table}: no assets partition")
    cpp = (ROOT / "firmware" / "components" / "room_tiles" / "assets.cpp").read_text(encoding="utf-8")
    m = re.search(r"STRINGS_REGION\s*=\s*(\d+)\s*\*\s*1024", cpp)
    assert m and int(m.group(1)) * 1024 == panel.STRINGS_REGION


def test_prune_leaves_work_in_progress_alone(tmp_path):
    """A build's .tmp folder or an "Add from link" download (dot-named) may be
    in use beside a prune: only unused finished builds go."""
    from custom_components.room_tiles.themes.installed import prune

    for name in ("kept-1", "old-2", ".link-abc", ".kept-3.tmp"):
        (tmp_path / name).mkdir()
    import os

    old = tmp_path / ".gone-4.tmp"
    old.mkdir()
    os.utime(old, (0, 0))  # (left behind by a restart, long ago)
    prune(tmp_path, {"kept-1"})
    assert sorted(p.name for p in tmp_path.iterdir()) == [".kept-3.tmp", ".link-abc", "kept-1"]



def _sweater() -> "Image.Image":
    """A dark red picture with faint knit lines (8 levels of red apart), on transparent."""
    from PIL import Image, ImageDraw

    img = Image.new("RGBA", (96, 96), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rectangle((10, 10, 85, 85), fill=(120, 20, 30, 255))
    for x in range(30, 70, 8):
        d.line((x, 20, x, 75), fill=(112, 18, 28, 255), width=2)
    return img


def test_panel_detail_brings_out_dark_detail():
    """panelDetail: a dark picture's faint shading comes apart (the knit
    reads on a panel); the shape stays as drawn and white stays white."""
    from PIL import Image

    img = _sweater()
    out = panel.panel_detail(img, 1.0, 96)
    lum, lum_out = img.convert("L"), out.convert("L")
    knit = abs(lum.getpixel((30, 50)) - lum.getpixel((34, 50)))
    knit_out = abs(lum_out.getpixel((30, 50)) - lum_out.getpixel((34, 50)))
    assert knit_out >= 1.5 * knit  # (a 2 px line: 4 -> 7 levels)
    assert out.getchannel("A").tobytes() == img.getchannel("A").tobytes()
    white = Image.new("RGBA", (96, 96), (255, 255, 255, 255))
    assert panel.panel_detail(white, 1.0, 96).tobytes() == white.tobytes()


def test_panel_detail_off_by_default():
    assert panel.Source("x", None, {}).detail == 0.0
