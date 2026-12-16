"""The calendar tile's texts (calendar_tile.py): holidays, the moon, tides,
events - and tests/vectors/calendar.json, which frontend/src/core/calendar.ts
is checked against (the app's Google homes work holidays and the moon out
on the tablet).

    UPDATE_VECTORS=1 python -m pytest tests/test_calendar_tile.py
"""

import json
import os
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from custom_components.room_tiles import calendar_tile as ct

VECTORS = Path(__file__).parent / "vectors" / "calendar.json"
RULES = ct.read_rules()
NY = ZoneInfo("America/New_York")


def _phase_utc(k: float) -> datetime:
    return datetime.fromtimestamp((ct.phase_time(k) - 2440587.5) * 86400, UTC)


def test_moon_phases_to_the_minute() -> None:
    """Published times (UTC) of some principal phases: within 3 minutes."""
    for when, frac in (
        ("1977-02-18 03:37", 0.0),  # (Meeus's worked example: a new moon)
        ("2024-01-25 17:54", 0.5),
        ("2024-04-08 18:21", 0.0),
        ("2025-03-29 10:58", 0.0),
        ("2026-01-03 10:03", 0.5),
        ("2026-12-24 01:28", 0.5),
    ):
        t = datetime.fromisoformat(when).replace(tzinfo=UTC)
        k = round((ct._jd(t) - 2451550.09766) / 29.530588861 - frac) + frac
        assert abs((_phase_utc(k) - t).total_seconds()) < 180, when


def test_a_principal_phase_only_on_its_day() -> None:
    """Full moon 2026-12-24 01:28 UTC: Dec 23 in New York, Dec 24 in Berlin."""
    def phase(day: date, tz) -> str:
        return ct.MOON_PHASES[ct.moon_phase(*ct.day_bounds(day, tz))]

    assert phase(date(2026, 12, 23), NY) == "full_moon"
    assert phase(date(2026, 12, 24), NY) == "waning_gibbous"
    berlin = ZoneInfo("Europe/Berlin")
    assert phase(date(2026, 12, 23), berlin) == "waxing_gibbous"
    assert phase(date(2026, 12, 24), berlin) == "full_moon"


def test_easter() -> None:
    assert [ct.easter(y) for y in (2024, 2025, 2026, 2027, 2038)] == [
        date(2024, 3, 31), date(2025, 4, 20), date(2026, 4, 5), date(2027, 3, 28), date(2038, 4, 25),
    ]


def test_rules() -> None:
    assert ct.rule_date("11 thu 4", 2026) == date(2026, 11, 26)  # (Thanksgiving)
    assert ct.rule_date("05 mon -1", 2026) == date(2026, 5, 25)  # (Memorial Day)
    assert ct.rule_date("05-24 mon<", 2026) == date(2026, 5, 18)  # (Victoria Day)
    assert ct.rule_date("11-27 sun>", 2026) == date(2026, 11, 29)  # (the first Advent)
    assert ct.rule_date("easter-21", 2026) == date(2026, 3, 15)  # (Mothering Sunday)


def test_holidays_on_a_day() -> None:
    assert ct.holidays_on(RULES, "US", date(2026, 11, 26)) == ["thanksgiving"]
    assert ct.holidays_on(RULES, "de", date(2026, 12, 6)) == ["advent_2", "st_nicholas"]  # (both)
    assert ct.holidays_on(RULES, "US", date(2026, 11, 27)) == []
    assert ct.holidays_on(RULES, "XX", date(2026, 12, 25)) == []  # (a country without rules)
    assert ct.holidays_on(RULES, None, date(2026, 12, 25)) == []


def test_every_holiday_has_a_name() -> None:
    """Each holiday's key has its name in every language (frontend/i18n)."""
    keys = {k for rules in RULES.values() for k, _ in rules}
    folder = Path(__file__).parent.parent / "frontend" / "i18n"
    for f in sorted(folder.glob("*.json")):
        names = json.loads(f.read_text(encoding="utf-8"))["strings"]
        missing = sorted(k for k in keys if f"holiday.{k}" not in names)
        assert not missing, f"{f.name}: {missing}"
        moons = [p for p in ct.MOON_PHASES if f"moon.{p}" not in names]
        assert not moons, f"{f.name}: {moons}"


def test_days_text() -> None:
    def sun(day):
        return datetime(day.year, day.month, day.day, 12, 2, tzinfo=UTC), datetime(day.year, day.month, day.day, 22, 31, tzinfo=UTC)

    text = ct.days_text(date(2026, 12, 24), NY, RULES, "US", sun)
    days = text.split(";")
    assert len(days) == ct.DAYS
    assert days[0] == "2026-12-24,5,christmas_eve,07:02,17:31"
    assert days[1].startswith("2026-12-25,5,christmas,")
    assert ct.days_text(date(2026, 12, 24), NY, RULES, "US").split(";")[0] == "2026-12-24,5,christmas_eve,,"


def test_tides_noaa() -> None:
    """NOAA: the next tide only in the state, the two after it in attributes."""
    now = datetime(2026, 12, 16, 9, 0, tzinfo=NY)
    attrs = {"high_tide_time": "2026-12-17T01:20", "low_tide_time": "2026-12-16T19:10", "high_tide_height": 2.3}
    assert ct.is_tide_sensor("High tide at 12:44 PM", attrs)
    assert ct.tides("High tide at 12:44 PM", attrs, now) == "H,2026-12-16T12:44;L,2026-12-16T19:10;H,2026-12-17T01:20"
    # past midnight: "at 12:20 AM" with now at 23:50 is tomorrow
    late = datetime(2026, 12, 16, 23, 50, tzinfo=NY)
    assert ct.tides("Low tide at 12:20 AM", {}, late) == "L,2026-12-17T00:20"


def test_tides_worldtides() -> None:
    now = datetime(2026, 12, 16, 9, 0, tzinfo=NY)
    attrs = {"high_tide_time_utc": "2026-12-16T17:44:00+00:00", "low_tide_time_utc": "2026-12-17T00:10:00+00:00"}
    assert ct.is_tide_sensor("High tide at 12:44 PM", attrs)
    assert ct.tides("High tide at 12:44 PM", attrs, now) == "H,2026-12-16T12:44;L,2026-12-16T19:10"


def test_not_a_tide_sensor() -> None:
    assert not ct.is_tide_sensor("21.5", {"unit_of_measurement": "°C"})
    assert ct.tides("21.5", {}, datetime(2026, 12, 16, 9, tzinfo=NY)) == ""


def test_events_text() -> None:
    today = date(2026, 12, 16)
    events = [
        {"start": "2026-12-16T15:00:00-05:00", "end": "2026-12-16T16:00:00-05:00", "summary": "Dentist | 2nd; floor\nroom"},
        {"start": "2026-12-16", "end": "2026-12-17", "summary": "Trash day"},
        {"start": "2026-12-15", "end": "2026-12-18", "summary": "Trip"},  # (started yesterday, still on)
        {"start": "2026-12-15T10:00:00-05:00", "end": "2026-12-15T11:00:00-05:00", "summary": "Yesterday"},
        {"start": "2026-12-24", "end": "2026-12-25", "summary": "Too late"},  # (day 9)
        {"start": "2026-12-23T20:00:00+00:00", "end": "2026-12-23T21:00:00+00:00", "summary": "x" * 80},
        {"start": "bad", "summary": "Bad"},
    ]
    rows = ct.events_text(events, today, NY).split(";")
    assert rows[0] == "2026-12-15|2026-12-18|Trip"
    assert rows[1] == "2026-12-16|2026-12-17|Trash day"
    assert rows[2] == "2026-12-16T15:00|2026-12-16T16:00|Dentist / 2nd, floor room"
    assert rows[3].startswith("2026-12-23T15:00|2026-12-23T16:00|xxx") and rows[3].endswith("…")
    assert len(rows) == 4


def test_events_from_any_calendar() -> None:
    """What calendar integrations send, made sense of (calendar_tile._span)."""
    today = date(2026, 12, 16)

    def one(ev: dict) -> str:
        return ct.events_text([ev], today, NY)

    # no end / an end before the start: a timed one at its start, an all-day one its day
    assert one({"start": "2026-12-16T15:00:00-05:00", "summary": "Call"}) == "2026-12-16T15:00|2026-12-16T15:00|Call"
    assert one({"start": "2026-12-16T15:00:00-05:00", "end": "2026-12-16T14:00:00-05:00", "summary": "x"}) == "2026-12-16T15:00|2026-12-16T15:00|x"
    assert one({"start": "2026-12-16", "summary": "Day"}) == "2026-12-16|2026-12-17|Day"
    assert one({"start": "2026-12-16", "end": "2026-12-16", "summary": "Day"}) == "2026-12-16|2026-12-17|Day"
    # mixed kinds: an all-day one with a timed end, a timed one with a dated end
    assert one({"start": "2026-12-16", "end": "2026-12-17T00:00:00-05:00", "summary": "a"}) == "2026-12-16|2026-12-17|a"
    assert one({"start": "2026-12-16", "end": "2026-12-17T09:00:00-05:00", "summary": "a"}) == "2026-12-16|2026-12-18|a"
    assert one({"start": "2026-12-16T20:00:00-05:00", "end": "2026-12-17", "summary": "b"}) == "2026-12-16T20:00|2026-12-17T00:00|b"
    # whole days as midnight to midnight (home time): all day
    assert one({"start": "2026-12-16T00:00:00-05:00", "end": "2026-12-17T00:00:00-05:00", "summary": "c"}) == "2026-12-16|2026-12-17|c"
    assert one({"start": "2026-12-16T05:00:00+00:00", "end": "2026-12-18T05:00:00+00:00", "summary": "c"}) == "2026-12-16|2026-12-18|c"
    # ... but not midnight in another time zone (a real time here)
    assert one({"start": "2026-12-16T00:00:00+00:00", "end": "2026-12-17T00:00:00+00:00", "summary": "d"}) == "2026-12-15T19:00|2026-12-16T19:00|d"
    # times with no zone: the home's; datetime / date objects as well as text
    assert one({"start": "2026-12-16T09:30:00", "end": "2026-12-16T10:00:00", "summary": "e"}) == "2026-12-16T09:30|2026-12-16T10:00|e"
    assert one({"start": datetime(2026, 12, 16, 14, 0, tzinfo=UTC), "end": datetime(2026, 12, 16, 15, 0, tzinfo=UTC), "summary": "f"}) == "2026-12-16T09:00|2026-12-16T10:00|f"
    assert one({"start": date(2026, 12, 17), "end": date(2026, 12, 18), "summary": "g"}) == "2026-12-17|2026-12-18|g"
    assert one({"start": "2026-12-16T14:00:00Z", "end": "2026-12-16T15:00:00.000Z", "summary": "h"}) == "2026-12-16T09:00|2026-12-16T10:00|h"
    # names: none, not text, control characters and direction marks
    assert one({"start": "2026-12-16", "end": "2026-12-17"}) == "2026-12-16|2026-12-17|"
    assert one({"start": "2026-12-16", "end": "2026-12-17", "summary": None}) == "2026-12-16|2026-12-17|"
    assert one({"start": "2026-12-16", "end": "2026-12-17", "summary": 42}) == "2026-12-16|2026-12-17|42"
    assert one({"start": "2026-12-16", "end": "2026-12-17", "summary": "Tea\x00\x07 \u202etime\u202c\r\n"}) == "2026-12-16|2026-12-17|Tea time"
    # broken ones skipped, not the rest
    bad = [None, "x", {}, {"start": ""}, {"start": "2026-13-45"}, {"start": 5}, {"summary": "no start"}]
    assert ct.events_text([*bad, {"start": "2026-12-16", "summary": "ok"}], today, NY) == "2026-12-16|2026-12-17|ok"
    # the same one twice (a repeat sent twice): once
    twice = {"start": "2026-12-16T15:00:00-05:00", "end": "2026-12-16T16:00:00-05:00", "summary": "Dentist"}
    assert one(twice) == ct.events_text([twice, dict(twice)], today, NY)
    # a busy calendar: the first MAX_EVENTS
    many = [{"start": f"2026-12-{16 + i // 24}T{i % 24:02}:00:00-05:00", "summary": f"e{i}"} for i in range(150)]
    assert len(ct.events_text(many, today, NY).split(";")) == ct.MAX_EVENTS


def test_events_entity() -> None:
    assert ct.events_entity("calendar.family") == "sensor.room_tiles_calendar_family"


# ---- the vectors (frontend/src/core/calendar-days.test.ts) --------------------------


def _vectors() -> dict:
    holidays = {
        c: {str(y): [[d.isoformat(), k] for d, k in sorted((ct.rule_date(r, y), k) for k, r in rules)] for y in (2025, 2026, 2027, 2030)}
        for c, rules in sorted(RULES.items())
    }
    moon = []
    for tz in ("America/New_York", "Europe/Berlin", "Australia/Sydney", "America/Sao_Paulo"):
        z = ZoneInfo(tz)
        day = date(2026, 1, 1)
        phases = []
        while day < date(2027, 1, 1):
            phases.append(ct.moon_phase(*ct.day_bounds(day, z)))
            day += timedelta(days=1)
        moon.append({"tz": tz, "from": "2026-01-01", "phases": "".join(str(p) for p in phases)})
    days = [
        {"today": "2026-12-24", "tz": "America/New_York", "country": "US", "text": ct.days_text(date(2026, 12, 24), NY, RULES, "US")},
        {"today": "2026-04-01", "tz": "Europe/Berlin", "country": "DE", "text": ct.days_text(date(2026, 4, 1), ZoneInfo("Europe/Berlin"), RULES, "DE")},
        {"today": "2026-11-26", "tz": "America/Sao_Paulo", "country": "br", "text": ct.days_text(date(2026, 11, 26), ZoneInfo("America/Sao_Paulo"), RULES, "br")},
        {"today": "2026-03-01", "tz": "Australia/Sydney", "country": "", "text": ct.days_text(date(2026, 3, 1), ZoneInfo("Australia/Sydney"), RULES, "")},
    ]
    events = []
    for today, tz, evs in EVENT_CASES:
        events.append({"today": today, "tz": tz, "events": evs, "text": ct.events_text(evs, date.fromisoformat(today), ZoneInfo(tz))})
    return {
        "_about": "Generated by tests/test_calendar_tile.py from calendar_tile.py + holidays.json - do not edit; regenerate (UPDATE_VECTORS=1). "
        "holidays: each country's days per year; moon: a day's phase (calendar_tile.MOON_PHASES index), one digit a day from `from`, in `tz`; "
        "days: days_text with no sun times; events: events_text of `events` (as JSON) on `today` in `tz`.",
        "holidays": holidays,
        "moon": moon,
        "days": days,
        "events": events,
    }


# events_text's cases for the vectors (the app works out Google homes' events: core/calendar-events.ts)
_ONE = [
    {"start": "2026-12-16T15:00:00-05:00", "summary": "Call"},
    {"start": "2026-12-16T15:00:00-05:00", "end": "2026-12-16T14:00:00-05:00", "summary": "x"},
    {"start": "2026-12-16", "summary": "Day"},
    {"start": "2026-12-16", "end": "2026-12-16", "summary": "Day"},
    {"start": "2026-12-16", "end": "2026-12-17T00:00:00-05:00", "summary": "a"},
    {"start": "2026-12-16", "end": "2026-12-17T09:00:00-05:00", "summary": "a"},
    {"start": "2026-12-16T20:00:00-05:00", "end": "2026-12-17", "summary": "b"},
    {"start": "2026-12-16T00:00:00-05:00", "end": "2026-12-17T00:00:00-05:00", "summary": "c"},
    {"start": "2026-12-16T05:00:00+00:00", "end": "2026-12-18T05:00:00+00:00", "summary": "c"},
    {"start": "2026-12-16T00:00:00+00:00", "end": "2026-12-17T00:00:00+00:00", "summary": "d"},
    {"start": "2026-12-16T09:30:00", "end": "2026-12-16T10:00:00", "summary": "e"},
    {"start": "2026-12-16T14:00:00Z", "end": "2026-12-16T15:00:00.000Z", "summary": "h"},
    {"start": "2026-12-16T14:00:00.123456Z", "end": "2026-12-16T15:00Z", "summary": "i"},
    {"start": "2026-12-16 08:00", "end": "2026-12-16 08:30", "summary": "space"},
    {"start": "2026-12-16", "end": "2026-12-17"},
    {"start": "2026-12-16", "end": "2026-12-17", "summary": None},
    {"start": "2026-12-16", "end": "2026-12-17", "summary": 42},
    {"start": "2026-12-16", "end": "2026-12-17", "summary": "Tea\x00\x07 \u202etime\u202c\r\n"},
    {"start": "2026-12-16", "end": "2026-12-17", "summary": "a|b;c\u00a0 d"},
    {"start": "2026-12-16", "end": "2026-12-17", "summary": "x" * 70},
    {"start": "2026-12-16", "end": "2026-12-17", "summary": "\U0001f384" * 70},
    {"start": "2026-12-16", "end": "2026-12-17", "summary": "word " * 11 + "abcdefghij"},
]
EVENT_CASES = [
    *[("2026-12-16", "America/New_York", [ev]) for ev in _ONE],
    # broken ones skipped, not the rest; the same one twice: once
    ("2026-12-16", "America/New_York", [None, "x", {}, {"start": ""}, {"start": "2026-13-45"}, {"start": "2026-02-30"}, {"start": 5},
                                        {"summary": "no start"}, {"start": "2026-12-16T25:00"}, {"start": "2026-12-16", "summary": "ok"},
                                        {"start": "2026-12-16T15:00:00-05:00", "end": "2026-12-16T16:00:00-05:00", "summary": "Dentist"},
                                        {"start": "2026-12-16T15:00:00-05:00", "end": "2026-12-16T16:00:00-05:00", "summary": "Dentist"}]),
    # order: by start, all-day first, then by name; the 8 days only
    ("2026-12-16", "America/New_York", [
        {"start": "2026-12-17T09:00:00-05:00", "end": "2026-12-17T10:00:00-05:00", "summary": "b"},
        {"start": "2026-12-17T09:00:00-05:00", "end": "2026-12-17T09:30:00-05:00", "summary": "a"},
        {"start": "2026-12-17", "end": "2026-12-18", "summary": "z"},
        {"start": "2026-12-15", "end": "2026-12-16", "summary": "ended yesterday"},
        {"start": "2026-12-14", "end": "2026-12-19", "summary": "still on"},
        {"start": "2026-12-15T22:00:00-05:00", "end": "2026-12-16T01:00:00-05:00", "summary": "past midnight"},
        {"start": "2026-12-15T22:00:00-05:00", "end": "2026-12-16T00:00:00-05:00", "summary": "ends at midnight"},
        {"start": "2026-12-16T00:00:00-05:00", "summary": "at midnight"},
        {"start": "2026-12-23T23:59:00-05:00", "summary": "last minute"},
        {"start": "2026-12-24", "end": "2026-12-25", "summary": "too late"},
        {"start": "2026-12-24T00:00:00-05:00", "summary": "too late too"},
    ]),
    # clocks change: New York in spring, Berlin in autumn, Sydney, Sao Paulo
    ("2026-03-07", "America/New_York", [
        {"start": "2026-03-08T01:30:00", "end": "2026-03-08T03:30:00", "summary": "over the change"},
        {"start": "2026-03-08T00:00:00-05:00", "end": "2026-03-09T00:00:00-04:00", "summary": "the short day"},
        {"start": "2026-03-08T00:00:00-05:00", "end": "2026-03-09T00:00:00-05:00", "summary": "not whole days"},
        {"start": "2026-03-14", "end": "2026-03-15", "summary": "last day"},
        {"start": "2026-03-15", "end": "2026-03-16", "summary": "out"},
    ]),
    ("2026-10-24", "Europe/Berlin", [
        {"start": "2026-10-25T02:30:00+02:00", "end": "2026-10-25T02:30:00+01:00", "summary": "twice 2:30"},
        {"start": "2026-10-25T00:00:00+02:00", "end": "2026-10-26T00:00:00+01:00", "summary": "the long day"},
        {"start": "2026-10-24T22:00:00Z", "end": "2026-10-25T23:00:00Z", "summary": "as UTC"},
        {"start": "2026-10-31T23:00:00Z", "summary": "last"},
    ]),
    ("2026-04-04", "Australia/Sydney", [
        {"start": "2026-04-05T02:30:00", "summary": "the repeated hour"},
        {"start": "2026-04-04T13:00:00Z", "end": "2026-04-05T14:00:00Z", "summary": "a whole day in UTC"},
        {"start": "2026-04-03T13:00:00Z", "end": "2026-04-04T13:00:00Z", "summary": "yesterday"},
    ]),
    ("2026-11-26", "America/Sao_Paulo", [
        {"start": "2026-11-26T12:00:00-03:00", "end": "2026-11-26T13:00:00-03:00", "summary": "Almoço"},
        {"start": "2026-11-27", "end": "2026-11-29", "summary": "Feriado"},
    ]),
    # a busy calendar: the first MAX_EVENTS
    ("2026-12-16", "America/New_York", [{"start": f"2026-12-{16 + i // 24}T{i % 24:02}:00:00-05:00", "summary": f"e{i:03}"} for i in range(150)]),
]


def test_vectors_are_current() -> None:
    want = _vectors()
    if os.environ.get("UPDATE_VECTORS"):
        VECTORS.write_text(json.dumps(want, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    assert json.loads(VECTORS.read_text(encoding="utf-8")) == want
