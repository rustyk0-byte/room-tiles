"""How long a thermostat needs (thermostat_time.py): what it learns from, when
it shows a time and which one."""

from custom_components.room_tiles.thermostat_time import (
    CELSIUS,
    COOLING,
    FAHRENHEIT,
    HEATING,
    KEPT,
    Run,
    ThermostatTime,
    helper_entity,
    replay,
    target_of,
)

T0 = 1_800_000_000


def cool(logic: ThermostatTime, start: float, temp: int, target: int, pace_min: float, outside: float | None = 90) -> float:
    """One whole cooling run, a degree every `pace_min`; returns its end."""
    at = start
    logic.update(at, "idle", temp, target, outside)
    logic.update(at, COOLING, temp, target, outside)
    while temp > target:
        at += pace_min * 60
        temp -= 1
        logic.update(at, COOLING, temp, target, outside)
    logic.update(at + 60, "idle", temp, target, outside)
    return at + 60


def learned(*paces: float, gap: int = 4) -> ThermostatTime:
    logic = ThermostatTime()
    at = T0 - 1_000_000
    for p in paces:
        at = cool(logic, at, 70 + gap, 70, p) + 3600
    return logic


def test_a_time_after_three_bigger_runs() -> None:
    logic = learned(8, 10)
    logic.update(T0, COOLING, 74, 70, 90)
    assert logic.until() is None
    logic = learned(8, 10, 12)
    assert [(r.gap, r.minutes) for r in logic.runs] == [(4, 32), (4, 40), (4, 48)]
    logic.update(T0, COOLING, 74, 70, 90)
    assert logic.until() == T0 + 40 * 60  # (4 degrees at the median pace)


def test_one_degree_runs_neither_teach_nor_show() -> None:
    logic = learned(4, 4, 4, 4, 4, gap=1)
    assert logic.runs == []
    logic.update(T0, COOLING, 74, 70, 90)
    assert logic.until() is None  # (bigger: not from one-degree runs)
    logic = learned(8, 10, 12)
    logic.update(T0, COOLING, 71, 70, 90)
    assert logic.until() is None  # (one degree to go: no time)


def test_its_own_pace_joins_in() -> None:
    logic = learned(10, 10, 10)
    logic.update(T0, COOLING, 74, 70, 90)
    logic.update(T0 + 20 * 60, COOLING, 73, 70, 90)  # (twice as slow today)
    assert logic.until() == T0 + 20 * 60 + 3 * 15 * 60  # half and half
    logic.update(T0 + 40 * 60, COOLING, 72, 70, 90)
    assert logic.until() == T0 + 40 * 60 + 2 * 20 * 60  # its own alone
    logic.update(T0 + 60 * 60, COOLING, 71, 70, 90)
    assert logic.until() == T0 + 80 * 60  # (it counts down to the end)
    logic.update(T0 + 80 * 60, COOLING, 70, 70, 90)
    assert logic.until() is None  # there
    assert logic.runs[-1].minutes == 80


def test_runs_alike_first() -> None:
    """The temperature outside, then the gap, narrow it down while enough are left."""
    logic = ThermostatTime(runs=[Run(HEATING, 5, 25, 20)] * 3 + [Run(HEATING, 5, 50, 45)] * 3 + [Run(HEATING, 2, 40, 45)] * 3 + [Run(COOLING, 5, 500, 45)] * 3)

    def pace(outside: float | None, gap: int) -> float:
        logic.now = None
        logic.update(T0, HEATING, 70 - gap, 70, outside)
        return (logic.until() - T0) / 60 / gap

    assert pace(22, 5) == 5  # (large, cold out: the auxiliary heat's runs)
    assert pace(45, 5) == 10
    assert pace(45, 2) == 20  # (small)
    assert pace(20, 2) == 20  # (none small at that temperature: every small one)
    assert pace(None, 5) == 7.5  # (outside not known: every large one)


def test_a_new_run_for_a_new_temperature_and_a_break() -> None:
    logic = learned(10, 10, 10)
    logic.update(T0, COOLING, 74, 70, 90)
    logic.update(T0 + 600, COOLING, 73, 68, 90)  # (set lower on the way)
    assert logic.until() == T0 + 600 + 5 * 10 * 60
    logic.update(T0 + 900, "idle", 73, 68, 90)  # (stopped short: not kept)
    assert logic.until() is None and len(logic.runs) == 3


def test_the_last_reading_can_come_with_idle() -> None:
    logic = ThermostatTime()
    logic.update(T0, COOLING, 74, 72)
    logic.update(T0 + 600, COOLING, 73, 72)
    logic.update(T0 + 1200, "idle", 72, 72)
    assert logic.runs == [Run(COOLING, 2, 20, None)]


def test_a_short_drop_out_keeps_the_run() -> None:
    logic = learned(10, 10, 10)
    logic.update(T0, COOLING, 74, 70, 90)
    logic.lost(T0 + 60)
    logic.lost(T0 + 90)
    logic.update(T0 + 120, COOLING, 74, 70, 90)
    assert logic.now.start == T0
    logic.lost(T0 + 180)
    logic.update(T0 + 180 + 601, COOLING, 73, 70, 90)
    assert logic.now.start == T0 + 781


def test_defrosting_is_part_of_heating() -> None:
    logic = ThermostatTime()
    logic.update(T0, HEATING, 66, 70)
    logic.update(T0 + 600, "defrosting", 67, 70)
    logic.update(T0 + 1200, HEATING, 67, 70)
    logic.update(T0 + 2400, HEATING, 70, 70)
    assert logic.runs == [Run(HEATING, 4, 40, None)]


def test_too_long_shows_nothing() -> None:
    logic = learned(100, 100, 100)
    logic.update(T0, COOLING, 74, 70, 90)
    assert logic.until() is None  # (over 4 hours)
    logic.update(T0 + 6000, COOLING, 73, 70, 90)
    logic.update(T0 + 12000, COOLING, 72, 70, 90)
    assert logic.until() == T0 + 24000


def test_celsius_tenths() -> None:
    logic = ThermostatTime(CELSIUS, runs=[Run(COOLING, 2, 60, None)] * 3)
    logic.update(T0, COOLING, 24.0, 22.5)
    assert logic.until() == T0 + 45 * 60
    logic.update(T0 + 300, COOLING, 23.9, 22.5)  # (under half a degree: the learned pace)
    assert logic.until() == T0 + 300 + round(1.4 * 30 * 60)
    logic.now = None
    logic.update(T0, COOLING, 23.4, 22.5)
    assert logic.until() is None  # (under a degree)


def test_keeps_the_last_runs_of_each_action() -> None:
    logic = ThermostatTime(runs=[Run(HEATING, 4, 40, None)] * 3)
    at = T0
    for i in range(KEPT + 5):
        at = cool(logic, at, 74, 70, 5 + i) + 3600
    assert sum(r.action == HEATING for r in logic.runs) == 3
    cooled = [r for r in logic.runs if r.action == COOLING]
    assert len(cooled) == KEPT and cooled[-1].minutes == 4 * (KEPT + 4 + 5)


def test_target() -> None:
    assert target_of(COOLING, {"temperature": 72}) == 72
    band = {"temperature": None, "target_temp_low": 68, "target_temp_high": 74}
    assert (target_of(HEATING, band), target_of(COOLING, band)) == (68, 74)
    assert target_of(COOLING, {}) is None


def test_kept_and_read_back() -> None:
    logic = learned(8, 10, 12)
    assert ThermostatTime.runs_from(logic.as_list()) == logic.runs
    assert ThermostatTime.runs_from([["cooling", 0, 5, 1], ["fan", 3, 5, 1], "x", ["heating", 3, "a", 1]]) == []
    assert ThermostatTime.runs_from(None) == []


def test_replay() -> None:
    def st(minute: int, action: str, temp: int) -> tuple:
        return (T0 + minute * 60, "cool", {"hvac_action": action, "current_temperature": temp, "temperature": 72})

    past = [st(0, "idle", 75), st(1, "cooling", 75), st(10, "cooling", 74), (T0 + 660, "unavailable", {}), st(12, "cooling", 74), st(20, "cooling", 73), st(31, "cooling", 72), st(33, "idle", 72)]
    assert replay(FAHRENHEIT, past) == [Run(COOLING, 3, 30, None)]


def test_helper_entity() -> None:
    assert helper_entity("climate.hallway") == "sensor.room_tiles_thermostat_hallway"
