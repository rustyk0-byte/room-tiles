"""docs/SUPPORTED.md against the code: every brand preset, pool system and
confirmed model is on the page, with the same Verified / Beta. Each failure
says what to change. Whether a mark is TRUE (✓ or ✗) is the reviewer's to
check - CONTRIBUTING.md "Add a brand or model".
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest
from brand_samples import SAMPLES
from custom_components.room_tiles import pool_detect
from custom_components.room_tiles.appliance_presets import PRESETS
from custom_components.room_tiles.model_report import CONFIRMED_POOLS, CONFIRMED_ROBOTS

PAGE = (Path(__file__).parents[1] / "docs" / "SUPPORTED.md").read_text(encoding="utf-8")
MARKS = set("✓~✗?")
NOTES = "⁰¹²³⁴⁵⁶⁷⁸⁹"

# Each integration's column(s) in "Features by model" / "Features by setup".
# None: the page describes it in a paragraph instead. A new brand: its column
# there, and here.
APPLIANCE_COLUMNS: dict[str, tuple[str, ...] | None] = {
    "lg_thinq": ("LG washer / dryer",),
    "ge_home": ("F&P DishDrawer", "GE dishwasher", "GE laundry"),
    "smartthings": ("Samsung",),
    "whirlpool": ("Whirlpool",),
    "home_connect": ("Bosch (Home Connect)",),
    "miele": ("Miele",),
    "matter": None,
}
POOL_COLUMNS = {
    "iaqualink": "Jandy iAquaLink",
    "screenlogic": "Pentair ScreenLogic",
    "omnilogic": "Hayward OmniLogic",
}


def _section(title: str, page: str = PAGE) -> str:
    """The text under a heading, up to the next one of its level (or above)."""
    m = re.search(rf"^(#+) {re.escape(title)}\n(.*?)(?=^#{{1,2}} |\Z)", page, re.M | re.S)
    assert m, f'docs/SUPPORTED.md has no "{title}" heading any more: update tests/test_supported_doc.py'
    return m[2]


def _table(text: str, first: str) -> list[dict[str, str]]:
    """The table whose first column is called `first`, a dict per row."""
    lines = text.splitlines()
    at = next((i for i, line in enumerate(lines) if line.startswith(f"| {first} |")), None)
    assert at is not None, f'docs/SUPPORTED.md: no table starting with "{first}" where it was'
    rows = []
    for line in lines[at:]:
        if not line.startswith("|"):
            break
        rows.append([c.strip() for c in line.strip().strip("|").split("|")])
    head, _rule, *body = rows
    for r in body:
        assert len(r) == len(head), f"docs/SUPPORTED.md: this row has {len(r)} cells, its table {len(head)}: {r}"
    return [dict(zip(head, r, strict=True)) for r in body]


APPLIANCES = _section("Washers, dryers and dishwashers")
VACUUMS = _section("Robot vacuums")
POOLS = _section("Pools and spas")


def _brand_rows(preset: str) -> list[dict[str, str]]:
    """The brand rows of a preset: its integration, its appliance (a
    DishDrawer is a dishwasher with a row of its own)."""
    platform = SAMPLES[preset][1][0].platform
    word = "dishdrawer" if preset == "fp_dishdrawer" else PRESETS[preset].appliance
    # (whole words: "washer" isn't "dishwasher")
    return [
        r
        for r in _table(APPLIANCES, "Brand")
        if f"`{platform}`" in r["Integration"] and re.search(rf"\b{word}\b", r["Appliance"].lower())
    ]


def _confirmed(cell: str) -> list[str]:
    """The models in a "Confirmed" cell: "DDD616 (double), X1" -> DDD616, X1."""
    return [] if cell == "none yet" else [re.sub(r"\s*\(.*?\)", "", m).strip() for m in cell.split(",")]


@pytest.mark.parametrize("preset", SAMPLES)
def test_a_brand_preset_has_its_row(preset):
    rows = _brand_rows(preset)
    platform = SAMPLES[preset][1][0].platform
    assert len(rows) == 1, (
        f'docs/SUPPORTED.md, "Brands and models": {len(rows)} rows for {preset}, expected one - '
        f"with `{platform}` in Integration and {PRESETS[preset].appliance} in Appliance"
    )


@pytest.mark.parametrize("preset", SAMPLES)
def test_a_brand_rows_status_is_the_presets(preset):
    [row] = _brand_rows(preset)
    p = PRESETS[preset]
    assert p.verified == bool(p.confirmed_models), f"{preset}: `verified` goes with `confirmed_models`"
    want = "Verified" if p.verified else "Beta"
    assert row["Status"].startswith(want), f'docs/SUPPORTED.md: {preset} is {want} in appliance_presets.json, the page says "{row["Status"]}"'
    assert _confirmed(row["Confirmed models"]) == list(p.confirmed_models), (
        f"docs/SUPPORTED.md: {preset}'s Confirmed models aren't its `confirmed_models` {list(p.confirmed_models)}"
    )
    for model in p.confirmed_models:
        assert model in row["Status"], f'docs/SUPPORTED.md: {preset}\'s Status should name {model} ("Verified for ...")'


def test_every_brand_row_is_a_preset():
    known = {s[1][0].platform for s in SAMPLES.values()}
    for r in _table(APPLIANCES, "Brand"):
        platforms = re.findall(r"`([a-z_]+)`", r["Integration"])
        if not platforms:
            assert "power" in r["Integration"], f"docs/SUPPORTED.md: no integration named for {r['Brand']}"
            continue
        assert platforms[0] in known, f"docs/SUPPORTED.md lists {r['Brand']} ({platforms[0]}), but no preset uses it"


def test_every_brand_has_its_features_column():
    platforms = {s[1][0].platform for s in SAMPLES.values()}
    assert platforms == set(APPLIANCE_COLUMNS), 'a brand came or went: update "Features by model" and APPLIANCE_COLUMNS here'
    want = {c for cols in APPLIANCE_COLUMNS.values() for c in cols or ()}
    assert set(_table(APPLIANCES, "Feature")[0]) - {"Feature"} == want


def test_every_pool_system_has_its_row_and_column():
    used = {re.search(r'platform != "(\w+)"|platform == "(\w+)"', _source(f)) for f in pool_detect.FINDERS}
    platforms = {m[1] or m[2] for m in used if m}
    assert len(platforms) == len(pool_detect.FINDERS)
    assert platforms == set(POOL_COLUMNS), 'a pool system came or went: update "Features by setup" and POOL_COLUMNS here'
    rows = _table(POOLS, "Brand")
    for platform in platforms:
        [row] = [r for r in rows if f"`{platform}`" in r["Integration"]]
        layouts = CONFIRMED_POOLS.get(platform, ())
        assert (row["Confirmed setups"] != "none yet") == bool(layouts), f"docs/SUPPORTED.md: {platform}'s Confirmed setups aren't CONFIRMED_POOLS' {layouts}"
        assert row["Status"].startswith("Verified" if layouts else "Beta")
    assert set(_table(POOLS, "Feature")[0]) - {"Feature"} == set(POOL_COLUMNS.values())


def _source(fn) -> str:
    import inspect

    return inspect.getsource(fn)


def test_confirmed_vacuums_are_on_the_page():
    rows = _table(VACUUMS, "Brand")
    listed = [r for r in rows if r["Confirmed models"] != "none yet"]
    want = [(platform, model) for platform, models in CONFIRMED_ROBOTS.items() for model in models]
    assert len(listed) == len(want), f"docs/SUPPORTED.md: the confirmed vacuums aren't CONFIRMED_ROBOTS' {want}"
    for platform, model in want:
        [row] = [r for r in listed if f"`{platform}`" in r["Integration"] and model in r["Confirmed models"]]
        assert row["Status"].startswith("Verified")
    for r in rows:
        assert r in listed or r["Status"].startswith("Beta")


@pytest.mark.parametrize("kind", ["appliances", "vacuums", "pools"])
def test_feature_marks(kind):
    """Only the page's own marks, each note number explained under the table."""
    text = {"appliances": APPLIANCES, "vacuums": VACUUMS, "pools": POOLS}[kind]
    explained = set(re.findall(r"^(\d+)\. ", text.split("| Feature |")[1], re.M))
    for row in _table(text, "Feature"):
        for column, cell in row.items():
            if column == "Feature":
                continue
            where = f"docs/SUPPORTED.md, {kind}: {row['Feature']} / {column}"
            plain = re.sub(r"\(.*?\)", "", cell).strip()
            mark = plain.rstrip(NOTES + " ")
            assert mark in MARKS | {"n/a", "generic robot"}, f'{where}: "{cell}" - use ✓ ~ ✗ ? or n/a'
            if note := plain[len(mark) :].strip():
                number = "".join(str(NOTES.index(c)) for c in note)
                assert number in explained, f"{where}: note {number} isn't under the table"
