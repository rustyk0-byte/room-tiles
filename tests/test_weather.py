"""The weather tile's texts (weather.py summarize)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from custom_components.room_tiles.weather import ICON_NAMES, ICONS, NIGHT, from_twice_daily, helper_entity, icon, summarize

TZ = timezone(timedelta(hours=-5))
NOW = datetime(2026, 12, 15, 10, 20, tzinfo=TZ)  # a Tuesday


def at(day: int, hour: int) -> str:
    """A forecast time in UTC, as providers give it."""
    return datetime(2026, 12, day, hour, tzinfo=TZ).astimezone(timezone.utc).isoformat()


DAILY = [
    {"datetime": at(15, 12), "condition": "rainy", "temperature": 74.4, "templow": 61.6},
    {"datetime": at(16, 12), "condition": "partlycloudy", "temperature": 70, "templow": 55},
    {"datetime": at(17, 12), "condition": "sunny", "temperature": 68.5, "templow": 50},
]
HOURLY = [{"datetime": at(15, h), "condition": "cloudy", "temperature": 60 + h} for h in range(10, 24)] + [
    {"datetime": at(16, h), "condition": "clear-night", "temperature": 58} for h in range(0, 6)
]
ATTRS = {"temperature": 71.6, "temperature_unit": "°F"}


def test_helper_entity() -> None:
    assert helper_entity("weather.forecast_home") == "sensor.room_tiles_weather_forecast_home"


def test_every_condition_has_an_icon() -> None:
    assert set(ICONS.values()) | set(NIGHT.values()) == set(ICON_NAMES)
    assert icon("pouring") == "rainy"
    assert icon("sunny", night=True) == "clear_night"
    assert icon("partlycloudy", night=True) == "partly_cloudy_night"
    assert icon("rainy", night=True) == "rainy"
    assert icon("something-new") == ""
    assert icon(None) == ""


def test_the_tile() -> None:
    t = summarize("rainy", ATTRS, DAILY, HOURLY, NOW)
    assert t["now"] == "rainy|72|74|62|°F"


def test_the_next_12_hours_from_the_next_full_hour() -> None:
    t = summarize("rainy", ATTRS, DAILY, HOURLY, NOW)
    hours = t["hours"].split(";")
    assert len(hours) == 12
    assert hours[0] == "11,cloudy,71,"
    assert hours[-1] == "22,cloudy,82,"


def test_night_icons_where_the_sun_is_down() -> None:
    night = lambda t: t.hour >= 17 or t.hour < 7  # noqa: E731
    t = summarize("sunny", ATTRS, DAILY, HOURLY, NOW.replace(hour=18), night)
    assert t["now"].startswith("clear_night|")
    assert t["hours"].split(";")[0] == "19,cloudy,79,"  # (cloudy has no night icon)
    assert "0,clear_night,58," in t["hours"]


def test_days_from_today() -> None:
    t = summarize("rainy", ATTRS, DAILY, HOURLY, NOW)
    assert t["days"] == "2,rainy,74,62;3,partly_cloudy,70,55;4,sunny,68,50"  # (0 = Sunday)  # (68.5 rounds to even)


def test_past_days_are_left_out() -> None:
    t = summarize("rainy", ATTRS, DAILY, HOURLY, NOW + timedelta(days=1))
    assert t["days"].startswith("3,partly_cloudy,")


def test_no_daily_forecast_today_from_the_hours_and_now() -> None:
    t = summarize("cloudy", ATTRS, None, HOURLY, NOW)
    # today's hours run 60+10 .. 60+23; the temperature now (71.6) is in that range
    assert t["now"] == "cloudy|72|83|70|°F"
    assert t["days"] == ""


def test_a_daily_forecast_without_a_low() -> None:
    daily = [{"datetime": at(15, 12), "condition": "sunny", "temperature": 90}]
    t = summarize("sunny", ATTRS, daily, HOURLY, NOW)
    assert t["now"] == "sunny|72|90|70|°F"


def test_no_forecast_at_all() -> None:
    t = summarize("sunny", {"temperature": 20.4, "temperature_unit": "°C"}, None, None, NOW)
    assert t == {"now": "sunny|20|||°C", "hours": "", "days": "", "credit": ""}  # (no forecast: no high / low)


def test_unavailable() -> None:
    t = summarize("unavailable", {}, None, None, NOW)
    assert t == {"now": "||||", "hours": "", "days": "", "credit": ""}


def test_bad_entries_are_skipped() -> None:
    hourly = [{"datetime": "not a time", "temperature": 1}, "junk", {"temperature": 2},
              {"datetime": at(15, 12), "condition": "fog", "temperature": "warm"}]
    t = summarize("fog", ATTRS, [], hourly, NOW)
    assert t["hours"] == "12,fog,,"


def test_every_icon_has_its_pictures() -> None:
    """The packer makes every icon's panel pictures; each has a master."""
    from custom_components.room_tiles.themes.panel import MASTERS, WEATHER_ICONS

    assert WEATHER_ICONS == ICON_NAMES
    for n in ICON_NAMES:
        assert (MASTERS / "ui" / f"weather_{n}.png").exists()


def test_the_providers_credit() -> None:
    t = summarize("sunny", {**ATTRS, "attribution": "Weather forecast from met.no"}, None, None, NOW)
    assert t["credit"] == "Weather forecast from met.no"


def test_a_wet_hour_says_how_likely() -> None:
    """The chance of rain / snow: only on an hour whose icon shows it."""
    hourly = [
        {"datetime": at(15, 11), "condition": "pouring", "temperature": 60, "precipitation_probability": 83.6},
        {"datetime": at(15, 12), "condition": "snowy-rainy", "temperature": 33, "precipitation_probability": 140},
        {"datetime": at(15, 13), "condition": "lightning-rainy", "temperature": 70},  # (no chance given)
        {"datetime": at(15, 14), "condition": "cloudy", "temperature": 61, "precipitation_probability": 30},
    ]
    t = summarize("rainy", ATTRS, [], hourly, NOW)
    assert t["hours"].split(";") == ["11,rainy,60,84", "12,sleet,33,100", "13,lightning,70,", "14,cloudy,61,"]


def test_a_day_given_as_midnight_utc_is_that_day() -> None:
    """Midnight UTC is the evening before at home: a day named so is still that day."""
    daily = [{"datetime": f"2026-12-{d}T00:00:00+00:00", "condition": "sunny", "temperature": 70 + d, "templow": 50}
             for d in (15, 16, 17)]
    t = summarize("sunny", ATTRS, daily, [], NOW)
    assert t["days"].split(";") == ["2,sunny,85,50", "3,sunny,86,50", "4,sunny,87,50"]
    assert t["now"] == "sunny|72|85|50|°F"


def test_a_forecast_that_starts_tomorrow_still_starts_with_today() -> None:
    daily = [{"datetime": at(16, 12), "condition": "rainy", "temperature": 70, "templow": 55}]
    t = summarize("cloudy", ATTRS, daily, HOURLY, NOW)
    days = t["days"].split(";")
    assert days[0].startswith("2,cloudy,")  # (Tuesday: today, from the weather now)
    assert days[1] == "3,rainy,70,55"


def test_day_and_night_periods_make_days() -> None:
    """A twice-daily forecast (no daily one): the day's high, the night after's low."""
    periods = [
        {"datetime": at(15, 6), "is_daytime": True, "condition": "rainy", "temperature": 68},
        {"datetime": at(15, 18), "is_daytime": False, "condition": "clear-night", "temperature": 49},
        {"datetime": at(16, 6), "is_daytime": True, "condition": "sunny", "temperature": 71},
        {"datetime": at(16, 18), "is_daytime": False, "condition": "cloudy", "temperature": 52},
        {"datetime": at(17, 18), "is_daytime": False, "condition": "fog", "temperature": 45},  # (its day gone by)
    ]
    daily = from_twice_daily(periods, TZ)
    t = summarize("rainy", ATTRS, daily, [], NOW)
    assert t["days"].split(";") == ["2,rainy,68,49", "3,sunny,71,52", "4,fog,,45"]
    assert from_twice_daily(None, TZ) is None and from_twice_daily([], TZ) is None


def test_the_low_is_the_overnight_low() -> None:
    """Every service alike: the coldest from now to 7 AM - not the service's
    own "today's low" (Met.no's runs to midnight)."""
    evening = datetime(2026, 12, 15, 18, 30, tzinfo=TZ)
    daily = [{"datetime": at(15, 12), "condition": "rainy", "temperature": 84, "templow": 70}]
    hourly = [{"datetime": at(15, h), "condition": "cloudy", "temperature": 72 - (h - 19)} for h in range(19, 24)] + [
        {"datetime": at(16, h), "condition": "cloudy", "temperature": 63 - h} for h in range(0, 10)
    ]  # (down to 59 at 4 AM, then 58... at 5 AM - the last hour counted is 7 AM: 56)
    t = summarize("cloudy", {"temperature": 74, "temperature_unit": "°F"}, daily, hourly, evening)
    assert t["now"] == "cloudy|74|84|56|°F"
    assert t["days"].split(";")[0] == "2,rainy,84,56"  # (today's day: the same)


def test_after_midnight_the_night_we_are_in() -> None:
    late = datetime(2026, 12, 16, 1, 30, tzinfo=TZ)
    hourly = [{"datetime": at(16, h), "condition": "cloudy", "temperature": 60 - h} for h in range(2, 12)]
    t = summarize("cloudy", {"temperature": 61, "temperature_unit": "°F"}, [], hourly, late)
    assert t["now"].split("|")[3] == "53"  # (7 AM's 53, not 11 AM's 49)


def test_hours_that_stop_short_leave_the_services_low() -> None:
    evening = datetime(2026, 12, 15, 18, 30, tzinfo=TZ)
    daily = [{"datetime": at(15, 12), "condition": "rainy", "temperature": 84, "templow": 70}]
    hourly = [{"datetime": at(15, h), "condition": "cloudy", "temperature": 60} for h in range(19, 24)]
    t = summarize("cloudy", {"temperature": 74, "temperature_unit": "°F"}, daily, hourly, evening)
    assert t["now"].split("|")[3] == "70"
