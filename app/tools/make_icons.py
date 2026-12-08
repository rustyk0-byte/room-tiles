#!/usr/bin/env python3
"""The Android app's launcher icons and splash screens from the brand icon
(custom_components/room_tiles/brand/icon@2x.png): the four tiles on the
dashboard's dark background. Run again after the brand icon changes:

    python3 app/tools/make_icons.py
"""
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
BRAND = ROOT / "custom_components" / "room_tiles" / "brand" / "icon@2x.png"
RES = ROOT / "app" / "android" / "app" / "src" / "main" / "res"
BG = (17, 17, 17, 255)  # the app page's background (#111)
DENSITY = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}


def tiles(size: int) -> Image.Image:
    return Image.open(BRAND).convert("RGBA").resize((size, size), Image.LANCZOS)


def on_bg(w: int, h: int, mark: int, round_mask: bool = False) -> Image.Image:
    img = Image.new("RGBA", (w, h), BG)
    t = tiles(mark)
    img.alpha_composite(t, ((w - mark) // 2, (h - mark) // 2))
    if round_mask:
        mask = Image.new("L", (w, h), 0)
        from PIL import ImageDraw

        ImageDraw.Draw(mask).ellipse((0, 0, w - 1, h - 1), fill=255)
        img.putalpha(mask)
    return img


def splash_icon() -> Image.Image:
    """Android 12+'s launch screen icon (values-v31/styles.xml): the tiles
    with "Room Tiles" right under them, as the app's first screens show them
    - one picture (the system scales it as a whole; its branding image would
    sit at the bottom of the screen). 288 dp square at 4x, everything inside
    the middle 192 dp circle the system shows."""
    import sys

    from PIL import ImageDraw, ImageFont

    sys.path.insert(0, str(ROOT / "tools"))
    from check_panel_text import font_file  # (Roboto, as the page's system font draws it)

    k = 4
    img = Image.new("RGBA", (288 * k, 288 * k), (0, 0, 0, 0))
    mark, gap, size = 76 * k, 9 * k, 28 * k
    font = ImageFont.truetype(str(font_file(700)), size)
    x0, top, x1, bottom = font.getbbox("Room Tiles", anchor="ls")  # (top < 0: above the baseline)
    cap = -top
    y = (288 * k - (mark + gap + cap)) // 2  # (the whole stack in the middle)
    img.alpha_composite(tiles(mark), ((288 * k - mark) // 2, y))
    ImageDraw.Draw(img).text((144 * k, y + mark + gap + cap), "Room Tiles", font=font, fill=(242, 242, 242, 255), anchor="ms")
    return img


def main() -> None:
    for name, k in DENSITY.items():
        d = RES / f"mipmap-{name}"
        legacy = round(48 * k)
        on_bg(legacy, legacy, round(legacy * 0.62)).save(d / "ic_launcher.png")
        on_bg(legacy, legacy, round(legacy * 0.62), round_mask=True).save(d / "ic_launcher_round.png")
        # adaptive icon: 108 dp layer, the mark inside the 66 dp safe circle
        fg = round(108 * k)
        layer = Image.new("RGBA", (fg, fg), (0, 0, 0, 0))
        mark = round(fg * 0.46)
        layer.alpha_composite(tiles(mark), ((fg - mark) // 2, (fg - mark) // 2))
        layer.save(d / "ic_launcher_foreground.png")
    (RES / "values" / "ic_launcher_background.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#111111</color>\n</resources>\n'
    )
    splash_icon().save(RES / "drawable-nodpi" / "splash_icon.png")
    # splash screens: the template's sizes, the mark in the middle
    for splash in RES.glob("drawable*/splash.png"):
        w, h = Image.open(splash).size
        on_bg(w, h, round(min(w, h) * 0.28)).convert("RGB").save(splash)
    print("icons and splash screens written")


if __name__ == "__main__":
    main()
