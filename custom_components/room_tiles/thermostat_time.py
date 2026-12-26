"""How long a thermostat needs to reach the set temperature ("Cooling ~20m").

Pure logic, no HA (tested in tests/test_thermostat_time.py); sensor.py
ThermostatTimeSensor runs it on live states. Works with every brand: only the
temperature, the set temperature and what the thermostat is doing are read.

A RUN = heating (or cooling) without a break toward one set temperature, up to
the moment the temperature gets there. Only runs that started MIN_GAP or more
away count - for learning and for showing: a one-degree run is over in minutes
and says little about a bigger one (its degree goes faster).

The estimate: the median pace (minutes per degree) of up to RECENT earlier runs
alike - the same action, the temperature outside about the same, and a small or
a large gap at the start (a heat pump's auxiliary heat comes on when it's cold
outside or the gap is large: those runs land among their own kind). Fewer than
NEEDED alike: the outside temperature, then the gap, no longer count. Fewer
than NEEDED at all: no time. Once the temperature moves, the run's own pace
joins in (half and half), and from two degrees on it's used alone.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from statistics import median
from typing import Any

HEATING, COOLING = "heating", "cooling"
RECENT = 10  # earlier runs the pace comes from, at most
NEEDED = 3  # ... and at least
KEPT = 30  # runs kept per action
MAX_LEFT_MIN = 4 * 60  # longer = too unsure: no time
MAX_RUN_MIN = 12 * 60  # a run longer than this isn't kept
LOST_S = 600  # not answering this long: what it did meanwhile isn't known, a new run


@dataclass(frozen=True)
class Scale:
    """The degrees that matter, in the home's unit."""

    min_gap: float  # a run starts at least this far away
    large_gap: float  # from here on a gap is large
    outside: float  # "about the same" outside
    degree: float  # one degree moved: the run's own pace counts


FAHRENHEIT = Scale(min_gap=2, large_gap=3, outside=5, degree=1)
CELSIUS = Scale(min_gap=1, large_gap=1.5, outside=3, degree=0.5)


@dataclass(frozen=True)
class Run:
    action: str
    gap: float  # degrees away at its start
    minutes: float  # until the temperature got there
    outside: float | None  # at its start

    @property
    def pace(self) -> float:
        return self.minutes / self.gap


@dataclass
class _Now:
    """The run going on."""

    action: str
    target: float
    start: float  # unix time
    start_temp: float
    outside: float | None
    temp: float
    moved_at: float  # when `temp` was first read
    done: bool = False  # it got there


def number(v: Any) -> float | None:
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return f if f == f and abs(f) < 1000 else None


def target_of(action: str, attrs: dict[str, Any]) -> float | None:
    """The temperature this action goes for: the set one, or auto's band (the
    low end while heating, the high end while cooling)."""
    t = number(attrs.get("temperature"))
    return t if t is not None else number(attrs.get("target_temp_low" if action == HEATING else "target_temp_high"))


@dataclass
class ThermostatTime:
    """One thermostat: the runs it learned from and the one going on."""

    scale: Scale = FAHRENHEIT
    runs: list[Run] = field(default_factory=list)
    now: _Now | None = None
    lost_at: float | None = None

    def lost(self, at: float) -> None:
        """It stopped answering (a short drop-out keeps the run)."""
        if self.lost_at is None:
            self.lost_at = at

    def update(self, at: float, action: str | None, temp: float | None, target: float | None, outside: float | None = None) -> None:
        """What it reads and does now."""
        if self.lost_at is not None and at - self.lost_at > LOST_S:
            self.now = None
        self.lost_at = None
        run = self.now
        if action == "defrosting" and run is not None and run.action == HEATING:
            action = HEATING  # (a heat pump clearing its ice: part of the run)
        if run is not None and temp is not None:  # (its last reading can come with the "idle" after it)
            self._reading(run, at, temp)
        if action not in (HEATING, COOLING) or temp is None or target is None:
            self.now = None
            return
        if run is None or run.action != action or run.target != target:
            self.now = _Now(action, target, at, temp, outside, temp, at, done=self._left(action, temp, target) <= 0)

    @staticmethod
    def _left(action: str, temp: float, target: float) -> float:
        return target - temp if action == HEATING else temp - target

    def _reading(self, run: _Now, at: float, temp: float) -> None:
        if run.done:
            return
        if temp != run.temp:
            run.temp, run.moved_at = temp, at
        if self._left(run.action, temp, run.target) > 0:
            return
        run.done = True
        gap = self._left(run.action, run.start_temp, run.target)
        minutes = (at - run.start) / 60
        if gap >= self.scale.min_gap and 0 < minutes <= MAX_RUN_MIN:
            self.runs.append(Run(run.action, gap, round(minutes, 1), run.outside))
            self.trim()

    def trim(self) -> None:
        for action in (HEATING, COOLING):
            mine = [r for r in self.runs if r.action == action]
            for r in mine[:-KEPT]:
                self.runs.remove(r)

    def _learned(self, run: _Now, gap: float) -> float | None:
        """Minutes per degree from the earlier runs alike (None: too few)."""
        same = [r for r in self.runs if r.action == run.action]
        large = gap >= self.scale.large_gap
        size = [r for r in same if (r.gap >= self.scale.large_gap) == large]
        weather = [r for r in size if r.outside is not None and run.outside is not None and abs(r.outside - run.outside) <= self.scale.outside]
        for alike in (weather, size, same):
            if len(alike) >= NEEDED:
                return median(r.pace for r in alike[-RECENT:])
        return None

    def until(self) -> int | None:
        """When the temperature should be there (unix time), as of its last
        change; None without an estimate."""
        run = self.now
        if run is None or run.done:
            return None
        gap = self._left(run.action, run.start_temp, run.target)
        if gap < self.scale.min_gap:
            return None
        pace = self._learned(run, gap)
        if pace is None:
            return None
        left = self._left(run.action, run.temp, run.target)
        moved = gap - left
        if moved >= self.scale.degree:
            own = (run.moved_at - run.start) / 60 / moved
            pace = own if moved >= 2 * self.scale.degree else (own + pace) / 2
        if pace * left > MAX_LEFT_MIN:
            return None
        # (from the last change on; a reading gone the wrong way counts from there too)
        return round(run.moved_at + pace * left * 60)

    # ---- kept across restarts

    def as_list(self) -> list[list[Any]]:
        return [[r.action, r.gap, r.minutes, r.outside] for r in self.runs]

    @staticmethod
    def runs_from(value: Any) -> list[Run]:
        out = []
        for r in value if isinstance(value, list) else []:
            if not isinstance(r, (list, tuple)) or len(r) != 4 or r[0] not in (HEATING, COOLING):
                continue
            gap, minutes = number(r[1]), number(r[2])
            if gap and gap > 0 and minutes and minutes > 0:
                out.append(Run(r[0], gap, minutes, number(r[3])))
        return out


def replay(scale: Scale, readings: list[tuple[float, str, dict[str, Any]]]) -> list[Run]:
    """The runs in a thermostat's past states [(unix time, state, attributes)]
    - Home Assistant's history, so a new tile knows them from the start."""
    logic = ThermostatTime(scale)
    for at, state, attrs in readings:
        feed(logic, at, state, attrs)
    return logic.runs


def feed(logic: ThermostatTime, at: float, state: str, attrs: dict[str, Any], outside: float | None = None) -> None:
    """One state of the climate entity."""
    if state in ("unavailable", "unknown"):
        logic.lost(at)
        return
    action = str(attrs.get("hvac_action") or "")
    logic.update(at, action, number(attrs.get("current_temperature")), target_of(action, attrs), outside)


# MIRRORED: frontend/src/rules.ts thermostatSensor and
# firmware board_kinds.cpp thermostat_sensor - a change here must be made there too.
HELPER_PREFIX = "sensor.room_tiles_thermostat_"


def helper_entity(climate: str) -> str:
    """Room Tiles' own sensor for a thermostat (its state: when it's there)."""
    return HELPER_PREFIX + climate.split(".", 1)[-1]
