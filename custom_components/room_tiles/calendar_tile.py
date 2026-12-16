"""The calendar tile's texts - what the panels and the dashboard show (sensor.py
CalendarDaysSensor, CalendarEventsSensor). Pure functions, no Home Assistant:

- holidays: holidays.json's rules for a country (the one HA is set to);
- the moon's phase on a day (the principal phases' times worked out here -
  Meeus, Astronomical Algorithms ch. 49 - nothing fetched);
- tides from a tide sensor (NOAA Tides, WorldTides);
- a calendar's events as one text.

MIRRORED: frontend/src/core/calendar.ts (holidays, moon - the app's Google
homes work them out on the tablet) - a change here must be made there too
(tests/vectors/calendar.json checks both).
"""

from __future__ import annotations

import json
import math
import re
from collections.abc import Iterable
from datetime import UTC, date, datetime, time, timedelta, tzinfo
from pathlib import Path
from typing import Any

DAYS = 8  # today and the next 7
WEEKDAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
# the moon's 8 phases (frontend/i18n: moon.<name>; the icons moon_<name>)
MOON_PHASES = (
    "new_moon", "waxing_crescent", "first_quarter", "waxing_gibbous",
    "full_moon", "waning_gibbous", "last_quarter", "waning_crescent",
)
MAX_EVENTS = 80  # (a calendar's events for the 8 days: the panels keep them all)
MAX_SUMMARY = 60  # (characters of an event's name)
MAX_TIDES = 4
# Room Tiles' sensors for calendar tiles (sensor.py)
DAYS_ENTITY = "sensor.room_tiles_calendar"
DAYS_ID = "calendar_days"
RULES_FILE = Path(__file__).parent / "holidays.json"


def events_entity(calendar: str) -> str:
    """A calendar's events sensor (calendar.family -> sensor.room_tiles_calendar_family)."""
    return f"{DAYS_ENTITY}_{calendar.split('.', 1)[-1]}"


# ---- holidays -----------------------------------------------------------------


def read_rules() -> dict[str, list[tuple[str, str]]]:
    """holidays.json, read (blocking: from the executor)."""
    return load_rules(RULES_FILE.read_text(encoding="utf-8"))


def load_rules(text: str) -> dict[str, list[tuple[str, str]]]:
    """holidays.json's countries: {code: [(name key, rule), ...]}."""
    raw = json.loads(text).get("countries") or {}
    return {c: [(str(k), str(r)) for k, r in rules] for c, rules in raw.items()}


def easter(year: int) -> date:
    """Western Easter Sunday (the Gregorian computus)."""
    a, b, c = year % 19, year // 100, year % 100
    d, e = b // 4, b % 4
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = c // 4, c % 4
    l = (32 + 2 * e + 2 * i - h - k) % 7  # noqa: E741
    m = (a + 11 * h + 22 * l) // 451
    month = (h + l - 7 * m + 114) // 31
    day = (h + l - 7 * m + 114) % 31 + 1
    return date(year, month, day)


def rule_date(rule: str, year: int) -> date:
    """A rule's day in `year` (holidays.json "_about" has the rules)."""
    if rule.startswith("easter"):
        return easter(year) + timedelta(days=int(rule[6:]))
    parts = rule.split()
    if len(parts) == 1:
        m, d = parts[0].split("-")
        return date(year, int(m), int(d))
    if len(parts) == 2:  # "MM-DD wd<" / "MM-DD wd>"
        m, d = parts[0].split("-")
        base = date(year, int(m), int(d))
        wd = WEEKDAYS.index(parts[1][:3])
        if parts[1][3] == "<":
            return base - timedelta(days=(base.weekday() - wd) % 7)
        return base + timedelta(days=(wd - base.weekday()) % 7)
    month, wd, n = int(parts[0]), WEEKDAYS.index(parts[1]), int(parts[2])
    if n > 0:
        first = date(year, month, 1)
        return first + timedelta(days=(wd - first.weekday()) % 7 + 7 * (n - 1))
    last = date(year + (month == 12), month % 12 + 1, 1) - timedelta(days=1)
    return last - timedelta(days=(last.weekday() - wd) % 7)


def holidays_on(rules: dict[str, list[tuple[str, str]]], country: str | None, day: date) -> list[str]:
    """The holidays (their name keys) on `day` in `country` ([]: none, or a
    country without rules)."""
    return [key for key, rule in rules.get((country or "").upper(), []) if rule_date(rule, day.year) == day]


# ---- the moon -----------------------------------------------------------------

_JD_UNIX = 2440587.5  # (the Julian day of 1970-01-01 00:00 UTC)


def _jd(t: datetime) -> float:
    return t.timestamp() / 86400 + _JD_UNIX


def phase_time(k: float) -> float:
    """The Julian day (TT; within a few minutes) of the principal phase at
    lunation `k`: an integer a new moon, +.25 first quarter, +.5 full moon,
    +.75 last quarter (k 0: the new moon of 2000-01-06)."""
    T = k / 1236.85
    jde = 2451550.09766 + 29.530588861 * k + 0.00015437 * T**2 - 0.00000015 * T**3 + 0.00000000073 * T**4
    r = math.radians
    E = 1 - 0.002516 * T - 0.0000074 * T**2
    M = r(2.5534 + 29.1053567 * k - 0.0000014 * T**2 - 0.00000011 * T**3)
    Mp = r(201.5643 + 385.81693528 * k + 0.0107582 * T**2 + 0.00001238 * T**3 - 0.000000058 * T**4)
    F = r(160.7108 + 390.67050284 * k - 0.0016118 * T**2 - 0.00000227 * T**3 + 0.000000011 * T**4)
    O = r(124.7746 - 1.56375588 * k + 0.0020672 * T**2 + 0.00000215 * T**3)  # noqa: E741
    s = math.sin
    q = round((k - math.floor(k)) * 4) % 4
    if q in (0, 2):
        a = (-0.4072, 0.17241, 0.01608, 0.01039, 0.00739, -0.00514, 0.00208) if q == 0 else (-0.40614, 0.17302, 0.01614, 0.01043, 0.00734, -0.00515, 0.00209)
        jde += (
            a[0] * s(Mp) + a[1] * E * s(M) + a[2] * s(2 * Mp) + a[3] * s(2 * F) + a[4] * E * s(Mp - M)
            + a[5] * E * s(Mp + M) + a[6] * E * E * s(2 * M) - 0.00111 * s(Mp - 2 * F) - 0.00057 * s(Mp + 2 * F)
            + 0.00056 * E * s(2 * Mp + M) - 0.00042 * s(3 * Mp) + 0.00042 * E * s(M + 2 * F)
            + 0.00038 * E * s(M - 2 * F) - 0.00024 * E * s(2 * Mp - M) - 0.00017 * s(O)
        )
    else:
        c = math.cos
        jde += (
            -0.62801 * s(Mp) + 0.17172 * E * s(M) - 0.01183 * E * s(Mp + M) + 0.00862 * s(2 * Mp)
            + 0.00804 * s(2 * F) + 0.00454 * E * s(Mp - M) + 0.00204 * E * E * s(2 * M) - 0.0018 * s(Mp - 2 * F)
            - 0.0007 * s(Mp + 2 * F) - 0.0004 * s(3 * Mp) - 0.00034 * E * s(2 * Mp - M) + 0.00032 * E * s(M + 2 * F)
            + 0.00032 * E * s(M - 2 * F) - 0.00028 * E * E * s(Mp + 2 * M) + 0.00027 * E * s(2 * Mp + M)
            - 0.00017 * s(O)
        )
        w = 0.00306 - 0.00038 * E * c(M) + 0.00026 * c(Mp) - 0.00002 * c(Mp - M) + 0.00002 * c(Mp + M) + 0.00002 * c(2 * F)
        jde += w if q == 1 else -w
    return jde


def moon_phase(start: datetime, end: datetime) -> int:
    """The moon's phase for a day (`start` - `end`: the day in the home's
    time zone): a principal phase (new, first quarter, full, last quarter)
    when it falls in the day, else the one between - an index of MOON_PHASES."""
    j0, j1 = _jd(start), _jd(end)
    k = math.floor((j0 - 2451550.09766) / 29.530588861 * 4) / 4 - 0.5
    last = None
    for i in range(6):  # (the principal phases around the day)
        kk = k + i * 0.25
        jde = phase_time(kk)
        q = round((kk - math.floor(kk)) * 4) % 4
        if j0 <= jde < j1:
            return q * 2
        if jde < j0:
            last = q
    return ((last if last is not None else 0) * 2 + 1) % 8


# ---- tides --------------------------------------------------------------------

_TIDE_STATE = re.compile(r"^\s*(High|Low) tide at (\d{1,2}):(\d{2})\s*([AP]M)\s*$", re.I)


def is_tide_sensor(state: str | None, attrs: dict[str, Any]) -> bool:
    """A tide sensor (NOAA Tides, WorldTides): its next high and low tide."""
    keys = set(attrs)
    return bool(
        ({"high_tide_time", "low_tide_time"} <= keys or {"high_tide_time_utc", "low_tide_time_utc"} <= keys)
        or (state and _TIDE_STATE.match(state))
    )


def tides(state: str | None, attrs: dict[str, Any], now: datetime) -> str:
    """The next tides: "H,2026-12-16T12:44;L,2026-12-16T19:10" (H high, L
    low; times in `now`'s time zone; only ones from an hour ago on)."""
    tz = now.tzinfo
    found: list[tuple[datetime, str]] = []
    m = _TIDE_STATE.match(state or "")
    if m:  # (NOAA: the next one is only in the state - "High tide at 6:45 PM")
        hour = int(m.group(2)) % 12 + (12 if m.group(4).upper() == "PM" else 0)
        t = datetime.combine(now.date(), time(hour, int(m.group(3))), tz)
        if t < now - timedelta(hours=1):
            t += timedelta(days=1)
        found.append((t, m.group(1)[0].upper()))
    for kind, key in (("H", "high_tide_time"), ("L", "low_tide_time")):
        for suffix, local in (("", True), ("_utc", False)):
            v = attrs.get(key + suffix)
            if not isinstance(v, str) or not v:
                continue
            try:
                t = datetime.fromisoformat(v.replace("Z", "+00:00"))
            except ValueError:
                continue
            t = t.replace(tzinfo=tz) if t.tzinfo is None and local else t.replace(tzinfo=t.tzinfo or UTC)
            found.append((t.astimezone(tz), kind))
    out: list[str] = []
    seen: set[tuple[str, str]] = set()
    for t, kind in sorted(found):
        stamp = t.strftime("%Y-%m-%dT%H:%M")
        if t < now - timedelta(hours=1) or (kind, stamp) in seen:
            continue
        seen.add((kind, stamp))
        out.append(f"{kind},{stamp}")
    return ";".join(out[:MAX_TIDES])


# ---- the days -----------------------------------------------------------------


def day_bounds(day: date, tz: tzinfo) -> tuple[datetime, datetime]:
    start = datetime.combine(day, time(0), tz)
    return start, datetime.combine(day + timedelta(days=1), time(0), tz)


def days_text(today: date, tz: tzinfo, rules: dict[str, list[tuple[str, str]]], country: str | None, sun: Any = None) -> str:
    """Today and the next 7 days: "2026-12-16,3,christmas+...,07:02,17:31;..."
    - the date, the moon's phase (MOON_PHASES index), the holidays (keys,
    "+" between), sunrise and sunset ("" where unknown). `sun(day)`: that
    day's (sunrise, sunset) as datetimes, or None (Google homes: no place)."""
    out = []
    for i in range(DAYS):
        day = today + timedelta(days=i)
        moon = moon_phase(*day_bounds(day, tz))
        rise = sets = ""
        if sun is not None:
            r, s = sun(day)
            rise = r.astimezone(tz).strftime("%H:%M") if r else ""
            sets = s.astimezone(tz).strftime("%H:%M") if s else ""
        out.append(f"{day.isoformat()},{moon},{'+'.join(holidays_on(rules, country, day))},{rise},{sets}")
    return ";".join(out)


# ---- events -------------------------------------------------------------------


# control characters and text-direction marks (they'd turn a line around)
_CONTROL = re.compile("[\x00-\x1f\x7f-\x9f\u200e\u200f\u202a-\u202e\u2066-\u2069]")


def _clean(text: Any) -> str:
    """An event's name, safe in the text: no | ; line breaks or control
    characters, at most MAX_SUMMARY characters ("": none - the tile says
    "Event")."""
    s = " ".join(_CONTROL.sub(" ", str(text or "")).replace("|", "/").replace(";", ",").split())
    return s if len(s) <= MAX_SUMMARY else s[: MAX_SUMMARY - 1].rstrip() + "…"


def _when(v: Any, tz: tzinfo) -> tuple[datetime, str] | None:
    """An event's start / end: (its time, its text - "2026-12-16" all day,
    "2026-12-16T15:00" a time, in the home's time zone)."""
    if isinstance(v, datetime):
        t = v if v.tzinfo else v.replace(tzinfo=tz)
        t = t.astimezone(tz)
        return t, t.strftime("%Y-%m-%dT%H:%M")
    if isinstance(v, date):
        return datetime.combine(v, time(0), tz), v.isoformat()
    if not isinstance(v, str) or not v:
        return None
    try:
        if len(v) == 10:
            d = date.fromisoformat(v)
            return datetime.combine(d, time(0), tz), d.isoformat()
        return _when(datetime.fromisoformat(v.replace("Z", "+00:00")), tz)
    except ValueError:
        return None


def _day(d: date, tz: tzinfo) -> tuple[datetime, str]:
    return datetime.combine(d, time(0), tz), d.isoformat()


def _span(ev: dict[str, Any], tz: tzinfo) -> tuple[tuple[datetime, str], tuple[datetime, str]] | None:
    """An event's start and end, the same kind both (dated / timed) - what
    calendars send, made sense of: no end or one before the start; an
    all-day one ending on its own day or with a time; whole days given as
    midnight to midnight (all day)."""
    s, e = _when(ev.get("start"), tz), _when(ev.get("end"), tz)
    if s is None:
        return None
    if e is None:
        e = s
    if len(s[1]) == 10:  # all day: the end a later date (exclusive)
        if len(e[1]) != 10:  # (a time: its day - the next one once past midnight)
            e = _day(e[0].date() + timedelta(days=0 if e[0].time() == time(0) else 1), tz)
        if e[0] <= s[0]:
            e = _day(s[0].date() + timedelta(days=1), tz)
        return s, e
    if len(e[1]) == 10:  # (a date: its midnight)
        e = (e[0], e[0].strftime("%Y-%m-%dT%H:%M"))
    if e[0] < s[0]:
        e = s
    if s[0].time() == time(0) and e[0].time() == time(0) and e[0] > s[0]:
        return _day(s[0].date(), tz), _day(e[0].date(), tz)  # (midnight to midnight: all day)
    return s, e


def events_text(events: Iterable[dict[str, Any]], today: date, tz: tzinfo) -> str:
    """A calendar's events from today on (HA's calendar.get_events):
    "start|end|name;..." in start order - all-day ones dated, others with
    their time; the same one twice only once; at most MAX_EVENTS."""
    first = datetime.combine(today, time(0), tz)
    last = first + timedelta(days=DAYS)
    rows = []
    seen: set[tuple[str, str, str]] = set()
    for ev in events:
        if not isinstance(ev, dict) or (span := _span(ev, tz)) is None:
            continue
        s, e = span
        if s[0] >= last or not (e[0] > first or first <= s[0] == e[0]):
            continue  # (not in the 8 days)
        row = (s[1], e[1], _clean(ev.get("summary")))
        if row in seen:
            continue
        seen.add(row)
        rows.append((s[0], *row))
    rows.sort(key=lambda r: (r[0], len(r[1]) != 10, r[3]))
    return ";".join(f"{s}|{e}|{name}" for _t, s, e, name in rows[:MAX_EVENTS])
