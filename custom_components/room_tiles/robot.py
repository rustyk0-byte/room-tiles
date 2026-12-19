"""Robot vacuum profiles: what the vacuum tile shows, for any brand.

Pure logic, no HA (tested in tests/test_robot.py); sensor.py runs it. Ported
from the author's Matic Alert / Matic Tile template sensors (2026-10/11).

Every vacuum gets its HA vacuum state; robots that report Matter's RVC
operational error (Matter vacuums - Matic...) also get ALERTS, sorted into
"attention" (something the user must refill / empty / put back - shown
amber as "needs you", not as a fault) and "error" (a real fault: stuck,
can't find the dock...).

The tile text ("class|status|current|queue") is what the panels read today;
current room + queue stay empty until the room queue add-on (clean_area).
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any

from .wording import Word, has, render, tile_words, w

# Matter RVC operational error ids (HA's matter integration)
NO_ALERT = frozenset({"no_error", "unknown", "unavailable", "", "none", "water_tank_lid_open"})
ATTENTION = frozenset(
    {"water_tank_empty", "water_tank_missing", "dust_bin_full", "dust_bin_missing", "mop_cleaning_pad_missing"}
)
# alert words: the wording tokens "robot.alert.<id>" (wording/<lang>.json)

# HA vacuum states the tile shows as they are
SHOWN = ("cleaning", "paused", "returning", "docked")
CLEAN_AREA = 16384  # VacuumEntityFeature.CLEAN_AREA (HA 2026.3)


@dataclass
class RobotView:
    cls: str  # attention / error / cleaning / paused / returning / docked / idle / offline
    status: str
    alert: str  # none / attention / error
    alert_text: str
    code: str
    status_word: Word = ""  # the status line as a word (each display's language)
    alert_word: Word = ""


def unknown_code(code: str | None) -> bool:
    """An error code Room Tiles has no words for (the user is asked what it
    means - the Appliances page)."""
    c = (code or "").strip().lower()
    return bool(c) and c not in NO_ALERT and not has(f"robot.alert.{c}")


def alert_word_of(code: str | None, overrides: dict[str, str] | None = None) -> tuple[str, Word]:
    """A Matter RVC error id -> (none / attention / error, its words).
    `overrides`: what the user said a code means (code -> attention / error /
    none) - they win."""
    c = (code or "").strip().lower()
    said = (overrides or {}).get(c)
    if c in NO_ALERT or said == "none":
        return "none", ""
    word = w(f"robot.alert.{c}") if has(f"robot.alert.{c}") else c.replace("_", " ").capitalize()
    if said in ("attention", "error"):
        return said, word
    return ("attention" if c in ATTENTION else "error"), word


def alert_of(code: str | None) -> tuple[str, str]:
    """A Matter RVC error id -> (none / attention / error, its words in HA's language)."""
    alert, word = alert_word_of(code)
    return alert, render(word)


def view(
    vacuum_state: str | None,
    error_code: str | None = None,
    room: str = "",
    taken_over: bool = False,
    overrides: dict[str, str] | None = None,
) -> RobotView:
    """The tile's class and status line (`taken_over`: the room queue was
    cleared because something else took the vacuum over - RoomQueue.let_go;
    `overrides`: what the user said unknown codes mean)."""
    vs = (vacuum_state or "").lower()
    alert, text = alert_word_of(error_code, overrides)
    if vs in ("unavailable", "unknown", ""):
        cls = "offline"
    elif alert == "attention":
        cls = "attention"
    elif vs == "error" or alert == "error":
        cls = "error"
    elif vs in SHOWN:
        cls = vs
    else:
        cls = "idle"
    status: Word
    if cls == "attention":
        status = text
    elif cls == "error":
        status = w("robot.error_text", text=text) if text else w("robot.error")
    elif taken_over and cls in ("cleaning", "paused", "returning", "idle"):
        status = w("robot.queue_taken_over")
    elif cls == "cleaning":
        status = w("robot.cleaning_room", room=room) if room else w("robot.cleaning")
    elif cls == "paused":
        status = w("robot.paused_room", room=room) if room else w("robot.paused")
    elif cls == "returning":
        status = w("robot.returning")
    elif cls == "offline":
        status = w("robot.offline")
    else:
        status = w(f"robot.{cls}")
    return RobotView(cls, render(status), alert, render(text), (error_code or "").strip(), status, text)


# MIRRORED: read by frontend/src/rules.ts vacuumStatus and firmware/components/room_tiles/
# board_kinds.cpp + map_queue.cpp - change the format in all three
def tile_text(
    v: RobotView, current: str = "", queue: list[str] | None = None, until: int | None = None, minutes: list[int | None] | None = None
) -> str:
    """The panels' vacuum tile text: "class|status|current|queue|until|minutes"
    - `until`: when the room in progress should be done (unix seconds; empty:
    no estimate), `minutes`: each waiting room's estimate (empty: none)."""
    mins = ",".join("" if m is None else str(m) for m in (minutes or []))
    return f"{v.cls}|{v.status}|{current}|{','.join(queue or [])}|{until or ''}|{mins}"


def tile_words_of(v: RobotView) -> str:
    """Its words (the status), for each display to put in its own language."""
    return tile_words({"0.1": v.status_word})


# ---- the room queue (generic: HA's vacuum.clean_area) -------------------------
#
# Ported from this project's YAML Matic queue (scripts matic_add_room_to_queue
# / matic_start_queue / matic_pause_queue / matic_skip_to_next_room /
# matic_stop_and_clear_queue, automations "advance to next room" and "error
# handling"), with what running it taught:
# - a room is done when the vacuum turns to RETURNING with no alert - the
#   next room goes out at once (it never docks in between; a return trip
#   that fails can't stop the queue). A vacuum that skips "returning" and
#   goes straight from cleaning to docked counts too - and to idle, except
#   for the makers in IDLE_IS_A_STOP (below).
# - clean_area is sent BEFORE a room is taken off the queue: a refused
#   command (stale segments...) leaves the queue as it was.
# - Start: paused -> resume; an alert with a room in progress -> send that
#   room again; else the next room - but only redirecting a vacuum that's
#   already on a room when a PERSON pressed it (`manual`): an add that
#   starts the queue must not redirect a clean that hasn't reported
#   "cleaning" yet (two adds a moment apart).
# - adding a room never resumes a paused vacuum; a room already being
#   cleaned isn't queued again; one already queued moves to the end.
# - an alert (attention / error) while a room is in progress pauses the
#   queue on that room - no advancing; 12 h unresolved: cancel and clear.
# - something else taking the vacuum over while a room is in progress (its
#   own app, HA's vacuum card, a voice assistant, another automation) stops
#   and clears the queue, and the status says so until the vacuum docks
#   (`let_go`). Seen as: a vacuum command through HA that isn't Room Tiles'
#   own (sensor.py - any vacuum), or, for the makers in IDLE_IS_A_STOP, the
#   vacuum turning idle by itself. A vacuum that blips idle while it takes
#   Room Tiles' own next room isn't taken over (`ours`: just after a command
#   of ours).
# - the queue only moves on from a room of its own: a job something else
#   started never starts or advances it.

QUEUE_GIVE_UP_S = 12 * 3600
# Makers whose vacuum, stopped or sent home from its own app, turns IDLE
# first, while a room it finished goes straight from cleaning to returning
# (Matic, tested 2026-11). For them an idle Room Tiles didn't cause = taken
# over. Any other vacuum: idle still counts as a finished room (untested -
# it may finish that way), and only commands through HA are seen.
IDLE_IS_A_STOP = ("matic robots",)


def idle_is_a_stop(manufacturer: str | None) -> bool:
    """Does this maker's vacuum turn idle when stopped from elsewhere (see IDLE_IS_A_STOP)?"""
    m = (manufacturer or "").strip().lower()
    return any(m.startswith(k) for k in IDLE_IS_A_STOP)


# after a command of Room Tiles' own, the vacuum's moves this long are its
# answer to it (a blip of idle while it switches rooms - not a takeover)
OURS_S = 20

# How the queue's rooms are cleaned (one choice for the whole queue): vacuum,
# mop, both at once, or "then" - vacuumed, then mopped. "Then" on a vacuum
# with no mode of its own for it (Matic: Vacuum / Mop / Vacuum+Mop) is two
# passes: each room's mop pass joins the end of the queue as its vacuum pass
# goes out - every room vacuumed before any is mopped (`two_pass`).
CLEAN_MODES = ("vacuum", "mop", "both", "then")
DEFAULT_CLEAN_MODE = "both"
# the vacuum's states it can change its clean mode in (a job's mode is the
# job's: Matter's CleaningInProgress)
AT_REST = ("docked", "idle")


def _mode_kind(option: str) -> str | None:
    """Which way a clean-mode option cleans: vacuum / mop / both / then (by its words)."""
    low = option.lower()
    v, m = "vacuum" in low or "vac" in low or "sweep" in low, "mop" in low
    if v and m:
        return "then" if (" then " in low or "after" in low or "->" in low or "→" in low) else "both"
    return "vacuum" if v else "mop" if m else None


def mode_option(options: list[str], mode: str) -> str | None:
    """The vacuum's clean-mode option for vacuum / mop / both / then (Matter's
    RVC clean mode select: "Quick Vacuum", "Vacuum", "Deep Vacuum+Mop"...): by
    the words in it - the plain one first (no Quick / Deep: the shortest).
    Both where the vacuum can't do both at once: vacuum only. Then: only the
    vacuum's own (none: two passes - the queue's).
    MIRRORED: robot.ts modeOption"""
    found = [o for o in options if _mode_kind(o) == mode]
    if found:
        return min(found, key=len)
    return mode_option(options, "vacuum") if mode == "both" else None


def clean_modes(options: list[str]) -> list[str]:
    """The ways this vacuum can clean the queue (its clean-mode options): vacuum,
    mop, both (its own), then (its own, or two passes when it vacuums and
    mops). None: no clean modes - no choice to offer.
    MIRRORED: robot.ts cleanModes"""
    kinds = {_mode_kind(o) for o in options}
    out = [m for m in ("vacuum", "mop", "both") if m in kinds]
    if "then" in kinds or ("vacuum" in kinds and "mop" in kinds):
        out.append("then")
    return out


@dataclass
class QueueStep:
    """What the queue asks of the vacuum: clean `area` / resume / pause /
    go home (`dock`)."""

    action: str  # clean / resume / pause / dock
    area: str | None = None
    mode: str = DEFAULT_CLEAN_MODE  # clean: vacuum / mop / both / then


@dataclass
class RoomQueue:
    queue: list[str]
    current: str | None = None
    error_since: float | None = None
    taken_over: bool = False  # (cleared by something else; shown until it docks)
    # (gen: bumped when the queue is stopped or let go; sends: when a room
    # goes out - a clean step decided before either is stale, never sent)
    gen: int = 0
    sends: int = 0
    # how the rooms are cleaned (CLEAN_MODES; the whole queue's); `two_pass`:
    # "then" as two passes (the vacuum has no mode of its own for it - set
    # by whoever knows its options); `vacuumed`: rooms waiting for their mop
    # pass; `current_mode`: how the room in progress is cleaned; `waiting`:
    # the next room needs another clean mode - it goes out once the vacuum
    # is at rest (docked / idle)
    mode: str = DEFAULT_CLEAN_MODE
    two_pass: bool = False
    vacuumed: list[str] = field(default_factory=list)
    current_mode: str | None = None
    waiting: bool = False
    # the room that just finished cleanly (set by on_state - for RoomTimes)
    finished: str | None = None

    def step_mode(self, area: str) -> str:
        """How `area` is cleaned when it goes out next."""
        if self.mode == "then" and self.two_pass:
            return "mop" if area in self.vacuumed else "vacuum"
        return self.mode

    def clean_step(self, area: str) -> QueueStep:
        return QueueStep("clean", area, self.step_mode(area))

    def set_mode(self, mode: str, two_pass: bool = False) -> None:
        """A new way to clean, from the next room on (the one in progress keeps
        its own). Leaving two passes: the mop passes left wait no more - with
        vacuum only, those rooms are done (they were vacuumed)."""
        if mode not in CLEAN_MODES:
            return
        two = mode == "then" and two_pass
        if not two and self.vacuumed:
            if mode == "vacuum":
                self.queue = [a for a in self.queue if a not in self.vacuumed]
            self.vacuumed = []
        self.mode = mode
        self.two_pass = two

    def add(self, area: str) -> None:
        if area == self.current:
            return
        self.queue = [a for a in self.queue if a != area] + [area]

    def remove(self, area: str) -> None:
        self.queue = [a for a in self.queue if a != area]
        self.vacuumed = [a for a in self.vacuumed if a != area]

    def move(self, area: str, index: int) -> None:
        if area not in self.queue:
            return
        rest = [a for a in self.queue if a != area]
        k = max(0, min(len(rest), index))
        self.queue = rest[:k] + [area] + rest[k:]

    def start(self, vacuum_state: str | None, alert: str, manual: bool = True) -> QueueStep | None:
        vs = (vacuum_state or "").lower()
        if vs == "paused":
            return QueueStep("resume")
        if alert != "none" and self.current:
            return QueueStep("clean", self.current, self.current_mode or self.step_mode(self.current))  # try that room again
        if vs == "cleaning":
            return None
        if (manual or not self.current) and self.queue:
            self.waiting = False
            return self.clean_step(self.queue[0])
        return None

    def sent(self, area: str, mode: str | None = None) -> None:
        """clean_area for `area` went out (cleaned `mode`): it's the room in
        progress now. Two passes: a vacuum pass puts its mop pass at the end."""
        self.current = area
        self.current_mode = mode
        self.waiting = False
        self.queue = [a for a in self.queue if a != area]
        self.sends += 1
        if self.mode == "then" and self.two_pass:
            if mode == "vacuum":
                self.vacuumed = [a for a in self.vacuumed if a != area] + [area]
                self.queue.append(area)
            elif mode == "mop":
                self.vacuumed = [a for a in self.vacuumed if a != area]

    def stamp(self) -> tuple[int, int]:
        """Where the queue is: a clean step remembers it (stale once it moved)."""
        return self.gen, self.sends

    def clear(self) -> None:
        """The waiting rooms go - not a stop: a room on its way still
        becomes the room in progress."""
        self.queue = []
        self.vacuumed = []
        self.waiting = False

    def skip(self) -> QueueStep:
        return QueueStep("dock")  # back to base: "returning" moves on to the next room

    def let_go(self) -> None:
        """Something else took the vacuum over: stop and clear the queue (its
        command stands - nothing is sent)."""
        self.queue = []
        self.current = None
        self.current_mode = None
        self.vacuumed = []
        self.waiting = False
        self.error_since = None
        self.taken_over = True
        self.gen += 1

    def stop_and_clear(self) -> QueueStep:
        self.queue = []
        self.current = None
        self.current_mode = None
        self.vacuumed = []
        self.waiting = False
        self.error_since = None
        self.gen += 1
        return QueueStep("dock")

    def on_state(
        self, before: str | None, after: str | None, alert: str, ours: bool = False, idle_stops: bool = False
    ) -> QueueStep | None:
        """The vacuum's state changed: a room finished cleanly -> the next one
        (or the queue is done); turned idle by something else -> let go (a
        maker in IDLE_IS_A_STOP: `idle_stops`). `ours`: just after a command of
        Room Tiles' own."""
        b = (before or "").lower()
        a = (after or "").lower()
        self.finished = None
        if a == "docked":
            self.taken_over = False  # (home again: the note has done its job)
        if not self.current:
            return None  # no room of ours in progress: nothing to move on from
        if idle_stops and a == "idle" and b in ("cleaning", "paused") and alert == "none" and not ours:
            self.let_go()  # stopped or sent home from elsewhere
            return None
        ends = ("docked",) if idle_stops else ("docked", "idle")
        done = alert == "none" and ((a == "returning" and b != "returning") or (b == "cleaning" and a in ends))
        if not done:
            if self.waiting and a in AT_REST and b not in AT_REST and alert == "none" and self.queue:
                self.waiting = False  # at rest now: the room in its other mode goes out
                return self.clean_step(self.queue[0])
            return None
        self.finished = self.current
        if self.queue:
            step = self.clean_step(self.queue[0])  # (current stays until it's sent)
            if self.current_mode and step.mode != self.current_mode and a not in AT_REST:
                self.waiting = True  # (another clean mode: once it's at rest)
                return None
            return step
        self.current = None
        self.current_mode = None
        return None

    def on_alert(self, alert: str, now: float) -> bool:
        """Track how long an alert has lasted with a room in progress; True =
        12 h unresolved: give up (the queue is cleared here)."""
        if alert == "none" or not self.current:
            self.error_since = None
            return False
        if self.error_since is None:
            self.error_since = now
        if now - self.error_since >= QUEUE_GIVE_UP_S:
            self.queue = []
            self.current = None
            self.current_mode = None
            self.vacuumed = []
            self.waiting = False
            self.error_since = None
            return True
        return False


# ---- room times: the queue's own estimates ------------------------------------
#
# Most vacuums (the Matic among them) don't say which room they're in or how
# long is left, so the queue times each room it sends, per clean mode: from
# the room going out to the vacuum finishing it cleanly, pauses left out. A
# run with an alert, a skip, a stop or a takeover isn't used. The last few
# per room + mode; the estimate is their median.
# MIRRORED: frontend/src/core/robot.ts RoomTimes - a change here must be made there too.

ROOM_TIMES_KEPT = 5
ROOM_TIME_MIN_S = 60  # shorter: not a real clean (a refused room, a blip)
ROOM_TIME_MAX_S = 4 * 3600  # longer: something went wrong unseen


@dataclass
class RoomRun:
    """The room in progress, being timed."""

    area: str
    mode: str
    start: float
    paused_s: float = 0.0
    paused_at: float | None = None
    spoiled: bool = False


def room_key(area: str, mode: str | None) -> str:
    return f"{area}|{mode or DEFAULT_CLEAN_MODE}"


@dataclass
class RoomTimes:
    times: dict[str, list[int]] = field(default_factory=dict)  # room_key -> seconds, oldest first
    run: RoomRun | None = None

    def start(self, area: str, mode: str | None, now: float) -> None:
        """A room went out: its clock starts. The same room sent again after
        an alert stays spoiled (part of it was cleaned already)."""
        spoiled = bool(self.run and self.run.area == area and self.run.spoiled)
        self.run = RoomRun(area, mode or DEFAULT_CLEAN_MODE, now, spoiled=spoiled)

    def pause(self, now: float) -> None:
        if self.run and self.run.paused_at is None:
            self.run.paused_at = now

    def resume(self, now: float) -> None:
        if self.run and self.run.paused_at is not None:
            self.run.paused_s += max(0.0, now - self.run.paused_at)
            self.run.paused_at = None

    def spoil(self) -> None:
        if self.run:
            self.run.spoiled = True

    def drop(self) -> None:
        self.run = None

    def finish(self, area: str, now: float) -> bool:
        """`area` finished cleanly: its time is kept (True) unless the run was
        spoiled or too short / long."""
        r = self.run
        if r is None or r.area != area:
            return False
        self.resume(now)
        self.run = None
        took = now - r.start - r.paused_s
        if r.spoiled or not ROOM_TIME_MIN_S <= took <= ROOM_TIME_MAX_S:
            return False
        kept = self.times.setdefault(room_key(area, r.mode), [])
        kept.append(math.floor(took + 0.5))  # (halves up, as JS Math.round)
        del kept[:-ROOM_TIMES_KEPT]
        return True

    def seconds(self, area: str, mode: str | None) -> float | None:
        """The estimate for `area` cleaned `mode`: the median of its kept times."""
        kept = sorted(self.times.get(room_key(area, mode)) or [])
        if not kept:
            return None
        n = len(kept)
        return float(kept[n // 2]) if n % 2 else (kept[n // 2 - 1] + kept[n // 2]) / 2

    def until(self, now: float) -> int | None:
        """When the room in progress should be done (unix seconds) - none
        without an estimate, while paused, or once that time has passed."""
        r = self.run
        if r is None or r.paused_at is not None:
            return None
        est = self.seconds(r.area, r.mode)
        if est is None:
            return None
        end = r.start + r.paused_s + est
        return math.floor(end + 0.5) if end > now else None

    def queue_minutes(self, rq: RoomQueue) -> list[int | None]:
        """Each waiting room's estimate in minutes (in the mode it goes out
        in; two passes: a room not vacuumed yet adds its mop pass)."""
        out: list[int | None] = []
        for area in rq.queue:
            mode = rq.step_mode(area)
            secs = self.seconds(area, mode)
            if secs is not None and rq.mode == "then" and rq.two_pass and mode == "vacuum":
                mop = self.seconds(area, "mop")
                secs = None if mop is None else secs + mop
            out.append(None if secs is None else max(1, math.ceil(secs / 60)))
        return out

    def as_dict(self) -> dict[str, Any]:
        r = self.run
        return {
            "times": {k: list(v) for k, v in self.times.items()},
            "run": None
            if r is None
            else {"area": r.area, "mode": r.mode, "start": r.start, "paused_s": r.paused_s, "paused_at": r.paused_at, "spoiled": r.spoiled},
        }

    @classmethod
    def from_dict(cls, d: Any) -> RoomTimes:
        out = cls()
        if not isinstance(d, dict):
            return out
        for k, v in (d.get("times") or {}).items():
            if isinstance(k, str) and isinstance(v, list):
                out.times[k] = [int(x) for x in v if isinstance(x, (int, float))][-ROOM_TIMES_KEPT:]
        r = d.get("run")
        if isinstance(r, dict) and isinstance(r.get("area"), str) and isinstance(r.get("start"), (int, float)):
            pa = r.get("paused_at")
            out.run = RoomRun(
                r["area"],
                str(r.get("mode") or DEFAULT_CLEAN_MODE),
                float(r["start"]),
                float(r.get("paused_s") or 0.0),
                float(pa) if isinstance(pa, (int, float)) else None,
                r.get("spoiled") is True,
            )
        return out
