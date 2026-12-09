// MIRRORED: custom_components/room_tiles/appliance_unit.py (UnitLogic) - an
// appliance unit over time: the part that needs MEMORY. In Home Assistant the
// integration keeps it; in the apps (a Google home) the app does, and keeps it
// on the device between starts (google-home.ts ApplianceMemory). A finished
// cycle stays Done until the unit is emptied, a washer's load Waits for the
// dryer. Checked against tests/vectors/appliance_units.json (written from the
// Python by tests/test_appliance_unit_vectors.py).

import { RUNNING, classify, type Phase, type Preset } from "./appliance-states";

export const PHASES: readonly Phase[] = ["idle", "washing", "drying", "paused", "error", "done", "waiting", "door_open"];
export const FINISHED: ReadonlySet<Phase> = new Set(["done", "waiting"]);

/** One unit's phase over time (a washer, one dishwasher drawer...).
 *  `finished`: what a finished cycle turns into - "done", "idle" (no finished
 *  state at all), or "waiting" for a washer whose load goes on to a dryer. It
 *  stays until CLEARED (the unit's door opens, a sensor the user picked,
 *  another unit starting, a tap) or the unit runs again. */
export class UnitLogic {
  phase: Phase = "idle";
  running = false;
  door = false;

  constructor(
    readonly preset: Preset,
    readonly finished: Phase = "done",
    readonly overrides: Record<string, string> = {},
    readonly doorClears = true,
  ) {}

  /** The raw state changed (or was re-read). */
  update(raw: string | null | undefined): Phase {
    const rp = classify(this.preset, raw, this.overrides);
    if (rp === null) return this.shown;
    const nowRunning = RUNNING.has(rp);
    if (nowRunning || rp === "error") this.phase = rp;
    else if (this.running) this.phase = this.finished; // (it just stopped)
    else if (!FINISHED.has(this.phase)) this.phase = "idle";
    this.running = nowRunning;
    return this.shown;
  }

  /** The unit's own door: shown while open; opening it empties a finished
   *  unit (unless the user turned that off). */
  setDoor(open: boolean): Phase {
    if (open && !this.door && this.doorClears && FINISHED.has(this.phase)) this.phase = "idle";
    this.door = open;
    return this.shown;
  }

  /** Back after a restart: a finished unit stays finished. */
  restore(phase: Phase | null | undefined, running: boolean): void {
    if (phase && PHASES.includes(phase) && phase !== "door_open") this.phase = phase;
    this.running = running;
  }

  /** Unloaded (picked sensor, other unit started, tap). */
  clear(): Phase {
    if (FINISHED.has(this.phase)) this.phase = "idle";
    return this.shown;
  }

  get shown(): Phase {
    return this.door ? "door_open" : this.phase;
  }
}
