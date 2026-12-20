"""The weather tile's data (pure: no HA objects - sensor.py WeatherSensor
feeds it): a weather entity's weather now, today's high, the overnight low and what's
coming, as the short texts the panels and the dashboard read.

A weather tile's entity is the HA weather entity; these texts are on Room
Tiles' own sensor for it, `helper_entity(weather)`. The Home weather tile's
entity is Room Tiles' own HOME_WEATHER sensor itself (the home's forecast -
Settings.idle_weather - with the temperature of a sensor outside when one is
picked - Settings.home_temperature): the same texts.

- `now`:   "icon|temperature|high|low|unit" (not `tile`: a sensor with a `tile`
  attribute is an appliance / pool tile - the published contract)
- `hours`: "hour,icon,temperature,chance;..." - the next 12 hours (hour
  0-23, the home's time; chance = the chance of rain or snow in percent,
  only for an hour whose icon shows it - WET - and the weather entity
  gives one, else empty)
- `days`:  "weekday,icon,high,low;..." - today and the next 6 days
  (weekday 0 = Sunday, as the clock's names: wording clock.weekdays)

Temperatures are whole numbers in HA's unit (`unit`: "°F" / "°C"); a value
the weather entity doesn't have is empty. Icons are Room Tiles' own names
(ICONS) - night versions where the sun is down."""

from __future__ import annotations

from collections.abc import Callable
from datetime import date, datetime, timedelta
from typing import Any

# MIRRORED: frontend/src/weather.ts helperEntity / HOME_WEATHER and firmware
# board_weather.cpp weather_helper_ - a change here must be made there too
HELPER_PREFIX = "sensor.room_tiles_weather_"
HOME_WEATHER = "sensor.room_tiles_home_weather"


def helper_entity(weather_entity: str) -> str:
    """Room Tiles' own sensor for a weather entity: what its tile reads
    (Home weather: its own sensor)."""
    if weather_entity == HOME_WEATHER:
        return HOME_WEATHER
    return HELPER_PREFIX + weather_entity.split(".", 1)[-1]


# HA's 15 conditions on Room Tiles' 12 icons (close ones share one)
ICONS: dict[str, str] = {
    "sunny": "sunny",
    "clear-night": "clear_night",
    "partlycloudy": "partly_cloudy",
    "cloudy": "cloudy",
    "fog": "fog",
    "rainy": "rainy",
    "pouring": "rainy",
    "snowy": "snowy",
    "snowy-rainy": "sleet",
    "hail": "sleet",
    "lightning": "lightning",
    "lightning-rainy": "lightning",
    "windy": "windy",
    "windy-variant": "windy",
    "exceptional": "exceptional",
}
# with the sun down
NIGHT = {"sunny": "clear_night", "partly_cloudy": "partly_cloudy_night"}
ICON_NAMES = ("sunny", "clear_night", "partly_cloudy", "partly_cloudy_night", "cloudy", "fog", "rainy",
              "snowy", "sleet", "lightning", "windy", "exceptional")

# the icons that show rain or snow: their hours say how likely it is
WET = frozenset({"rainy", "snowy", "sleet", "lightning"})

HOURS = 12
DAYS = 7


def icon(condition: str | None, night: bool = False) -> str:
    """Room Tiles' icon for an HA condition ("" for none it knows)."""
    name = ICONS.get(condition or "", "")
    return NIGHT.get(name, name) if night else name


def _num(v: Any) -> str:
    """A temperature as a whole number ("" if it isn't one)."""
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        return ""
    return str(int(round(float(v))))


def _chance(v: Any) -> str:
    """A chance in percent as a whole number 0-100 ("" if it isn't one)."""
    n = _num(v)
    return str(max(0, min(100, int(n)))) if n else ""


def _when(v: Any, tz: Any) -> datetime | None:
    """A forecast's time in the home's time zone (None if it has none)."""
    if not isinstance(v, str):
        return None
    try:
        t = datetime.fromisoformat(v.replace("Z", "+00:00"))
    except ValueError:
        return None
    if t.tzinfo is None:
        t = t.replace(tzinfo=tz)
    return t.astimezone(tz)


def _day(v: Any, tz: Any) -> date | None:
    """The calendar day a daily forecast is for. A time of exactly midnight
    names its day as written (some services give a day as midnight UTC - in
    the home's time zone that's the evening before); any other time: its day
    in the home's time zone."""
    if not isinstance(v, str):
        return None
    try:
        t = datetime.fromisoformat(v.replace("Z", "+00:00"))
    except ValueError:
        return None
    if (t.hour, t.minute, t.second) == (0, 0, 0):
        return t.date()
    if t.tzinfo is None:
        t = t.replace(tzinfo=tz)
    return t.astimezone(tz).date()


def from_twice_daily(periods: list[dict[str, Any]] | None, tz: Any) -> list[dict[str, Any]] | None:
    """A day-and-night forecast (e.g. the US National Weather Service's - it
    has no daily one) as a daily one: each day's high from its daytime part,
    its low from the night after, its condition the daytime's (else the
    night's). None for none."""
    if not periods:
        return None
    days: dict[date, dict[str, Any]] = {}
    for f in periods:
        if not isinstance(f, dict):
            continue
        t = _when(f.get("datetime"), tz)
        if t is None:
            continue
        d = days.setdefault(t.date(), {"datetime": t.date().isoformat()})
        part = "day" if f.get("is_daytime", t.hour < 18) else "night"
        if part == "day" or "condition" not in d:
            d["condition"] = f.get("condition")
        d["temperature" if part == "day" else "templow"] = f.get("temperature")
    return [days[k] for k in sorted(days)]


def _today_range(today: date, daily: list[dict[str, Any]], hourly: list[dict[str, Any]], now_temp: Any,
                 tz: Any) -> tuple[str, str]:
    """Today's high and low: the daily forecast's for today, gaps filled from
    the hourly forecast's rest of today and the temperature now."""
    high = low = ""
    for f in daily:
        if _day(f.get("datetime"), tz) == today:
            high, low = _num(f.get("temperature")), _num(f.get("templow"))
            break
    if high and low:
        return high, low
    temps = [float(f["temperature"]) for f in hourly
             if (t := _when(f.get("datetime"), tz)) is not None and t.date() == today and _num(f.get("temperature"))]
    if temps and _num(now_temp):
        temps.append(float(now_temp))  # (no forecast for today: no high / low)
    if temps:
        high = high or _num(max(temps))
        low = low or _num(min(temps))
    return high, low


MORNING = 7  # the overnight low runs until this hour


def _overnight_low(now: datetime, hourly: list[dict[str, Any]], now_temp: Any) -> str:
    """The low as people know it: the coldest from now until the next 7 AM -
    tonight's, or after midnight the night we're in - from the hourly
    forecast and the temperature now. Every weather service the same way
    (their own "today's low" differs: until midnight, or the night after).
    "" when the hourly forecast doesn't reach that far."""
    tz = now.tzinfo
    end = now.replace(hour=MORNING, minute=0, second=0, microsecond=0)
    if now >= end:
        end += timedelta(days=1)
    temps: list[float] = []
    reaches = False
    for f in hourly:
        t = _when(f.get("datetime"), tz)
        if t is None or not _num(f.get("temperature")):
            continue
        if t >= end - timedelta(hours=1):
            reaches = True
        if now - timedelta(hours=1) < t <= end:
            temps.append(float(f["temperature"]))
    if not reaches or not temps:
        return ""
    if _num(now_temp):
        temps.append(float(now_temp))
    return _num(min(temps))


def summarize(
    state: str | None,
    attrs: dict[str, Any],
    daily: list[dict[str, Any]] | None,
    hourly: list[dict[str, Any]] | None,
    now: datetime,
    is_night: Callable[[datetime], bool] | None = None,
) -> dict[str, str]:
    """The helper sensor's texts (see the module) for a weather entity's state
    and attributes and its forecasts (None: it has none of that kind). `now`
    is in the home's time zone; `is_night(t)`: the sun is down at t."""
    tz = now.tzinfo
    daily = [f for f in daily or [] if isinstance(f, dict)]
    hourly = [f for f in hourly or [] if isinstance(f, dict)]
    night = is_night or (lambda _t: False)
    temp = attrs.get("temperature")
    high, low = _today_range(now.date(), daily, hourly, temp, tz)
    low = _overnight_low(now, hourly, temp) or low  # (else the service's own)
    unit = attrs.get("temperature_unit") or ""
    now_icon = icon(state, night(now)) if state not in (None, "unknown", "unavailable") else ""
    tile = "|".join((now_icon, _num(temp), high, low, unit))

    start = now.replace(minute=0, second=0, microsecond=0) + timedelta(hours=1)
    hours: list[str] = []
    for f in hourly:
        t = _when(f.get("datetime"), tz)
        if t is None or t < start:
            continue
        ic = icon(f.get("condition"), night(t))
        chance = _chance(f.get("precipitation_probability")) if ic in WET else ""
        hours.append(f"{t.hour},{ic},{_num(f.get('temperature'))},{chance}")
        if len(hours) == HOURS:
            break

    days: list[str] = []
    seen: set[date] = set()
    for f in daily:
        d = _day(f.get("datetime"), tz)
        if d is None or d < now.date() or d in seen:
            continue
        if not seen and d != now.date():
            # (the forecast starts tomorrow - late in the day some do): today
            # first all the same, from the weather now - the first day is
            # always today ("Today" on the panels and the dashboard)
            seen.add(now.date())
            days.append(f"{(now.weekday() + 1) % 7},{icon(state) if now_icon else ''},{high},{low}")
        seen.add(d)
        hi, lo = _num(f.get("temperature")), _num(f.get("templow"))
        if d == now.date():
            hi, lo = high, low  # (today's: the same as the tile's)
        days.append(f"{(d.weekday() + 1) % 7},{icon(f.get('condition'))},{hi},{lo}")
        if len(days) >= DAYS:
            break
    credit = attrs.get("attribution")
    return {"now": tile, "hours": ";".join(hours), "days": ";".join(days),
            "credit": credit if isinstance(credit, str) else ""}
