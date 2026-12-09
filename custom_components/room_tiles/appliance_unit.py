"""MIRRORED: frontend/src/core/appliance-unit.ts (UnitLogic - the apps keep
the memory there; tests/vectors/appliance_units.json checks both).

Appliance units over time - the part of the appliance tiles that needs
MEMORY, so it runs only where something watches the appliance all the time
(Home Assistant): a finished cycle stays Done until the unit is unloaded,
a washer's load Waits for the dryer, a smart plug's power counts as finished
only after it stayed low for a while. What one raw state means right now is
appliance.py (shared with the apps); this builds on it.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from .appliance import FINISHED, PHASES, RUNNING, Preset, classify


@dataclass
class UnitLogic:
    """One unit's phase over time (a washer, one dishwasher drawer...).

    `finished`: what a finished cycle turns into - "done", "idle" (no
    finished state at all), or "waiting" for a
    washer whose load goes on to a dryer. It stays until CLEARED (the unit's
    door opens, a sensor the user picked, another unit starting, a tap) or the
    unit runs again."""

    preset: Preset
    finished: str = "done"
    overrides: dict[str, str] = field(default_factory=dict)
    door_clears: bool = True
    phase: str = "idle"
    running: bool = False
    door: bool = False

    def update(self, raw: str | None) -> str:
        """The raw state changed (or was re-read)."""
        rp = classify(self.preset, raw, self.overrides)
        if rp is None:
            return self.shown
        now_running = rp in RUNNING
        if now_running or rp == "error":
            self.phase = rp
        elif self.running:
            self.phase = self.finished  # it just stopped
        elif self.phase not in FINISHED:
            self.phase = "idle"
        self.running = now_running
        return self.shown

    def set_door(self, is_open: bool) -> str:
        """The unit's own door: shown while open; opening it empties a
        finished unit (unless the user turned that off)."""
        if is_open and not self.door and self.door_clears and self.phase in FINISHED:
            self.phase = "idle"
        self.door = is_open
        return self.shown

    def restore(self, phase: str | None, running: bool) -> None:
        """Back after an HA restart: a finished unit stays finished."""
        if phase in PHASES and phase != "door_open":
            self.phase = phase
        self.running = running

    def clear(self) -> str:
        """Unloaded (picked sensor, other unit started, tap)."""
        if self.phase in FINISHED:
            self.phase = "idle"
        return self.shown

    @property
    def shown(self) -> str:
        return "door_open" if self.door else self.phase


def power_raw(watts: float | None, threshold: float, below_since: float | None, now: float, off_after_s: float, running: bool) -> tuple[str | None, float | None]:
    """A smart plug's power as a raw state: "running" above the threshold;
    below it, still "running" until it has stayed low for `off_after_s` (a
    soak, a pause, a dishwasher drying cold), then "off". Returns (raw, the new
    below-since time); raw None = no reading (no news)."""
    if watts is None:
        return None, below_since
    if watts >= threshold:
        return "running", None
    since = below_since if below_since is not None else now
    if running and now - since < off_after_s:
        return "running", since
    return "off", since
