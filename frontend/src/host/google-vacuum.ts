// Robot vacuums in a Google home - the porting plan's "Robot vacuums + room
// queue in Google homes". What the integration does for Home Assistant
// (sensor.py RobotSensor, robot_detect.py, vacuums.py), done by the app:
// - the vacuum as HA's vacuum entity (its state from Matter's RVC traits, as
//   HA's matter integration reads them) - google-home.ts stateOf;
// - its rooms matched to Room Tiles' rooms (HA maps them in HA; here Room
//   Tiles does: by name, the rest picked in the vacuum's settings - the
//   profile's `rooms`), the vacuum's areas without a room as vacuum zones;
// - the robot sensor every vacuum tile reads (`tile`, `queue`, `current`...);
// - the ROOM QUEUE (core/robot.ts RoomQueue - robot.py's rules), kept in the
//   house's data so every device shows the same queue: one room at a time,
//   the next when the vacuum heads home. Any device with the home open moves
//   it on - the first to save the next room sends it (the house's version
//   chain: a device that loses only redraws).
// Nothing here is Home Assistant's: HA runs all of it in the integration.

import type { HassEntity, HomeAssistant, RobotProfile, RoomTilesDoc, VacuumAreas } from "../types";
import { CLEAN_AREA, CLEAN_MODES, DEFAULT_CLEAN_MODE, OURS_S, RoomQueue, RoomTimes, cleanModes, idleIsAStop, modeOption, robotView, tileText, unknownCode, type Alert, type CleanMode, type QueueState, type QueueStep, type RoomTimesState } from "../core/robot";
import { robotEntity } from "../core/house";
import { wordText } from "../words";
import { tn } from "../i18n";
import type { GoogleCommand, GoogleDevice, GoogleVacuum, GoogleVacuumMode } from "./google-home";

// ---- Matter RVC -> HA ---------------------------------------------------------------

/** Matter RvcRunMode / RvcCleanMode mode tags */
export const TAG_IDLE = 16384;
export const TAG_CLEANING = 16385;
export const TAG_MAPPING = 16386;
/** RvcCleanMode: the vacuum's own "vacuum, then mop" */
export const TAG_VACUUM_THEN_MOP = 16387;

/** A vacuum's clean modes' labels (none: no choice). */
export const modeLabels = (v: GoogleVacuum | undefined): string[] => (v?.cleanModes ?? []).map((m) => m.label);

/** The vacuum's own clean mode for vacuum / mop / both / then - "then" by its
 *  Matter tag first, else by the words (robot.ts modeOption); none: none of
 *  its own ("then": two passes). */
export function cleanModeFor(v: GoogleVacuum | undefined, mode: CleanMode): number | undefined {
  const modes = v?.cleanModes ?? [];
  if (mode === "then") {
    const tagged = modes.find((m) => m.tags.includes(TAG_VACUUM_THEN_MOP));
    if (tagged) return tagged.mode;
  }
  const want = modeOption(modes.map((m) => m.label), mode);
  return want !== undefined ? modes.find((m) => m.label === want)?.mode : undefined;
}

/** The ways the vacuum can clean the queue (robot.ts cleanModes, plus its
 *  own "then" by its tag). */
export function vacuumCleanModes(v: GoogleVacuum | undefined): CleanMode[] {
  const out = cleanModes(modeLabels(v));
  if (!out.includes("then") && cleanModeFor(v, "then") !== undefined) out.push("then");
  return out;
}

/** RvcOperationalState: 0 stopped, 1 running, 2 paused, 3 error, 64 seeking
 *  the charger, 65 charging, 66 docked, 67 emptying the dust bin, 68 cleaning
 *  the mop, 69 filling the water tank, 70 updating maps */
const AT_DOCK = new Set([65, 66, 67, 68, 69]);

// MIRRORED: HA's matter integration (vacuum.py) - the vacuum's state as HA shows it.
/** The vacuum's HA state (cleaning / paused / returning / docked / idle / error). */
export function vacuumState(v: GoogleVacuum): string {
  const op = v.state;
  if (op === undefined) return "unknown";
  if (AT_DOCK.has(op)) return "docked";
  if (op === 64) return "returning";
  if (op === 3) return "error";
  if (op === 2) return "paused";
  const run = v.runModes?.find((m) => m.mode === v.run);
  if (op === 1 && run && (run.tags.includes(TAG_CLEANING) || run.tags.includes(TAG_MAPPING))) return "cleaning";
  return "idle";
}

/** HA's vacuum features (VacuumEntityFeature): pause 4, return home 16,
 *  battery 64, state 4096, start 8192 - and clean_area when it has rooms. */
export function vacuumFeatures(v: GoogleVacuum): number {
  let f = 4 | 16 | 4096 | 8192;
  if (v.battery !== undefined) f |= 64;
  if (v.areas?.length) f |= CLEAN_AREA;
  return f;
}

/** Matter RVC error ids as HA's matter integration names them (robot.ts
 *  sorts them: "needs you" / fault); one it doesn't name: "error_<id>". */
const ERRORS: Record<number, string> = {
  0: "no_error",
  1: "unable_to_start_or_resume",
  2: "unable_to_complete_operation",
  3: "command_invalid_in_state",
  64: "failed_to_find_charging_dock",
  65: "stuck",
  66: "dust_bin_missing",
  67: "dust_bin_full",
  68: "water_tank_empty",
  69: "water_tank_missing",
  70: "water_tank_lid_open",
  71: "mop_cleaning_pad_missing",
  72: "low_battery",
  73: "cannot_reach_target_area",
  74: "dirty_water_tank_full",
  75: "dirty_water_tank_missing",
  76: "wheels_jammed",
  77: "brush_jammed",
  78: "navigation_sensor_obscured",
};

export function vacuumError(id: number | undefined): string {
  return id === undefined ? "no_error" : (ERRORS[id] ?? `error_${id}`);
}

const modeWith = (modes: GoogleVacuumMode[] | undefined, tag: number) => modes?.find((m) => m.tags.includes(tag))?.mode;

// ---- the vacuum's rooms -> Room Tiles' rooms ----------------------------------------

/** A name to match by: case, spacing and punctuation don't count - the
 *  vacuum's app and the home write apostrophes differently ("Alan's" / "Alan’s"). */
const key = (name: string) =>
  name
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/['\u2018\u2019\u02bc\u0060\u00b4\u2032]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** What each of the vacuum's rooms is in Room Tiles: a room (area id) or one
 *  of its vacuum areas drawn on the maps (`drawn`) - picked in the vacuum's
 *  settings (the profile's `rooms`), else the room with its name (one room
 *  with that name) - or "none": nothing stands for it, so the queue can't
 *  clean it ("auto": not picked - the dot). `placed`: the area ids on the
 *  maps for this vacuum; a room picked that isn't on any map can't be tapped
 *  either - the dot (`unmapped`; maps cleared and drawn again: what's still
 *  missing). Nothing waits for setup: vacuum areas can be drawn first. */
export function vacuumAreas(
  vacuum: string,
  name: string,
  v: GoogleVacuum,
  profile: Pick<RobotProfile, "rooms"> | undefined,
  rooms: readonly { id: string; name: string }[],
  placed: ReadonlySet<string> = new Set(),
  drawn: readonly { id: string; name: string }[] = [],
): VacuumAreas {
  const byName = new Map<string, string | null>();
  for (const r of rooms) byName.set(key(r.name), byName.has(key(r.name)) ? null : r.id);
  const known = new Set([...rooms.map((r) => r.id), ...drawn.map((z) => z.id)]);
  const out: VacuumAreas = { name, areas: [], zones: [...drawn], rooms: [], unmapped: false };
  for (const a of v.areas ?? []) {
    const id = String(a.id);
    const chosen = profile?.rooms?.[id];
    let to: string;
    let auto = false;
    if (chosen === "none" || (chosen && known.has(chosen))) to = chosen;
    else {
      // (not picked, or what was picked is gone: the room with its name)
      to = byName.get(key(a.name)) ?? "none";
      auto = true;
    }
    // (on a map: a vacuum area is by being drawn; a room only if it's drawn)
    const drawnOk = to === "none" ? !auto : placed.has(to);
    out.rooms!.push({ id, name: a.name, to, auto, placed: drawnOk });
    if (!drawnOk) out.unmapped = true;
    if (to !== "none" && !out.areas.includes(to)) out.areas.push(to);
  }
  return out;
}

/** The vacuum's own room ids for a Room Tiles room or vacuum area - several
 *  of the vacuum's rooms can be one. */
export function vacuumAreaIds(_vacuum: string, areas: VacuumAreas, room: string): number[] {
  return (areas.rooms ?? []).filter((r) => r.to === room).map((r) => Number(r.id));
}

// ---- found vacuums (the Appliances page) ----------------------------------------------

type Found = RobotProfile & { notes: unknown[]; clean_area: boolean };

/** The home's vacuums not set up yet - as robot_detect.py find_robots: every
 *  vacuum, named after it, an id unique among those set up. `ignored`: the
 *  ones the user ignored (ops.py device_keys: the vacuum entity). */
export function foundRobots(house: Pick<RoomTilesDoc, "robots" | "ignored">, hass: HomeAssistant): { offered: Found[]; ignored: Found[] } {
  const known = new Set((house.robots ?? []).map((r) => r.vacuum));
  const taken = new Set((house.robots ?? []).map((r) => r.id));
  const out: Found[] = [];
  for (const st of Object.values(hass.states).sort((a, b) => (a.entity_id < b.entity_id ? -1 : a.entity_id > b.entity_id ? 1 : 0))) {
    if (!st.entity_id.startsWith("vacuum.") || known.has(st.entity_id)) continue;
    const name = String(st.attributes.friendly_name ?? "") || "Robot vacuum";
    const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "vacuum";
    let id = base;
    for (let n = 2; taken.has(id); n++) id = `${base}_${n}`;
    taken.add(id);
    const rooms = !!(Number(st.attributes.supported_features ?? 0) & CLEAN_AREA);
    out.push({
      id,
      name,
      vacuum: st.entity_id,
      error: null,
      preset: "matter",
      clean_area: rooms,
      // (words: each dashboard says them in its own language)
      notes: [{ k: rooms ? "setup_note.rooms_yes" : "setup_note.rooms_no" }, { k: "setup_note.alerts" }],
    });
  }
  const ignored = new Set(house.ignored ?? []);
  return { offered: out.filter((f) => !ignored.has(f.vacuum)), ignored: out.filter((f) => ignored.has(f.vacuum)) };
}

// ---- the queue as kept in the house ------------------------------------------------------

/** One robot's queue as kept (the house's bookkeeping, `queues`): RoomQueue's
 *  state, and when Room Tiles last sent it anything (`sent_at`, ms - any
 *  device's command: the vacuum's moves just after are its answer), when the
 *  room in progress went out (`claimed_at`) and the vacuum's own areas sent
 *  for it (`sent_areas`), and the queue's room times (`times`: RoomTimes -
 *  robot.py's, shared by every device). */
export interface KeptQueue extends QueueState {
  sent_at: number;
  claimed_at: number;
  sent_areas: number[];
  times: RoomTimesState;
}

/** For this long after a room went out, the vacuum's moves are the room
 *  before it ending (seen late by another device) or its answer to the new
 *  one - never a reason to move on again. */
export const SETTLE_MS = 60_000;

/** A room sent longer ago than this and over when a device opens: the queue
 *  is old news - cleared, never picked up again (no vacuum heading out hours
 *  after the rooms were picked). */
export const CATCH_UP_MS = 2 * 60 * 60 * 1000;

export function keptQueue(raw: unknown): KeptQueue {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  const nums = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is number => typeof x === "number") : []);
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  return {
    queue: strs(r.queue),
    current: typeof r.current === "string" && r.current ? r.current : null,
    error_since: typeof r.error_since === "number" ? r.error_since : null,
    taken_over: r.taken_over === true,
    gen: n(r.gen),
    sends: n(r.sends),
    mode: CLEAN_MODES.includes(r.mode as CleanMode) ? (r.mode as CleanMode) : DEFAULT_CLEAN_MODE,
    two_pass: r.two_pass === true,
    vacuumed: strs(r.vacuumed),
    current_mode: CLEAN_MODES.includes(r.current_mode as CleanMode) ? (r.current_mode as CleanMode) : null,
    waiting: r.waiting === true,
    sent_at: n(r.sent_at),
    claimed_at: n(r.claimed_at),
    sent_areas: nums(r.sent_areas),
    times: new RoomTimes(r.times as Partial<RoomTimesState> | undefined).state(),
  };
}

// ---- the robot sensors ---------------------------------------------------------------

/** The name a queued room shows as ("Cleaning Kitchen"): its room, or its zone. */
export function roomName(doc: Pick<RoomTilesDoc, "areas"> | undefined, areas: VacuumAreas | undefined, room: string | null): string {
  if (!room) return "";
  return doc?.areas.find((a) => a.id === room)?.name ?? areas?.zones?.find((z) => z.id === room)?.name ?? room;
}

/** Each robot set up as the sensor Room Tiles makes for it in HA
 *  (sensor.py RobotSensor's attributes) - `queues`: each robot's kept queue. */
export function robotStates(
  robots: readonly RobotProfile[],
  states: Readonly<Record<string, HassEntity>>,
  queues: Readonly<Record<string, unknown>>,
  vacuums: Readonly<Record<string, VacuumAreas>>,
  doc: Pick<RoomTilesDoc, "areas"> | undefined,
  lang: string,
  /** the ways each vacuum can clean the queue (vacuumCleanModes) */
  modesOf: (vacuum: string) => CleanMode[] = () => [],
): Record<string, HassEntity> {
  const out: Record<string, HassEntity> = {};
  for (const rb of robots) {
    const vac = states[rb.vacuum];
    const q = keptQueue(queues[rb.id]);
    const areas = vacuums[rb.vacuum];
    const code = vac?.attributes.error as string | undefined;
    const v = robotView(vac?.state, code, roomName(doc, areas, q.current), q.taken_over, rb.overrides);
    const status = wordText(v.status, lang);
    const ent = robotEntity(rb.id);
    // the queue's own estimates (MIRRORED: sensor.py RobotSensor extra_state_attributes)
    const rt = new RoomTimes(q.times);
    const until = rt.run && rt.run.area === q.current ? rt.until(Date.now() / 1000) : null;
    const minutes = rt.queueMinutes(new RoomQueue(q));
    out[ent] = {
      entity_id: ent,
      state: v.cls,
      attributes: {
        friendly_name: rb.name,
        own_name: rb.name,
        robot: rb.id,
        vacuum: rb.vacuum,
        status,
        status_word: v.status === "" ? "" : JSON.stringify(v.status),
        alert: v.alert,
        alert_text: wordText(v.alertWord, lang),
        alert_word: v.alertWord === "" ? "" : JSON.stringify(v.alertWord),
        code: v.code,
        clean_area: !!(Number(vac?.attributes.supported_features ?? 0) & CLEAN_AREA),
        queue: [...q.queue],
        current: q.current,
        mode: q.mode,
        modes: modesOf(rb.vacuum),
        vacuumed: [...q.vacuumed],
        current_mode: q.current_mode,
        queue_waiting: q.waiting,
        queue_error_since: q.error_since,
        taken_over: q.taken_over,
        questions: unknownCode(code) && !rb.overrides?.[(code ?? "").trim().toLowerCase()] ? [{ code: (code ?? "").trim().toLowerCase() }] : [],
        until,
        queue_minutes: minutes,
        tile: tileText(v.cls, status, q.current ?? "", q.queue, until, minutes),
        tile_words: JSON.stringify(v.status === "" ? {} : { "0.1": v.status }),
      },
    };
  }
  return out;
}

// ---- the queue runner -------------------------------------------------------------------

export interface VacuumRunnerHost {
  /** the robots set up and their vacuums' rooms now */
  robots(): readonly RobotProfile[];
  vacuums(): Readonly<Record<string, VacuumAreas>>;
  /** a vacuum entity's device as Google reports it now */
  device(vacuum: string): GoogleDevice | undefined;
  /** its HA state now */
  state(vacuum: string): HassEntity | undefined;
  /** the queues as kept now (this device's copy) */
  queues(): Readonly<Record<string, unknown>>;
  /** changes the kept queues: `fn` gets the newest (another device's change
   *  pulled first) and says whether it changed them - true: this change was
   *  saved (none came first). */
  update(fn: (queues: Record<string, unknown>) => boolean): Promise<boolean>;
  command(deviceId: string, cmd: GoogleCommand): Promise<void>;
  /** the queue runs (the app keeps going in the background meanwhile) */
  running?(on: boolean, rooms: number): void;
  now?(): number;
  /** runs `fn` in `ms` (setTimeout) */
  later?(fn: () => void, ms: number): void;
}

/** The room queue of every robot set up in a Google home (one per home open). */
export class VacuumRunner {
  /** each vacuum's state when last seen here (its changes move the queue) */
  private seen = new Map<string, { state: string; selected: string }>();
  /** each robot's room refused while it headed home: sent again once it's there */
  private retry = new Map<string, QueueStep>();
  constructor(private h: VacuumRunnerHost) {}

  private now(): number {
    return this.h.now?.() ?? Date.now();
  }

  private robot(id: string): RobotProfile | undefined {
    return this.h.robots().find((r) => r.id === id);
  }

  private alertOf(rb: RobotProfile): Alert {
    return robotView(this.h.state(rb.vacuum)?.state, this.h.state(rb.vacuum)?.attributes.error as string | undefined, "", false, rb.overrides).alert;
  }

  /** Changes one robot's kept queue on the newest copy: `fn` works on its
   *  RoomQueue (and the kept extras) and returns what to send - or false: no
   *  change. Resolves to the step to send when this device's change was saved. */
  private change(rid: string, fn: (q: RoomQueue, k: KeptQueue, rt: RoomTimes) => QueueStep | null | false): Promise<QueueStep | null | undefined> {
    let out: QueueStep | null | undefined;
    return this.h
      .update((queues) => {
        out = undefined;
        const k = keptQueue(queues[rid]);
        const q = new RoomQueue(k);
        const rt = new RoomTimes(k.times);
        const res = fn(q, k, rt);
        if (res === false) return false;
        // (the room being timed is the room in progress. MIRRORED: sensor.py _sync_times)
        if (rt.run && rt.run.area !== q.current) rt.drop();
        const next: KeptQueue = { ...k, ...q.state(), times: rt.state() };
        if (JSON.stringify(next) === JSON.stringify(k) && !res) return false;
        queues[rid] = next;
        out = res;
        return true;
      })
      .then((saved) => (saved ? out : undefined))
      .finally(() => this.tellRunning());
  }

  /** A room claimed for sending (before it goes: two devices never both send it). */
  /** "Then" as two passes when the vacuum has no mode of its own for it. MIRRORED: sensor.py _sync_two_pass */
  private syncTwoPass(q: RoomQueue, v: GoogleVacuum | undefined): void {
    const two = q.mode === "then" && cleanModeFor(v, "then") === undefined;
    if (two !== q.two_pass) q.setMode(q.mode, two);
  }

  private claim(q: RoomQueue, k: KeptQueue, step: QueueStep, areas: number[], rt?: RoomTimes): void {
    q.sent(step.area!, step.mode);
    k.sent_at = k.claimed_at = this.now();
    k.sent_areas = areas;
    rt?.start(step.area!, step.mode, k.claimed_at / 1000);
  }

  private areasFor(rb: RobotProfile, room: string): number[] {
    const va = this.h.vacuums()[rb.vacuum];
    return va ? vacuumAreaIds(rb.vacuum, va, room) : [];
  }

  /** The dashboard's room queue actions (services.py vacuum_queue). */
  async action(data: Record<string, unknown>): Promise<void> {
    const rb = this.robot(String(data.robot ?? ""));
    if (!rb) throw new Error(`no robot vacuum '${String(data.robot)}'`);
    const action = String(data.action ?? "");
    const area = typeof data.area === "string" ? data.area : undefined;
    const index = typeof data.index === "number" ? data.index : undefined;
    const vs = this.h.state(rb.vacuum)?.state;
    const alert = this.alertOf(rb);
    const v = this.h.device(rb.vacuum)?.traits.vacuum;
    const step = await this.change(rb.id, (q, k, rt) => {
      q.taken_over = false; // (the queue is in use again: the note goes)
      this.syncTwoPass(q, v);
      let s: QueueStep | null = null;
      if (action === "mode") {
        // (from the next room on; one this vacuum can't do: ignored. MIRRORED: sensor.py queue_action)
        const mode = String(data.mode ?? "") as CleanMode;
        if (!vacuumCleanModes(v).includes(mode)) return false;
        q.setMode(mode, cleanModeFor(v, "then") === undefined);
      } else if (action === "add" && area) {
        q.add(area);
        if (data.start && (vs ?? "").toLowerCase() !== "paused") s = q.start(vs, alert, false);
      } else if (action === "remove" && area) q.remove(area);
      else if (action === "move" && area && index !== undefined) q.move(area, index);
      else if (action === "clear") q.clear();
      else if (action === "start") s = q.start(vs, alert, true);
      else if (action === "pause") s = { action: "pause", mode: q.mode };
      else if (action === "skip") {
        rt.spoil(); // (cut short: not timed)
        s = q.skip();
      }
      else if (action === "stop") s = q.stopAndClear();
      else return false;
      if (s?.action === "clean") this.claim(q, k, s, this.areasFor(rb, s.area!), rt);
      else if (s) k.sent_at = this.now();
      return s;
    });
    if (step) await this.send(rb, step);
  }

  /** A device changed: each robot on it - its queue moves on / lets go. */
  onDevice(d: GoogleDevice): void {
    for (const rb of this.h.robots()) {
      const st = this.h.state(rb.vacuum);
      if (!st || this.h.device(rb.vacuum)?.id !== d.id) continue;
      const was = this.seen.get(rb.vacuum);
      const selected = JSON.stringify([...(d.traits.vacuum?.selected ?? [])].sort((a, b) => a - b));
      this.seen.set(rb.vacuum, { state: st.state, selected });
      const again = this.retry.get(rb.id);
      if (again && st.state !== "returning") {
        this.retry.delete(rb.id);
        if (st.state === "docked" || st.state === "idle") {
          void this.sendAgain(rb, again).catch((e) => console.warn("Room Tiles: the vacuum queue didn't move on", (e as Error)?.message ?? e));
          continue;
        }
      }
      if (!was) {
        // (the first look: a room that ended while this device wasn't watching)
        this.catchUp(rb);
        continue;
      }
      void this.moved(rb, was, st.state, selected).catch((e) => console.warn("Room Tiles: the vacuum queue didn't move on", (e as Error)?.message ?? e));
    }
  }

  private async moved(rb: RobotProfile, was: { state: string; selected: string }, now: string, selected: string): Promise<void> {
    const alert = this.alertOf(rb);
    const idleStops = idleIsAStop(this.h.device(rb.vacuum)?.manufacturer);
    const t = this.now();
    const step = await this.change(rb.id, (q, k, rt) => {
      const ours = t - k.sent_at < OURS_S * 1000;
      // the room's clock (MIRRORED: sensor.py RobotSensor._changed): pauses left out, an alert spoils it
      if (alert !== "none") rt.spoil();
      if (now === "paused") rt.pause(t / 1000);
      else if (was.state === "paused") rt.resume(t / 1000);
      // something else picked the vacuum's rooms (its own app, Google Home) while a room of ours runs: let go
      if (q.current && !ours && was.selected !== selected && k.sent_areas.length && selected !== JSON.stringify([...k.sent_areas].sort((a, b) => a - b))) {
        q.letGo();
        return null;
      }
      if (q.onAlert(alert, t / 1000)) return null; // (12 h: given up - cleared)
      // (a room just sent: its moves are the room before it ending, seen late, or its answer - alerts only)
      if (was.state === now || t - k.claimed_at < SETTLE_MS) return null;
      this.syncTwoPass(q, this.h.device(rb.vacuum)?.traits.vacuum);
      const s = q.onState(was.state, now, alert, ours, idleStops);
      if (q.finished) rt.finish(q.finished, t / 1000);
      if (s?.action === "clean") this.claim(q, k, s, this.areasFor(rb, s.area!), rt);
      return s;
    });
    if (step) await this.send(rb, step, true);
  }

  /** A room in progress that ended unseen - while this device was closed, or
   *  in the minute after it went out, when the vacuum's moves don't count
   *  (stopped, or never taken): the queue does what it would have done
   *  watching. Nothing while the vacuum still cleans. */
  private catchUp(rb: RobotProfile): void {
    const st = this.h.state(rb.vacuum);
    if (!st || this.retry.has(rb.id)) return;
    const alert = this.alertOf(rb);
    const idleStops = idleIsAStop(this.h.device(rb.vacuum)?.manufacturer);
    const t = this.now();
    void this.change(rb.id, (q, k, rt) => {
      if (!q.current || t - k.claimed_at < SETTLE_MS) return false;
      rt.spoil(); // (it ended unseen: when isn't known - not timed)
      if (t - k.claimed_at > CATCH_UP_MS) {
        // (still at it - cleaning, paused, an alert: left as it is)
        if (!["docked", "idle", "returning"].includes(st.state)) return false;
        q.queue = [];
        q.current = null;
        q.error_since = null;
        q.gen += 1;
        return null;
      }
      this.syncTwoPass(q, this.h.device(rb.vacuum)?.traits.vacuum);
      const s = q.onState("cleaning", st.state, alert, false, idleStops);
      if (s?.action === "clean") this.claim(q, k, s, this.areasFor(rb, s.area!), rt);
      return s;
    })
      .then((step) => (step ? this.send(rb, step, true) : undefined))
      .catch((e) => console.warn("Room Tiles: the vacuum queue didn't catch up", (e as Error)?.message ?? e));
  }

  /** The room refused on the way home, sent again now it's there (still the
   *  room in progress: nothing changed it meanwhile). */
  private async sendAgain(rb: RobotProfile, step: QueueStep): Promise<void> {
    const t = this.now();
    const s = await this.change(rb.id, (q, k, rt) => {
      if (q.current !== step.area) return false;
      k.sent_at = k.claimed_at = t;
      rt.start(step.area, step.mode, t / 1000); // (its clock from when it really went out)
      return step;
    });
    if (s) await this.send(rb, s, true);
  }

  /** Sends a step to the vacuum (`next`: the queue moving on by itself - a
   *  room the vacuum won't take is left out, the one behind it tried). */
  private async send(rb: RobotProfile, step: QueueStep, next = false): Promise<void> {
    // (a room going out: looked at again once its first minute is over)
    if (step.action === "clean") (this.h.later ?? ((fn, ms) => void setTimeout(fn, ms)))(() => this.catchUp(rb), SETTLE_MS + 1000);
    const d = this.h.device(rb.vacuum);
    const v = d?.traits.vacuum;
    if (!d || !v) throw new Error("the vacuum isn't in the home");
    try {
      if (step.action === "clean") {
        const areas = this.areasFor(rb, step.area!);
        if (!areas.length) throw new Error(`room ${step.area} has none of the vacuum's rooms`);
        const clean = cleanModeFor(v, step.mode);
        // (the clean mode is the job's: set when a job starts, never between
        // rooms - Matter's CleaningInProgress; refused anyway: the room goes
        // in the mode it has. MIRRORED: sensor.py _set_clean_mode)
        const atRest = vacuumState(v) === "docked" || vacuumState(v) === "idle";
        if (atRest && clean !== undefined && clean !== v.clean)
          await this.h.command(d.id, { trait: "vacuum", action: "clean", mode: clean }).catch((e) => console.warn(`Room Tiles: ${rb.name}: clean mode not changed:`, (e as Error)?.message ?? e));
        await this.h.command(d.id, { trait: "vacuum", action: "areas", areas });
        const cleaning = modeWith(v.runModes, TAG_CLEANING);
        if (vacuumState(v) === "paused") await this.h.command(d.id, { trait: "vacuum", action: "resume" });
        else if (cleaning !== undefined && !(vacuumState(v) === "cleaning" && v.run === cleaning)) await this.h.command(d.id, { trait: "vacuum", action: "run", mode: cleaning });
      } else if (step.action === "resume") await this.h.command(d.id, { trait: "vacuum", action: "resume" });
      else if (step.action === "pause") await this.h.command(d.id, { trait: "vacuum", action: "pause" });
      else if (step.action === "dock") await this.h.command(d.id, { trait: "vacuum", action: "home" });
    } catch (e) {
      if (step.action !== "clean" || !step.area) throw e;
      // (refused while it heads home: sent again once it's there - once)
      if (next && vacuumState(v) === "returning" && !this.retry.has(rb.id)) {
        console.warn(`Room Tiles: ${rb.name}: room ${step.area} refused on the way home - sent again at the dock:`, (e as Error)?.message ?? e);
        this.retry.set(rb.id, step);
        return;
      }
      console.warn(`Room Tiles: ${rb.name}: room ${step.area} wasn't sent - left out of the queue:`, (e as Error)?.message ?? e);
      // (it never blocks the rooms behind it: off the queue, the next one tried)
      const again = await this.change(rb.id, (q, k, rt) => {
        if (q.current !== step.area) return false;
        q.current = null;
        k.sent_areas = [];
        if (!next || !q.queue.length) return null;
        const s: QueueStep = { action: "clean", area: q.queue[0], mode: step.mode };
        this.claim(q, k, s, this.areasFor(rb, s.area!), rt);
        return s;
      });
      if (again) await this.send(rb, again, true);
      else if (!next) throw e;
    }
  }

  /** Whether any queue runs now (a room in progress or waiting) - the app keeps going in the background meanwhile. */
  private tellRunning(): void {
    let rooms = 0;
    for (const rb of this.h.robots()) {
      const k = keptQueue(this.h.queues()[rb.id]);
      if (k.current || k.queue.length) rooms += k.queue.length + (k.current ? 1 : 0);
    }
    this.h.running?.(rooms > 0, rooms);
  }

  /** (the home opened: tell whether a queue runs) */
  start(): void {
    this.tellRunning();
  }
}

/** The vacuum queue's notification while it runs (this device's language). */
export function runningText(rooms: number): string {
  return tn("queue.running", rooms);
}
