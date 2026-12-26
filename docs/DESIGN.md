# Room Tiles - design decisions and rules

UI rules (controls, dialogs, look): [UI.md](UI.md).

The decisions behind Room Tiles and the rules contributors must keep. Change
this file when a decision changes.

## What Room Tiles is

Room-by-room control tiles and house maps for Home Assistant, in two clients
of one data model:

- the **Room Tiles dashboard** (sidebar panel + card, shipped inside the
  integration) for phones, tablets, computers and existing HA touchscreens;
- **touch-panel firmware** (wall or desk) (ESPHome, Elecrow CrowPanel Advanced ESP32-P4 boards,
  all 1024x600: 7" V1.0/V1.1/V1.2, 9", 10.1").

The integration (`custom_components/room_tiles`) owns all data; both clients
read it live and change it through the same actions.

## Data

- **Areas are Home Assistant areas.** A Room Tiles area's id is the HA area id;
  its name and floor follow HA (renames, moves, deletions). There are no
  Room-Tiles-only areas. Setup ticks which HA areas appear; unticked areas stay
  hidden with their tiles kept. New HA areas arrive hidden unless "include new
  areas automatically" is on.
- **Two grids per area:** 5x2 (10 tiles) and 6x3 (18 tiles). A simpler view
  for guests is simply a well-chosen 5x2.
- **A map always exists.** Without a drawn plan the integration generates one
  map per HA floor with a square per area. Maps are data (walls, windows,
  openings, filled shapes, zones linked to areas, links between maps), never
  compiled into firmware. Several maps: floors, a yard, anything.
- **Markers belong to a map and one of its LAYERS.** A layer is a group of
  markers with a zoom range: it shows from its start (`min_zoom`) to its end
  (`max_zoom`; none = on and on). Every layer whose range holds the zoom
  shows, so several show at once - e.g. "Main" always, "Rooms" adding detail
  from 3x, "Overview" (group markers) only up to 3x. A marker lives on ONE
  layer, so editing it never needs reconciling across layers. A new map has
  one layer (a starter map two: Main up to 2x, Rooms from 2x with each room's
  board tiles); the map editor (Map settings) adds (up to 6) / renames /
  deletes them, the Layer Editor sets each one's range (Starts at / Ends at
  - part of its draft, saved with the markers). The Layer Editor changes
  only the edited layer; the other layers showing at that zoom are drawn
  faded and can't be touched. The map / layer row lights every layer
  showing; a layer button goes to where it starts.
- **The zoom number is marker spacing, not map-in-view.** Markers have a
  fixed on-screen size, so the zoom compares how big the map is drawn with
  how big it is when it just fits a panel's map area (1024 x 552 CSS px):
  1 = the whole map on a panel; a phone showing the whole map is well
  below 1, a big monitor above. The same zoom - and so the same layer -
  means the same spacing between markers on every screen. Sizes are CSS px
  (the browser's scaled pixels), never device pixels. On the panels it is
  simply "whole map = 1".
- **A marker is one placement** of an entity. An entity may have any number of
  markers - on several layers (each with its own position) and several times
  in one layer. **A marker always controls its own entity**: no tap groups or
  connector lines; a light group is simply placed as its own entity (e.g. a
  "Groups" layer for groups, another for the single fixtures).
- **Long press on a marker** = its tile plus a tile for every HA group it is
  in (directly or through another group), closest group first, in a row that
  scrolls sideways - pick what to set right there.
- **Short names.** Tiles and map markers show a short name of at most
  15 characters (and narrow enough for a 5x2 panel tile in Roboto 22 px);
  pickers and dialogs show the full HA name - for Room Tiles' own entities
  the name Room Tiles gave them (their `own_name` attribute). HA composes
  friendly names its own, instance-configurable way (e.g. the device's name
  in front; Room Tiles' tile sensors sit on their appliance's device), so
  they're never taken apart. Short names are suggested
  automatically (abbreviations, whole words, never cut mid-word) and anything
  shortened is flagged for review (an HA notification links to the Short
  names dialog when new ones come up; the Settings dot shows while any
  wait). Nothing breaks unreviewed - the suggestion is used. They can be changed at any
  time. Two entities may share a short name - the area or map position tells
  them apart. A tile may override its entity's short name.
- **Short-name editing UI (dashboard):** every row shows the full HA name
  (read-only) and the entity's area next to the editable short name, so the
  user always knows what a short name stands for. Reviewing happens only
  there (no HA Repairs form).
- **Area Lights** (the lights button of an area): by default every light in
  the HA area (its own area or its device's), minus what HA itself leaves out
  of area targeting (hidden, disabled, settings entities) and minus the area's
  exclude list - worked out live from HA's registries, so new / moved /
  deleted / renamed lights need no upkeep (exclusions of lights that left the
  area are dropped; renames are followed). Optional override: one entity
  (e.g. a light group); if it's deleted the area falls back and the user is
  told. Toggle = any on -> all off, else all on. Devices with a screen should
  mark their backlight as a settings entity so it's never included.
- **New entities in HA join the catalog by themselves** (defaults.catalog_new):
  one added, enabled, or moved into an area (its own or its device's) that
  Room Tiles shows gets a catalog entry (`auto`) with its kind and the
  suggested short name. Only what a board would show
  (tile_item: never settings / hidden entities, appliance or pool parts,
  garage-opener settings, Room Tiles' own entities), and scenes and scripts
  (run_item - not scripts that need inputs). Short names' review dot
  only when the name had to be shortened. One the user removes from the
  catalog stays out (`catalog.hidden`). HA adds an enabled entity's state a
  little later: it's tried again when its state appears. Entities already
  in HA are not swept in on an update - only new ones.
- **Entities deleted in HA** (the registry's explicit "removed" event) are
  removed everywhere in Room Tiles - tiles become empty, markers go from every
  layer, the catalog entry and area-lights references go - and a notification
  lists what was removed where.
- **Entities disabled in HA** keep all their Room Tiles data (tiles, markers,
  catalog entry, names); re-enabling brings everything back. While disabled,
  on the dashboard and on panels: their tiles show a dimmed card with the
  name and "Disabled" (no controls, nothing asked of HA), their markers are
  hidden on the map but seen in the Layer editor (dimmed, "Disabled" by the
  name), Short names labels them, and no tile picker offers them (the
  panel's payload carries `disabled`; its picker leaves them out).
- **Scripts that need an input** (a required field - one tap can't run
  them) are treated the same way, with "Needs input" instead of "Disabled":
  a script on a tile that's edited to need one says so once HA reloads it
  (its action registered again), and comes back when the input is optional
  again (`needs_input` in the dashboard's feed and the panel's payload;
  defaults.needs_inputs reads the script's fields).
- **Entities merely missing** (no registry entry, integration not loaded yet...)
  are never removed: their tiles show "not found" and a Repairs notice lists
  them.
- **Brand-specific devices** (appliances, pool/spa): the tile reads a generic
  contract; per-brand presets map states to it. Unknown states fall back safely
  and the user is asked once.
- **Appliance rules in two parts:** reading one raw state (its phase, status
  words, time left: `appliance.py`, the brand presets in
  `appliance_presets.json`) is shared with the apps, which follow the same
  rules (`frontend/src/core/appliance-states.ts`, checked against shared test
  cases in `tests/vectors/`). What needs memory - Done until unloaded,
  Waiting for the dryer, a smart plug's power over time - is
  `appliance_unit.py`, in the integration only.
- **A new home's starting data, the same everywhere:** the automatic boards
  (`defaults.py`), tile kinds (`kinds.py`), short names (`shortnames.py`)
  and room order (`sync.py`) are the integration's for Home Assistant; the
  apps make a Google Home's (and, later, an Apple Home's) data with twins of
  them (`frontend/src/core/boards.ts`, `kinds.ts`, `short-name.ts`). Both
  sides pass the same cases (`tests/vectors/boards.json`, written by
  `tests/test_board_vectors.py`), so a home gets the same boards and names
  whichever smart home it is.

## Derived sensors are Room Tiles' job (no template YAML)

The original panels depend on ~30 hand-written HA template sensors: per-unit
state / status / time left for dishwashers and laundry, combined
`*_tile` sensors, the pool / spa set (mode, active body's temperature,
heater, target, state, status, time to target) and the robot vacuum's alert
and tile. Room Tiles must do all of this itself, behind the scenes:

- **The rule: where HA has a good generic interface, use
  it; where it doesn't, Room Tiles makes its own.** Lights, locks, covers,
  fans, switches, thermostats... use HA's own entities and services directly
  (any brand already works). Brand-specific tiles read only Room Tiles' own
  sensors: laundry, dishwasher, vacuum, pool and spa tiles never read a
  brand's raw entities or call its services directly; each device type has
  one Room Tiles sensor set + action set (its contract), and a **device
  profile** per brand / setup maps the real hardware onto it. A setup process
  gets each user's actual hardware connected to those sensors. Supporting new
  hardware - e.g. a vacuum without the HA interface used today - means a new
  profile; tiles, maps and the queue stay unchanged.
- **Device profiles, not templates.** Room Tiles recognises supported devices
  (washer, dryer, dishwasher - including dual-drawer -, robot vacuum,
  pool / spa controller) through the brand presets and creates what the tiles
  need as its own entities / derived data, from the device's raw entities.
- **At install:** setup lists the recognised devices ("Found: GE dishwasher
  (2 drawers), washer + dryer, Matic vacuum, iAquaLink pool / spa - add
  them?"); a tick creates their tiles' data. Unrecognised devices can be set up
  by hand from their entities (the generic "standard phases" / power-plug
  fallbacks).
- **Any number of each device type**: two pools, three
  dishwashers, several washers / dryers / vacuums - nothing assumes one.
  Every profile has its own id, sensor and tiles; setup names several
  of a kind after their HA devices ("Kitchen Dishwasher", "Bar
  Dishwasher"). A washer + dryer pair up automatically only when there's
  exactly one of each; otherwise each is its own tile and the user pairs
  them in the Appliances page.
- **A tile shows one or two appliances**: two = top /
  bottom halves (a double DishDrawer, washer + dryer); one = exactly a
  half's layout (same size), centred vertically.
- **Names may repeat**: tiles / appliances aren't forced
  to unique names (HA itself allows duplicates, and most tiles are HA
  entities). The appliance dialog notes a duplicate ("This is not a
  problem, but letting you know"); the tile / entity pickers show
  same-named entries with "<integration> · <entity id>" so they can always
  be told apart. Renaming an appliance renames its tile-picker entry.
- **An appliance's tile stands for the appliance.** Once Room Tiles finds an
  appliance or a robot vacuum (set up, waiting, or ignored), the tile and
  marker pickers offer neither the entities its tile is made of nor the
  other entities on its device - its own controls (Sabbath mode, child
  lock, power...). Lights are the exception: placed like any light. Pools
  and spas aren't covered: their pumps, lights and spa mode are real
  controls. Full control of an appliance, if added, belongs in an
  appliance dialog.
- **The appliance dialog** (Add and the pencil both open it): ONE dialog,
  the TILE CHOICE FIRST as cards - two on a tile: "One tile" / "Separate
  tiles"; one alone: "Its own tile" / "Share with <each other single one>".
  Picking a card never closes or replaces the dialog: it only changes what
  is shown below (one settings block, or one per resulting tile). Nothing
  happens until Save / Add, which does the split / combine and then stores
  every tile's settings; Cancel drops it all. Washer + dryer get "switch
  over until the dryer starts" either way: on one tile the rule is
  `unit:<dryer unit>`, on separate tiles `appliance:<dryer's appliance>`
  (the dryer's own sensor starting empties the washer's). A washer's
  default comes from whether there's a dryer: one around -> Switch Over
  until it starts; none -> Idle (straight back). Setup, Add by hand and
  Separate tiles all follow it (appliance_detect.washer_default). UI rule:
  buttons inside a settings dialog never close it or turn it into
  something else.
- **Setup always says what won't work**: hardware that
  isn't supported, and supported hardware with features missing (e.g. a
  vacuum without room cleaning), get a plain note at setup - never a silent
  gap. Unsupported features are disabled / hidden, not left as dead
  controls. Wording and detail to be tuned when setup is built.
- **Afterwards, automatically:** device-registry events drive it - a newly
  added supported device is offered (notification / dashboard prompt, not
  silently added); once set up, its tile joins its area's boards the user
  never changed (worked out again, so it sits where its kind goes) - a
  board the user changed is theirs: the dashboard asks and opens the tile
  editor there. Auto configure (tile editor) makes boards automatic again: this board
  only, both boards for the area, or all boards (a second confirm).
  A removed device's derived entities are removed and its
  tiles / markers listed in the "missing entities" Repairs notice; a
  replaced device can be re-linked to the existing tiles.
- **Settings:** a dashboard "Devices" page per profile: which raw entities
  feed it, unit names (Upper / Lower, Washer / Dryer), pairing two appliances
  into one tile, the brand state mapping (with the one-tap answers for unknown
  states), status wording language.
- **Clearing "done" (unload me):** a finished appliance stays "done" (the
  check animation - e.g. "clothes ready, take them out") until it is emptied.
  What clears it, in order of preference, set per appliance in its profile:
  1. the appliance's own door sensor, if its integration exposes one;
  2. a sensor the user picks (e.g. a separate contact sensor on the dryer
     door);
  3. last resort: tapping the animation on the tile resets it.
  The tap works in every case, as a manual override.
  **Only KNOWN signals empty a finished unit**: never "any
  status change" and never unavailable / unknown (dropouts). Checked on real
  data: LG washers / dryers go `end` -> `power_off` 30-55 s after EVERY cycle
  (auto power-off), and F&P drawers' cycle state never changes when a drawer
  opens - a status change says nothing reliable about unloading. A brand
  that reports its door INSIDE its status gets `door_states` in its preset
  (the exact raw states meaning "door opened"), treated like a door sensor:
  "Its door opening", ticked by default, can be unticked. Not needed by any
  current brand - add it with the first brand that does.
- **Pool / spa profile** (brands: Jandy iAquaLink, Pentair,
  Hayward; others by hand from their entities). Setup has to know the
  **equipment layout**, detected where the integration shows it and always
  confirmed by the user:
  - **Shared**: the spa sits on the pool, one pump and one
    heater switch between them - the system is in pool mode OR spa mode, and
    only the active body's temperature reads.
  - **Separate**: each body has its own pump / heater and both can run at
    once.
  - Pool only / spa only (one body).

  Room Tiles creates **per-body derived sensors** (pool, spa): water
  temperature (with "last read" while that body isn't circulating), heater
  state, target, state + status text, time to target - plus, for a shared
  system, the mode (pool / spa / switching / offline). The tiles read only
  these, never the brand's raw entities, so the same tiles work for every
  brand and layout:
  - **Pool tile** and **Spa tile** - one body each: separate and
    one-body systems.
  - **Pool / Spa tile** (the panels' combined one) - a shared system's only
    water tile: it follows whichever body is active (one pump and heater,
    so separate Pool and Spa tiles would only repeat it).
  - Room Tiles' own switch and button - the tiles never use a brand's raw
    switches, these route to them:
    - **Spa Mode** (shared only, `switch.room_tiles_<id>_spa_mode`): on =
      spa mode; it reads the system's spa-mode switch and acts like the
      spa going on / off below (its heater follows when the setting says so).
    - **Heater button** (every water tile with a heater = with the roller):
      bottom right under the roller, a flame (heat) or snowflake (chill),
      lit while on, gray while off; one tap on / off, no confirm (a heater
      is like a light; the controller keeps its limits). Off -> on picks the
      mode it was last in (`heater_next`; heat at first, cool for a
      chiller that can't heat); heat vs chill itself is changed on the HA
      Card. The combined tile's acts on the active body. Turning it on
      starts the body's pump first per "pump with the heater". No Heater
      switch tiles (they made a shared system three tiles).
    - A brand's own heater on / off switches (Jandy `_pool_heater` /
      `_spa_heater`) are recorded as the body's `heater_switch` and kept off
      the tiles, like the other equipment entities.
  - Icons (bottom left, like every tile): `icon_pool` / `icon_spa`; the
    combined tile's follows the mode.
  - Controls (set target, heater on / off, spa on / off) go through the
    profile's actions, which per brand / layout call the right raw entities.
  - A heater only runs with water flowing through it, so it's tied to ONE
    pump; some controllers (Jandy...) start the pump themselves when the
    heater goes on, some don't. Each body's heater has a
    setting "turning its heater on also turns the pump on" (default on):
    when Room Tiles turns a heater on (its action, the Spa tile's switch) it
    turns that body's pump on first - only if it was off; turning a heater
    off never stops the pump, EXCEPT the spa going off stops a pump that the
    spa going on started (remembered while HA runs). HA's own thermostat dialog bypasses it (Room Tiles never starts
    pumps on seeing a heater go on - that would catch controller schedules).
    While the pump is off with the heater on it says "Heater on - waiting
    for the pump". One heater can't serve two separate bodies.
  - Spa tile switch / Spa Mode = spa on / off (shared: spa mode); its
    heater follows when the setting "turning the spa on also turns its
    heater on" is on (default); a spa without a pump switches its heater.
    Pool tile and the combined tile: switch = the pool / active body on /
    off (pump, pool mode) - NEVER a heater (turning the pump on must not
    start heating the pool by surprise; heated pools run the heater on a
    schedule); no pump to switch = no switch. Roller = target only (never
    turns a heater on). The tile's details open the body's heater (HA's
    thermostat dialog). A body not circulating shows its last reading,
    dimmed.
- **docs/SUPPORTED.md is the public list** of supported brands / models
  (status verified / beta / planned / not supported, tested models, quirks)
  with a FEATURES-BY-MODEL table per device type (works / partly / not
  possible / unconfirmed). BETA = supported from what can be read online
  (integration source, docs, owner reports) but no Room Tiles user with that
  model has confirmed it; presets carry `confirmed_models` and setup notes
  "beta" for any other model. A model leaves beta ONLY through the formal
  report procedure (CONTRIBUTING.md "From Beta to Verified"): an
  in-app report with evidence -> a replay test in CI + feature rows checked
  -> confirmed_models / SUPPORTED.md updated in a release.
  Every preset, finder or capability change updates it in the same commit.
- **Unknown raw states are asked once**: every preset lists the
  states it knows (from the integration's source); anything else counts as
  running and is asked on the Appliances page (Running / Paused / Not
  running / Error; a Repairs notice; the Appliances dot). The answer is the
  unit's override. Users can volunteer their answers back (TODO "Report
  unknown states back") so released presets learn them.
- **Wording stays in one place** (the integration, translated), never in a
  display - same rule as the original template sensors. Token substitution
  from ONE JSON FILE PER LANGUAGE (`custom_components/room_tiles/wording/
  <lang>.json`): `strings` (token -> text with {placeholders}, e.g.
  `pool.heating_to`) - display text only.
  Code only uses tokens (`wording.t()`); English (`en.json`) is the full
  set, a missing token falls back to it. Adding a language = adding a file;
  changing wording = editing it - no code. The local way of saying a thing,
  not word for word ("Switch Over" = "into the dryer"). The brands' own
  wording ("Main Wash") is shown as it comes. Tests check every file (valid,
  known tokens, the same placeholders as English).
  The SAME goes for the dashboard: every piece of UI text - labels, tooltips,
  hints, help, aria-labels - is translated through a token table, nothing
  shown to a person is left in code.
- **Every display shows its own language**, whatever HA's language is. A
  panel and a dashboard device each pick a language; the sensors' text
  (`tile`, `status`...) is in HA's language, so each sensor also gives the
  same as WORDS in no language (`tile_words`, `status_word`, a unit's
  `status_word` / `time_word`: JSON text, since HA hands attributes to the
  panels as text) - tokens with their values ("pool.short.heating" + 49
  minutes). The dashboard (frontend/src/words.ts) and the panels
  (firmware words.cpp, filled in by the state hub) render them from the same
  wording files; the panels' string packs carry the wording too. The text
  stays for older panels and other cards.
- **Logic mirrored between the integration, the dashboard / apps and the
  panels is marked** on both sides with a `MIRRORED:` comment naming the
  other side - a change to one must be made to the other (and
  `grep -rn MIRRORED` lists them all). Where shared cases exist
  (`tests/vectors/`), regenerate them from the Python and run both test suites.
- Existing hand-made sensors keep working: a tile can still point at any sensor
  whose `tile` attribute follows the documented contract (the escape hatch).

## Short names follow renames in HA

A short name edited by hand sticks - until the entity, its device or the
area is renamed in HA by the user (an entity's `name`, a device's
`name_by_user`, an area's name): then it's suggested again from the new
name (ops.follow_entity_name, sync.py), review only if it had to be
shortened. A new entity id, or a name the integration changes
(`original_name`, the device's own `name`), leaves it as it is.

## Short names are shortened per language

The short names THEMSELVES are per installation (Room Tiles' data, one per
entity / area, editable) and never change with the language. Only the rules
for SUGGESTING one - once, from the HA name, written in the owner's
language - are per language: `shortening/<lang>.json` (separate from the
display wording; abbreviations, whether dropping vowels stays readable),
chosen by HA's language; a language without a file gets the generic rules
(whole words dropped from the end, then trimming). English: its
abbreviations, then the longest words lose their vowels ("Garage" -> "Grg") -
kept only if that saves a word, otherwise words stay whole - then words
dropped from the end. Anything shortened is flagged for review.

## Privacy: what reports send

Anything Room Tiles helps send back (model reports, bug reports, unknown
states, recorded cycles, logs) follows one rule: **no personal data, and
nothing that ties it back to the user or their home.**

- **Allowed:** brand, model number, integration + version, Room Tiles + HA
  versions, the preset, raw device states, the user's own answers, feature
  checklists, durations *relative* to the start of a recording.
- **Never:** names (people, the home, areas, entities - user-typed names can
  hold anything), entity ids (they're often named after people / rooms - they
  become role placeholders: `status`, `door`, `time_left`, `pool_temp`...),
  serial numbers and MAC addresses (they hide in unique ids and entity ids,
  e.g. a dishwasher's serial), IP addresses, host names, URLs, emails,
  account ids, tokens, locations / coordinates, wall-clock timestamps (they
  reveal routines - only relative times), free text from HA.
- **Logs and recordings are scrubbed** before they're shown to the user:
  an ALLOW-list (only the fields above survive; anything unrecognised is
  dropped, never "probably fine") with its own tests, run on everything sent
  (`report.py` scrub(): the report layout REPORT, each value typed, every
  string checked against addresses / ids / serials / times / the home's own
  words from `secrets_from_hass`; brand, model and version fields come from
  the device, so the home's words don't touch them - a device the user
  named "John's Bosch" still reports "Bosch"). **Times become deltas:**
  every full timestamp in a report (a date with a time, epoch seconds or
  milliseconds) becomes its distance from the report's earliest - a
  recording's `t` in seconds, any other value as `+<seconds>s`; the earliest
  shows as 0, its date and time are never sent. A clock time with no date
  ("1:05 pm") can't be placed: dropped. Logs aren't in the layout
  yet: free text, so they need their own form (codes, not messages) first.
- **The user sees it all first:** before anything is sent, the exact payload
  is shown with a plain statement of what's in it and what isn't ("No names,
  serial numbers, addresses or times of day - only these model details and
  states"). Nothing is sent without the user submitting it.
- **One report = one device** (an appliance, for now), started from that
  device; never other devices, the rooms, the map or settings. The flow
  (`<rt-report>`, frontend/src/report.ts), nothing collected before step 3:
  1. **"Send a report?"** - what it is, a public GitHub issue from the
     user's own account. Yes / Not now.
  2. **"Do you have a GitHub account?"** - asked BEFORE any work, so nobody
     reaches the end without one. Yes, continue (remembered in this browser)
     / No, how do I get one? (free: github.com/signup) / Not now.
  3. **"Check before sending"** - `room_tiles/report_preview` (websocket.py)
     scrubs the draft with this home's own words and adds the versions: the
     device it's about (its name here - shown, never sent), what the report
     holds (summary), "The report never holds names, addresses, serial
     numbers or times of day"; Cancel / **Review and send** (not a bare "Send":
     it must not sound as if the report goes out now).
  4. **Review and send** - "Copy and paste this into the GitHub issue": the issue's
     text exactly as it goes in (its own big dialog), and one button:
     **Copy and open GitHub** (one button that says what it does) copies it
     (in the tap, before GitHub takes the focus) and opens a new issue in the kind's form with only its
     title: never the report in the address - GitHub puts text it was
     given in an address back over a paste. The user pastes, reviews and
     submits it there. Under the report: what to do next, or "could not be
     copied - select it and copy it".
  A developer build has gear > Test report: a sample full of what must not
  go out (DEV_BUILD).
- **Unknown states** (the first report): after the user answers a state an
  appliance's preset didn't know (Appliances page), its card offers "Also
  tell Room Tiles about "<state>"?" - Tell Room Tiles / No thanks. The
  dashboard names only the appliance, unit, state and answer; HA builds the
  report from the device (report.py build_unknown_state: brand, model,
  versions, the integration and its version, the kind and preset, the
  status sensor's own list of states, the answer as running / paused / off
  / error), then scrubs it.
  **Report all my answers** (the end of the set-up list, once any answer
  exists - appliances' states and vacuums' codes): the draft is just
  `{all: true}`; HA builds `answered` (report.py build_all_answers), one row
  per appliance unit / vacuum with answers - the same facts as above, the
  answers in the report's words - and the title counts them ("Unknown
  states: 3 answers for 2 devices"). Nothing records what was sent: it
  sends every answer each time.
- **Report a problem** (cycles.py, frontend/src/problem.ts): every set-up
  appliance's, pool's and robot vacuum's card has "Report a problem", for
  wrong behavior even when every state is known. A "cycle" is a wash / dry
  / dishwasher cycle, a pool's pump run (its pump on, or the tile heating,
  cooling or switching) or a vacuum's clean (leaving the dock to docked).
  Its own first step, then the three above:
  - **"What went wrong?"** in the user's own words (up to 2000 characters),
    and with two units on one tile, which one.
  - **"When did it happen?"**: recent cycles from HA's history (the last 7
    days, `room_tiles/problem_cycles`: running by the device or by what
    Room Tiles showed, gaps under an hour merged; times shown to the user
    only); for a pool also "The last 6 / 24 hours" (a pool's problem isn't
    always one run); or **"Record the next cycle"** (pump run, clean; "...
    from now on" when one is running; the only choice when HA keeps no
    history for it).
  - **What it holds:** every entity of the devices behind what Room Tiles
    reads, not only those entities, by role - Room Tiles' own (`status`,
    `time_left`, `door`; `pump`, `spa_mode`, `pool_temp`, `spa_heater`...;
    `vacuum`, `error`), else the integration's own word for the entity (its
    translation key, else the name it gave it; never a name the user typed)
    - and what the tile showed (`room_tiles`, a pool's `room_tiles_pool` /
    `_spa`: an appliance unit's phase, status, minutes left, running; a
    pool's or vacuum's sensor less its names, ids and panel text), from 5
    minutes before the cycle to up to an hour after. A vacuum's room queue
    (HA area ids) goes as `area_1`, `area_2`... in the order they first
    show: the queue's moves stay readable, the rooms don't go out.
    Only changes are kept (an attribute row holds what changed); a number
    that keeps changing (a power reading) is thinned to one row per 30 s
    with its last value kept; at most 3000 rows (more: counted as
    `trimmed`). **HA stopping and starting** inside the cycle is in it
    (`events`): for a past cycle from the recorder's own log of its runs
    (a crash shows as a stop that wasn't clean); for a recording from its
    own marks (below).
  - **The user's words are theirs:** sent as written, outside the checked
    data (`description`; the issue quotes them above the JSON). The check
    step shows them with what looks like a name from the home, an address,
    an email, a phone number, a time of day or an id pointed out
    (`description_warnings`), each with Remove it - pointed out, never
    removed for them. "Apart from your words, the report never holds..."
  - **Recording the next cycle** is done by the integration, not the
    browser (`Recordings`, .storage/room_tiles.recordings): it waits for the
    cycle to start (keeping only the last 5 minutes before it; a week with
    no cycle: given up, "No cycle started"), then records until the cycle
    is over - an hour after both the device and Room Tiles say it stopped
    with nothing happening (a word changing, or a number moving a real
    step - a power reading jittering doesn't count), Stop on the card, or 12
    hours (a pool: 24 - its pump can run all day). HA stopping is marked when it stops; starting again is marked,
    with a stop that never got marked (a crash) placed at the last save;
    every entity is read again at the start, so changes made while HA was
    down show. The file is written at most once a minute (and when HA
    stops). When it's over, an HA notification links to the Appliances
    page, where the card says "The cycle is recorded" - Review and send /
    Delete. After Copy and open GitHub it asks "Did the report go through?" - Yes,
    delete it / Keep it (Room Tiles can't tell whether the issue was
    submitted). One recording per appliance / pool / vacuum; one nobody
    sent is deleted after 30 days.
  - **Too long to paste** (GitHub takes about 65,000 characters in an
    issue): the view says "Attach this report to the GitHub issue" - **Save and
    open GitHub** (an app's Share sheet, then GitHub - host keepFile).
- **Model reports** ("Report how this model works"; model_report.py,
  frontend/src/model-report.ts): a set-up appliance, pool or robot vacuum
  that's beta - an appliance unit whose device model isn't in its preset's
  `confirmed_models`, a robot whose preset + model isn't in
  CONFIRMED_ROBOTS, a pool system whose preset + layout isn't in
  CONFIRMED_POOLS (its devices have no model) - says "Beta" on its card
  (the feed's `beta`: "<kind>:<id>" -> its beta units), with Report how it
  went. One step of its own, then the three above: which unit (the beta
  ones), **how it went** (works / partly / doesn't work - needed), **each
  feature** of its kind (SUPPORTED.md's "Features by model" rows:
  `model_report.FEATURES`, a laundry pair's washer + dryer on one tile, no
  spa row without a spa) as works / partly / doesn't work / not tried
  (not tried until answered), anything to add (the user's words, checked
  as above), and **a recent cycle's data** (pump run, clean, a pool's last
  hours - the most recent picked, or "Don't add any": the same rows as
  Report a problem). HA adds the brand, model, integration and versions.
  The issue: "Model report (partly works): <brand> <model>", label
  model-report.
- **Send feedback** (settings menu, frontend/src/feedback.ts): "What would
  you like to send?"
  - **Report a bug:** "What happened?" and **"Where did it happen?"** - this
    dashboard (the browser goes with it: its name, major version, system and
    window size - never the whole user agent; and Room Tiles' own last 10
    uncaught errors and rejected promises on the page - frontend errors.ts,
    kept in memory only: each its message, how many seconds ago, where in
    Room Tiles' code (file:line:column); HA masks the message's URLs,
    emails, ids, times, entity ids and the home's own words -
    `_error_text` - rather than dropping it), an ESP32 panel (which one, if
    there are several - never its name; HA adds what it knows of it,
    report.py `panel_facts`: board, firmware label or build, hand-built,
    the Wi-Fi chip's version, online, ESPHome's reset reason, uptime, free
    heap / largest block / PSRAM, the asset area's size, and its restarts
    over the last 24 hours from the uptime's history - how long ago each,
    never when), an
    appliance, pool or vacuum (only when one is set up; the list of them
    shows right away, and a tap opens that one's Report a problem with the
    words kept - its cycle data is what finds those problems; the note says
    so), or somewhere else.
  - **Suggest an idea / Ask a question:** the user's words.
  - **Include device data to help troubleshoot** (a bug or a question; off
    by default, dimmed while a bug goes to an appliance's Report a problem):
    ticking it opens the entity picker (up to 20); the draft carries
    `devices_picked` (entity ids, never sent). Each becomes a `devices` row:
    domain, state and attributes, plus - from HA (report.py
    `picked_devices`) - its device's brand, model and versions and its
    integration; from a Google home (google-source.ts, google-home.ts
    `deviceRow`) - its Google type, online, manufacturer and traits (keys in
    snake_case). The allow-list keeps an attribute or trait field only if
    its key is a plain word and its value a short value (a nested one: one
    level); names, ids and serial numbers go.
  Then the three steps above (kinds `bug` / `idea` / `question`): the words
  checked the same way, the versions added. No text guessing: the user
  picks where a problem belongs.
- **Download diagnostics** (HA's own, diagnostics.py): the setup's shape
  for an issue written by hand - versions and schemas, each area's settings
  and its boards' tile kinds, the maps' counts (walls, rooms, zones...),
  markers by domain, the catalog by kind, the appliances' / pools' /
  robots' presets and options, how many units are beta, the recordings'
  status, the panels (board, firmware, status, layout, theme, language).
  Never a name, an entity id or a device id: areas area_1..., floors
  floor_1..., appliance_1 / pool_1 / robot_1.
- **Issue forms** (`.github/ISSUE_TEMPLATE/`): each kind opens its own form
  (bug, idea, question, problem, model report, unknown state), which applies
  its label (bug, enhancement, question, problem, model-report,
  unknown-state); the report fills the form's `report` field. A feedback
  issue's title is the start of the user's words; a device report's is its
  brand and model.
- **The channel is said too, before sending:** reports go as a GitHub issue
  posted from the user's OWN GitHub account - so they need one and must be
  signed in (the prefilled issue: GitHub asks them to sign in; the in-app
  route: they sign in once, approving Room Tiles on GitHub). The issue is
  PUBLIC: anyone can see it together with their public GitHub profile
  (username, avatar, whatever they've made public). Their email isn't shown
  unless it's public on their profile, and the in-app sign-in asks only for
  permission to post issues - never email or private data. They can edit or
  delete the issue later (copies such as notification emails may remain).
  An anonymous route (a relay) is a later option.

## Nothing of Room Tiles' is exposed to voice assistants

Entities Room Tiles creates (tile sensors, the "<Area> Lights" lights) are
never exposed to Alexa, Google Assistant or Assist by Room Tiles: HA would
expose some new entities by default and the assistant announces a new
device. Room Tiles sets "not exposed" when it makes an entity, and only
where nothing was chosen - a user who exposes one keeps that (voice.py).

## Every entity starts cleanly

Every entity Room Tiles creates must come up without errors when HA starts
or restarts with stored data - not only when it's first added at runtime
(a pool sensor once failed only at start-up: the config entry isn't
"loaded" yet while its entities are added, so entities get what they need
at creation, never by looking the entry up). `tests/test_startup.py` loads
the latest storage fixture and checks every expected entity exists and
nothing logged an error. A NEW entity kind is added to that fixture and to
the test in the same change.

## Graphics and animations

- **One source of art for both clients.** The master artwork (196 px
  appliance sprite sheets, full-size PNGs) and the generator scripts live in
  `assets/`; they produce the panel firmware's LVGL arrays AND the dashboard's
  web files (WebP sprite sheets animated with CSS `steps()` at 16 fps, 2x/3x
  images, SVG where simpler). CI checks generated files are current.
- **The Room Tiles icon**: the dashboard's grid
  icon with each rounded outline in a tile colour (lights amber, blue,
  covers green, locks purple - the blue tile stays blue though switches are
  raspberry now). Master: `custom_components/room_tiles/themes/masters/brand/
  room_tiles_icon.svg`; `assets/tools/make_brand_icon.py` draws the same
  geometry into `custom_components/room_tiles/brand/` (HA 2026.3+ shows a
  custom integration's own icon.png / icon@2x.png / dark_ variants) and any
  size on demand (the panels' boot screen). The HA sidebar keeps an mdi icon
  (panels must use one).
- **Colours** come from one tokens file that generates both the firmware's
  `ui_theme.h` and the dashboard's CSS variables.
- **Art formats:** 256-colour palette, alpha on/off only (never blended),
  lossless WebP. Browsers decode every image to 32-bit RGBA anyway (no
  palettised or 16-bit textures on the web/GPU), so 8-bit sources only cut file
  size. Sprite animations move the sheet with CSS transform `steps()` on its
  own layer - compositor-only, no repaint per frame; only animations on screen
  are loaded.
- **Animations setting, per device** (dashboard ⚙): follow the device's
  reduced-motion setting (default) / always / never. When following a device
  that asks for reduced motion, a one-time notice says the animations are
  paused, where to change the device setting, and offers "Always animate";
  choosing "Follow device setting" again re-arms the notice.
- Panel controls (roller, switch + knob, colour picker) are rebuilt as web
  components with the same artwork. Animations honour "reduce motion".
- **Words on the switches** (rules.ts switchTrack / SWITCH_WORD, controls.ts
  RtSwitch, board.cpp switch_words_ - MIRRORED): the track pictures have no
  words; each display writes its own (`switch.on` / `off` / `open` / `closed`
  / `locked` / `unlocked`) in capitals, centred in the part the knob leaves
  free (the knob + 6 px to 8 px from the round end; a 6x3 tile's own 22 / 5
  px). Both words of a switch share one size, the first that fits both,
  16 down to 11 px a pixel at a time (6x3 tiles: 11 down to 9). Colors: `switchTextOff`, and `switchText`
  or a kind's own (`switchTextLight` ...). Languages without a short word
  that fits a small tile's on / off switch use On / Off;
  tools/check_panel_text.py checks every language fits.
- **Temperature rollers in the home's unit** (rules.ts tempScale, board.cpp
  temp_scale - MIRRORED): HA's unit system (`hass.config.unit_system`; the
  panels: `celsius` in their settings), a Google home the phone's region.
  Fahrenheit: thermostats 80 to 65, the pool / spa 104 to 80, whole degrees.
  Celsius: thermostats 27 to 17 in half degrees (whole when the thermostat's
  `target_temp_step` is 1 or more), the pool / spa 40 to 27 whole. A row's
  value is what's sent (the thermostat and the auto band in HA's unit); half
  degrees and the band's ends show one decimal in the language's mark
  (`common.decimal`, "21,5" - kept equal to the browser's by
  i18n-forms.test.ts). "26,5" fits the roller's selected font on both tile
  sizes (55 of 68 px, 41 of 46 px).
- **Themes: Dark, Light, Christmas, Holly & Ivy.** All but Light are drawn
  for a dark background (Holly & Ivy: the grown-up Christmas - candles,
  holly, ivy, brass, poinsettias; its art drawn as SVG in
  tools/themes/holly_ivy/), so the Room Tiles page stays dark even under a light HA theme. Each device
  picks its own (dashboard ⚙ → Theme, per browser; a panel's settings →
  Theme, its setting in HA). Components use only Room Tiles' own `--rt-*`
  CSS variables (from `frontend/src/theme.ts`; never hard-coded colours,
  never HA's theme variables - CI fails otherwise); images go through
  `assetUrl()`, which picks the theme's folder. **A theme is a folder in the
  public theme format** (docs/THEMES.md, format 1): `assets/themes/<id>/
  theme.json` (names per language, colours, `off`, `order`, `default`) + any
  pictures of its own - same names and sizes as the masters, which fill in
  the rest; colours it leaves out come from the default theme. Nothing lists
  the themes by hand: the builds read the folders (`assets/theme_format.py`,
  `frontend/theme-data.mjs`), the panel packs carry each theme's name
  ("theme.<id>" in the wording) and the integration reads
  `panel_packs/themes.json` (written with the packs).
- **Bundled and installed themes, one list** (docs/THEMES.md "Installed themes").
  Bundled themes ship in the release zip **prebuilt** (their panel packs,
  their web pictures, `themes.json`) - built by us, nothing to do on the HA
  box. Installed themes (`/config/room_tiles_themes/<id>/`, a folder or its
  zip) are **built by the integration** with the same pipeline
  (`custom_components/room_tiles/themes/`: fmt / panel / web, run in the
  executor, one theme at a time), once, and cached in HA's cache folder
  (`/config/.cache/room_tiles/themes/`, not in backups) by their files'
  fingerprint and the packager's (default art, panel format, quantizer).
  Looked for at setup, when a dashboard's settings menu opens
  (`room_tiles/themes_check`) and every 5 minutes - no folder, nothing
  runs. A changed theme stays in use as it was until its new build is
  ready; the default art (`custom_components/room_tiles/themes/masters`,
  shipped in the zip for this) fills their gaps, the default theme their
  colours. Rules:
  - **Ids never clash:** an installed theme is `user:<id>` everywhere it's
    stored or sent (panel / browser settings, pack names `theme-user:<id>`,
    its web pictures under `/room_tiles_themes/<build>/web/` - a new
    address with every build); a bundled one is its plain id. A user's `christmas` is a second theme, and a Room Tiles update
    adding a bundled theme never takes an installed one's place.
  - **The default is always bundled** (`default` in an installed
    theme.json is ignored): a missing or broken installed theme falls back
    to it, with a Repairs notice naming the theme.
  - **Lists:** bundled first (their `order`), then installed (their
    `order`, then name); names come from each theme.json in the device's
    language - for installed themes the panels get them in the payload.
  - **Format:** one format for both. A newer `format` than this release
    reads is skipped with a notice; older formats are read or converted.
  - **One packager, two outputs:** from a theme folder it makes, in one
    pass, the panel pack and the web set (pictures resized from 2x / 4x,
    sRGB, gaps filled from the default art, checked; the animations as the
    dashboard's WebP sheets - full colour: the palette is the panels' memory
    limit). **The dashboard only ever loads the packager's output** (its
    own served folder), never a theme folder's raw files. The bundled
    themes go through the same packager (at our build), so both reach the
    browser the same way. Colours with a meaning (heat / cool, the vacuum
  queue's states) are the same in every theme. Text on a coloured fill
  uses `onAccent` (a primary or selected button, a lit play button) or
  `onBright` (the amber Done button, tags) - never `text` / `page`, which
  swap places in the Light theme. Themes: Dark (the default), Light,
  Christmas.
- **A picture for "off" - any icon, any theme, optional.** A theme may draw
  an `<icon>_off.png` for any entity icon (and `bar_area_lights_off` for the
  Area Lights button); nothing lists them - the dashboard's build reads the
  theme folders (`frontend/off-art.mjs`) and the panels' firmware has a slot
  for every icon's off picture, so a theme pack adds one without a firmware
  update. Shown on the tile and the map marker (grayed there, like every off
  marker) whenever the entity isn't active by the markers' rule
  (`map.ts` markerActive / iconOn): a light, switch or fan off, a cover
  closed, a lock locked, a thermostat off, an appliance or pool idle, a
  vacuum docked, a scene not just tapped. Without one an icon looks the same
  in every state. Christmas draws its own (the reindeer's nose goes dark,
  the blind comes down, the garage shuts, the present closes). **Dark and
  Light generate theirs** (`assets/tools/make_off_icons.py`, run by the
  dashboard build): the icon in the markers' gray, inside a thin outline in
  the type's full colour, shrunk so on and off are the same size.
- **Off markers** keep their ring in the type's full colour (the face plain,
  the icon gray) - with the tiles' outline, gray = off and the colour = what
  it is, alike on the map and the board.
- **Buttons a theme draws itself** (`theme.ts` BUTTON_ART): the Area Lights
  and Map buttons, the Map tile's picture, the scene / script play button,
  the gear - pictures in `assets/themes/<theme>/ui/` (`bar_*`, `tile_map`,
  `run_gift`, `icon_settings`); the panels and the dashboard both use them
  when the theme has them, else the icon glyphs (the panels' gear is always
  a picture). Controls (close, back, zoom, the queue's play / pause) and
  glyphs with a meaning (the heater's flame / snowflake) stay glyphs.
- **The Room Tiles icon** (the panels' top bars, far left): a theme may draw
  its own as `ui/brand_bar.png`, 48 x 48 - the logo still easy to make
  out: the icon's four squares in the middle (same size, place and colors);
  the theme's art goes around, behind and may go over them (the Christmas
  one hangs in a wreath), covering at most 40% of each square.
  `build_panel.py` refuses one that hides more. Panels
  only for now; without one, the icon built into the firmware.
- **Licence of the artwork:** all of it is AI-generated; it is published as
  CC0 (free to use, no conditions).

## Panel firmware

The ESP32 panels (on a wall or a desk) run Room Tiles firmware (ESPHome + LVGL, `firmware/`). They
show and use what the integration holds; nothing about a house is compiled in.

- **Flash layout (16 MB, frozen 2026-11-14):** two firmware slots (5 MiB
  each, so an over-the-air update can always fall back), one **asset area**
  (5.8 MiB: the theme up to 5.56 MiB - `build_panel.py` refuses a bigger
  one - and the wording in its last 256 KiB; that split is the firmware's,
  so an update may move it), 64 KiB of settings (NVS) and 64 KiB for a crash
  report. Changing the layout needs one USB flash per panel; updates are
  over the air after that. Firmware room was put first: a firmware that
  outgrows its slot can't be updated at all, a theme that outgrows its
  space only has to draw less. Measured 2026-11-14: firmware 2.0 MiB
  (3.2 MiB with the Wi-Fi chip's image), biggest theme 2.6 MiB.
- **Art is downloaded, not compiled.** The firmware has a fixed slot per
  image; the integration serves a **theme pack** (every image already in
  the display's own format, plus the theme's colours) and the panel stores
  ONE theme in its asset area, drawn straight from flash (no decoding, no
  working memory). A theme change or new art in an update = a download,
  never a reflash. While a pack downloads, or if one is broken, tiles draw
  in plain colours without art and the panel retries. The **round panel** gets
  each theme's round cut (`theme-<theme>-round`, assets/build_panel.py
  ROUND_SKIP: no 6x3 sizes, map markers, tile picker icons or large clock -
  about 60% of the full pack); the integration knows a round panel by the
  board it reports. A download is held in PSRAM at exactly its length (the
  round panel's 8 MB has no room for a doubled buffer).
- **Image formats:** sprite sheets 8-bit palette (I8; never scaled or
  rotated on the panel - one image per size), icons 16-bit with alpha
  (RGB565A8). 16-bit sprite sheets render faster but are about three times
  the size - possible later if the firmware slots can shrink.
- **Wording is downloaded too:** the panel's string table for its language
  (the same tables and keys as the dashboard, plus panel-only keys) is stored
  in the asset area. A wording fix or a new language = a download.
- **Fonts are compiled in** (Roboto at the panel's sizes) with Latin-1
  Supplement + Latin Extended-A and the usual punctuation - every language
  Room Tiles has, and accented names in any language. Other scripts (Greek,
  Cyrillic, CJK) would need runtime fonts (LVGL's TrueType renderer) - later.
- **Theme and language are per panel**, defaulting to the house theme and
  HA's language. They can be changed on the panel (its settings) or in the
  dashboard; both write the same setting in HA, so they always agree.
- **Getting the data:** the integration publishes a small revision per
  panel (pushed over the ESPHome API, which the panel already holds open);
  when it changes, the panel fetches its payload (JSON, schema-versioned)
  over HTTP from the integration and swaps it in. Theme packs and string
  tables come the same way. A released install gets its packs with the
  integration (an update restarts HA anyway; HA's Reload of the integration
  also reloads them). HA keeps no pack in memory (packs.py): the packs stay
  gzipped on disk, only each one's header (its id and size) is read up
  front, and a pack is read when a panel asks for it and let go once sent -
  a pack that changed on disk since (an update before the restart) is sent
  as it is now, and the headers are read again. The dashboard's pictures
  are files HA streams from disk too, and a browser fetches only its theme's. In a developer build, packs rebuilt in the source
  are served live: their files are checked every
  10 s, a new set loads once they've stopped changing, and the revision
  moves only when a pack's content hash changed (the update watch skips
  `panel_packs/`). Entity states stay on the ESPHome API's state
  subscriptions, as today.
- **Developer build** (`DEV_BUILD`, const.py): the integration running
  straight from the Room Tiles source (`assets/build_panel.py` beside it),
  never a released install (the Marketplace copies only the integration). Decided once
  at startup and logged as a warning. Every development-only behavior
  checks it - search for `DEV_BUILD` to find them all. Today: packs rebuilt
  on disk are served live, the demo home on a panel and remote control
  of a panel (below).
- **The demo home on a panel** (a developer build only; demo.py - the
  landing page's panel pictures): `tools/demo/make_demo.py` writes
  panel.json (the made-up home's areas, tiles, maps and states, as HA's
  ESPHome integration sends them); in `<config>/room_tiles_demo/` with a
  panels.txt naming panels (one a line), those panels get it - their own
  settings kept, the area, the home and its states the demo's. The panel
  then asks HA for no states and takes none it pushes (a demo entity can
  share an id with a real one), and what it sends back - a tap, a setting
  - is never carried out. Unlisted, it restarts into the real home. The
  panel's side is built in only when a build is made by hand with
  `ROOM_TILES_DEMO=1` (never in a release's: a released panel can't be
  shown states that aren't HA's).
- **Remote control of a panel** (a developer build only; remote.py,
  remote_link.cpp - for trying builds from afar): a panel built by hand
  with `ROOM_TILES_REMOTE=1` (never in a release's) keeps one signed GET
  open to `/api/room_tiles/panel/remote`. Room Tiles answers 200 (signed
  for an empty body) and then writes a line per touch the dashboard sends -
  `<n> <ev> <x> <y> <mac>` (ev d press, m move, u lift; k every 15 s to say
  the link is alive), numbered from 1 and each signed with the panel's key
  for that request, so nothing on the network can add, change, reorder or
  replay one; anything else ends the link. Each stream request is good
  once, and a panel's newer stream ends its older one. The panel wraps its
  touchscreen's read callback: a touch is read as a finger on the glass
  (the tap guard, the map's drags and the dark screen's wake alike) - one
  per read, so a tap's press and lift never share one, a run of moves read
  as the latest, a press let go when the link ends or after 10 s without a
  word (firmware/tests/remote_queue_test.cpp). An admin's dashboard sends
  touches with `room_tiles/remote_input` (`panel`: its device id,
  `events`: up to 64 `[ev, x, y]` in the panel's pixels) and lists the
  connected panels with `room_tiles/remote_panels`.
  The screen goes the other way while a dashboard watches
  (`room_tiles/remote_watch`): the stream says `s` (send the screen; `x`
  stop - also when the link ends, or when a frame's answer says nobody
  watches). The panel (remote_screen.cpp) copies each part LVGL flushes
  into a copy of the screen in PSRAM and marks its 32 x 32 blocks changed;
  at most every 200 ms it POSTs the changed rows of blocks as strips to
  `/api/room_tiles/panel/frame` (signed like any POST: "RTF2", width,
  height, count, then each strip's x, y, w, h, kind, length and bytes); one
  that doesn't get through sends the whole screen next time. On the P4
  panels each strip of 4 KB or more goes as a JPEG from the chip's own
  encoder (YUV422, quality 70) - once, at the first frame, a red and blue
  test picture must come back right through the photo decoder (plain,
  else with pixel_reverse; neither: uncompressed); the round panel (S3,
  no encoder) and small strips go as RGB565 rows. Room Tiles pastes the
  strips into each panel's whole picture (Pillow), makes a JPEG of it in the executor and
  sends it to the watching dashboards (base64, with the bytes the panel
  sent for it); a dashboard that starts watching gets the last one at
  once. The dashboard: ESP32 Panels > a panel's remote button (a developer
  build, admins) - the picture at its own shape, one pointer as a finger
  (moves at most every 50 ms, a held press said again every 3 s), the
  frames a second and KB/s, "Not connected" when the panel's link is gone.
  Measured (uncompressed): a whole 1024 x 600 screen uploads in ~1.7-2.5 s
  (~520-750 KB/s); small changes in well under 0.1 s. As JPEG a whole
  screen is ~60-90 KB.
- **When idle** (every panel; idle_clock.cpp): after the sleep time
  untouched (a new or reset panel: 1 minute - the round one 30 s - then the
  digital clock at 40 %; one set up keeps its own), the screen goes dark, stays up dimmed as it is (Tiles:
  the board, the map, a photo or the vacuum's screen - left up on purpose,
  never closed for it; on until the room's lights go off, below) or a clock comes up (digital - the time,
  the weekday and date in the panel's language, 12-hour with AM / PM in
  English - or analog: a dial drawn in the theme's colours - or the theme's
  own face: Theme clock, the analog one in a theme without a clock; the
  setting stays as chosen whatever the theme). A second hand (on by default; switched off
  in the list; analog / theme); the analog and theme faces show a short date ("Sat 14"). With "Running
  appliances keep the tiles up" (off by default) a tile in view that animates keeps the
  clock away: the round panel's centered tile or both halves of a split, a
  panel's whole board (not while the map or a photo covers it) - the board
  stays up dimmed instead (with Screen off too: the screen stays on while
  it animates). Idle has its own
  brightness (in the list, under the switches; 10 % up to the screen's
  brightness - at it, it follows it; shown live while the slider moves): a
  dim clock at night. **Screen off while the room's lights are off** (off by
  default; under the brightness): the lights of the room the panel is IN -
  its HA device's area, NOT the area it shows (people switch that) - by
  that room's area lights entity, the one its lights button uses (the
  override, else Room Tiles' "<Area> Area Lights"; a hidden area has none
  made: its lights; the payload's `panel.room_lights`, `panel.room`). Idle while they're all off (none on, one at least
  reported off), the screen goes off instead of the clock or a board an
  animation keeps; they come on while it's dark - whatever made it dark (an
  update made while dark, HA's absence, the backlight switched off): the
  clock (or the kept board) again. Under its word, the room it follows
  ("Office (Home Assistant area)"), or what's missing (no area in HA; an
  area without lights): then as usual. Its own record ("RTIL": the idle
  record keeps its size). A
  touch on the clock brings the board back, at full brightness, on its
  release. Kept on the panel (its own record); a round panel starts on
  the digital clock after 30 s.
  **The When idle page** (board_edit.cpp open_idle_page_, the dashboard's
  _renderIdle - MIRRORED; the same groups, words and rules): the settings
  menu's When idle row says what it does ("Clock after 60 s"; Never) and
  opens it, full screen, two columns - left **When** (Go idle after - it
  moved here from the menu - and **Show now**), **Show** (Screen off /
  Tiles, dimmed / Clock: the stored mode numbers, Clock = the face
  picked), **Screen** (Brightness when idle, Running appliances keep the
  tiles up, Screen off while the room's lights are off + its room); right
  **Clock** (Face, Second hand, Clock size, Weather, Calendar) and the
  whole home's choices, read only ("Home weather: Forecast Home",
  "Home calendars: ...", "Change these in Weather and calendars on the
  dashboard"). Every row always there; one that
  doesn't apply is dimmed and takes no taps: Never - all but Go idle after
  and Show now; the Clock group unless Show is Clock; Second hand for a
  digital clock; Clock size until something is beside the clock; Face
  while Small (it shows Digital; the face picked is kept for Big);
  Weather in a home without weather. A choice draws the page again. The
  face, Clock size, Weather (0 off, 1 on the clock, 2 beside) and Calendar
  (the second of them going beside also picks Small - besideChange /
  board_edit.cpp, MIRRORED; Big can be picked again) are their own record ("RTIP"; none yet: the face the clock had). The
  round panel's list keeps its five choices with the same words for what
  it has - no weather or calendar beside its clock.
  **Show now**: idle at once (the screen policy's preview: whatever the
  sleep time, Never too, and what's chosen even while the room's lights
  are off or a tile animates), over the open settings, until the next
  touch - which finds the settings again.
  While the When idle settings are open (the round panel: its Settings
  page) the screen never goes idle under them by itself - the policy's
  `held` fact (board.h holds_idle; idle.ts hold - MIRRORED); only Show now
  shows it. The idle time stays real, so the touch that ends Show now is
  seen even then.
- **The idle page** (idle_clock.cpp + board_weather.cpp build_idle_weather
  + board_calendar.cpp build_idle_agenda; idle-page.ts - MIRRORED): the
  clock with the weather and calendar beside it. Layouts: nothing beside -
  the clock alone; Big with one part - halves (the clock left); Big with
  both - the clock left, the weather (2/5) over the calendar right; Small -
  the time and the long date on one line on top (68 px; always digital,
  no weather on it), the parts under it side by side or one at full
  width. Parts are tiles (the tile colors, 16 px apart). **The weather
  part**: the weather now (picture, temperature, word, high / low), the
  next 6 hours and, where there's room (not over the calendar), the next 5
  days - from Room Tiles' forecast sensor for that weather, in the middle
  of its part. **The calendar part**: an agenda - "TODAY", the rest of
  today (an event going on: Now; none left: "Nothing more today"), then
  "TOMORROW" and its events (none: no heading); each row 40 px: the
  calendar's dot, its time (All day), its name (**Times only**: "Busy");
  as many rows as fit, a heading never last; no calendars picked: "Choose
  calendars on the dashboard". Drawn again when what they show changes
  (looked at every 2 s; the minute too). **Weather On the clock**: the
  weather's icon (the theme's weather picture) and the temperature on the
  clock - under the date (digital), above the middle with the icon left of
  it and the temperature right of it (analog), where the theme's
  clock.json says (theme; none said: centered, 70 above the middle) - read
  straight from HA's weather entity (its condition and `temperature`,
  rounded as weather.py does, night icons while sun.sun is below the
  horizon) - Home weather on the clock: its own `now` text instead (the
  sensor outside's temperature; weather.ts clockWeather, MIRRORED with
  idle_clock.cpp). **The whole home's choices** (the dashboard menu's
  **Weather and calendars**, in the Room Tiles group; Room Tiles settings
  via set_settings: `idle_weather`, `home_temperature`, `idle_calendars`,
  `idle_times_only`): the idle page's weather is **Home weather** (see the
  Weather tile) whenever the home has a forecast or a sensor outside
  picked that's there (panels.py idle_page, idle-page.ts homeWeather), the
  calendars (their dots in the order picked), Times only. The integration
  keeps the events sensors for those calendars, tile or not (the days
  sensor stays the calendar tile's). The panel payload's `idle` ({weather:
  [sensor.room_tiles_home_weather, its forecast's name - else its sensor's]
  or [], calendars: [[entity, name]], times_only}; empty for the round
  panel). The dialog: Home weather (Forecast from - dimmed without weather;
  Temperature from - The forecast or a temperature sensor, ones named like
  outside first; a line on what it's for - without weather, why to add it
  and, for an admin, Add weather: HA's own page for Met.no), then When idle
  (Calendars, Times only); the menu row has a dot while HA has no weather.
  Google homes: no weather; calendars as on their calendar tiles.
- **Screen states** (screen_policy.cpp - plain C++, its rules tested on a
  PC: firmware/tests/screen_policy_test.cpp, GitHub's "Firmware tests"):
  one place decides what the screen shows - **lit**, **dimmed** (a board
  an animation keeps, or "Connecting…" while HA is gone), **the idle
  clock** or **dark** - from the facts each loop (time since the last use,
  the sleep time, the board up or the boot screen, HA gone and for how
  long, the room's lights, the idle setting, an animation in view) and a
  few events (a touch or the knob, the backlight switched in HA, an update).
  Where it would be, by the facts alone:

  | Facts | Screen |
  |---|---|
  | used within the sleep time (or sleep never) | lit |
  | the board, the room's lights off | dark (room) |
  | the board, a tile animating | dimmed |
  | the board (or the map, a photo over it), When idle: Tiles | dimmed |
  | the board, a clock set | the clock |
  | the board, screen off set | dark (idle) |
  | HA gone, a clock set, under 10 min | dimmed ("Connecting…") |
  | HA gone otherwise | dark (away) |
  | the boot screen otherwise (setting up, downloading) | lit |

  Dark is sticky - it always has its reason, and leaves only for: a touch
  or the knob (which only wakes: it never reaches a tile); the backlight
  switched on in HA (counts as use); an update that shows its progress;
  **the room's lights going from off to on, whatever made it dark**; the
  board's return within 15 s after HA's absence darkened it, when there's
  something to show. An animation starting never wakes a dark screen. The
  board's first appearance after a start counts as use; its return after
  HA's absence doesn't (idle as before it). An automatic update made while
  dark stays dark and stores its reason ("RTQB"): the next start is dark
  for the same reason and idle until used - its room's lights coming on
  bring the clock. **Show now** (When idle): idle at once, whatever the
  sleep time (Never too) - the idle screen chosen, never dark for the
  room's lights nor the tiles for an animation - until the next use.
- **When idle on the dashboard** (idle.ts, idle-page.ts, idle-clock.ts,
  idle-settings.ts; core/screen-policy.ts is screen_policy.cpp's MIRRORED
  twin, with the same scenarios as tests): the panel's When idle page as a
  dialog (the same groups; Show now - beside Done, always in view - calls
  the idle element's showNow),
  each browser's own (localStorage); Home weather, Home calendars (the idle
  page's; new Calendar tiles start with them) and Times only (shared, in HA) are in the menu's **Weather and calendars**, with
  the home's other settings. Both dialogs have an X and Done (both just
  close: every choice is saved as it's made) and scroll in a short window
  (the calendar list scrolls by itself too). A new browser: Go idle after **Never** - the
  settings are for tablets kept on as a dashboard. Every row stays in view;
  while Never the rest are dimmed and can't be changed. A browser can't set
  the screen's brightness: dimmed is a dark layer as dark as the idle
  brightness asks, dark is black. The app sets the real brightness (and
  has Screen brightness); its idle settings work only while Keep the screen
  on is on (its menu row dimmed until then). Screen off when the following
  room lights are off follows the room picked under it (or the room shown).
  HA gone: the connection's disconnected / ready events. A touch on the
  clock or the dark screen never reaches what's under it and brings the
  page back on its release. The theme's clock: the web build writes the
  theme's clock.json (colors resolved) beside its clock pictures.
- **The Wi-Fi chip** (an ESP32-C6 with Espressif's ESP-Hosted
  `network_adapter`; firmware/wifi_chip/): its firmware must match the
  ESP-Hosted library in the panel firmware, and boards ship with older
  ones (2.3.0, 2.12.3 seen). Every image carries the matching one (1.2 MB;
  ESPHome's `esp32_hosted` update, embedded) and, at startup - before
  Wi-Fi, so a board straight from the box gets there too - brings an
  **older** chip up to it **once per carried version** (RoomTiles::
  wifi_chip_update_available; the tried version kept in NVS "RTWC") - on a
  new panel **after its language is picked and before Wi-Fi is set up**
  (the message in its words; its hotspot only gone before anyone uses it),
  on one set up before at startup: "Updating the Wi-Fi chip…" on the boot
  screen, about a minute, then a restart. Never a newer chip (no downgrade), never a second try of the
  same image, never in a loop, and only when the carried image is exactly
  the ESP-Hosted library the firmware was built with (a panel someone builds
  by hand with another ESPHome: its chip left alone). Users never build:
  every image comes from our CI with one pinned ESPHome (`ESPHOME_VERSION`
  in firmware.yml), so the image and the library always ship together - the
  user's own ESPHome (or none) doesn't matter. A chip below 2.6 can't "activate" (ESPHome
  reports it as a failure): it switches over by itself ~20 s later, and
  the panel restarts after 25 s (Espressif's example for old chips does the
  same; seen on a V1.0 with 2.3.0, 2026-10-12). V1.0 boards need the 1-bit
  SDIO bus for the stock firmware (the board file does it). Risk accepted:
  a chip that won't boot can't be fixed over USB (its own pads only). The
  chip's version shows on the panel's HA device (Wi-Fi Chip Firmware). When
  ESPHome moves ESP-Hosted, the image moves with it (firmware/wifi_chip/
  README.md).
- **Firmware updates through Room Tiles** (firmware.py, update.py; the
  panel's room_tiles.cpp JOB_FIRMWARE): each build names its board
  (`elecrow-p4-<size>-v<PCB>[-es]`, from the board file), whether it's
  generic (`identity/generic.yaml`) and the panel format it speaks
  (`PANEL_SCHEMA`) in a tag Room Tiles reads from the image file
  (`RT-IMAGE:<board>:generic:<n>:<release>;` - <release> only in a
  release's builds: release.yml's firmware builds set ROOM_TILES_RELEASE to
  the tag), with ESPHome's build time and the ELF SHA-256 (its first 8 bytes
  = the build's id). Each payload request reports the panel's board, build,
  kind, build time and release. HA shows a release's build by its version
  ("0.1.0"), any other build by its build time and id
  ("2026-11-18 09:54 (88d578)"); an update is there when the builds differ. Images:
  `firmware_images/` (a release's) and `<config>/room_tiles_firmware/`
  (uploads from the dashboard's ESP32 Panels page; in a developer build also
  ESPHome "OTA format" files dropped in). The folder keeps one image per
  board, named for it (`room-tiles-<board>.ota.bin`): a newer build
  replaces the older. An image for another panel format is never offered.
  One update entity per panel, on its own device: Install puts the build,
  size and SHA-256 in its payload; the panel downloads it (signed, only its
  own board's, only that build), checks size and checksum, writes its other
  slot sector by sector (progress on the boot screen) and restarts into
  it; the bootloader returns to the old one if it doesn't start. Only
  generic panels: a hand-built image holds its panel's name and key (those
  keep ESPHome's own updates).
- **Update panels automatically** (Room Tiles' setting, on by default; the
  ESP32 Panels page and `room_tiles.set_settings`): Room Tiles offers each panel
  a newer image for its board by itself, marked `"auto"`; the panel installs
  it once nobody's using it - by idle time only, whatever is on screen:
  idle (dark, the clock, or dimmed - also a board an animation keeps up),
  or 10 minutes untouched when it never goes idle; one that starts while the screen is
  dark (idle: the screen off; the room's lights off; the backlight switched
  off) stays dark (and the new firmware goes dark again as it starts, for the
  same reason - "Screen states") - dark only because
  HA was gone (restarting for this very update) doesn't count: the update
  shows its progress and the panel comes back lit.
  Never older: only an image built more
  than a minute after what the panel runs (a panel flashed by hand with a
  newer build is left alone; firmware that doesn't report its build time
  isn't updated by itself). A build that doesn't take (the download fails,
  or the panel comes back on its old build) is offered by itself twice, then
  left for Install. The update entities say whether it's on (HA's "auto
  update").
- **A panel too old for this Room Tiles updates right away:** its 426
  answer carries its board's image (whatever the setting says); its
  firmware download stays open to it, so it gets out of the mismatch on its
  own.
- **ESP32 Panels page** (dashboard settings menu, shown once there's a panel):
  each panel's name, area, board and firmware state (up to date, an update
  with Install, updating, built by hand, not connected), the auto-update
  switch, and - behind "More" (few need it) - Upload firmware (admins; a
  file for one panel, another format or something else is refused with a
  reason). No list of the images Room Tiles has (it read like an update
  waiting); each panel's row says up to date or Install. Named "ESP32
  Panels": a tablet showing the dashboard is a panel too. Live from the
  feed's `panel_firmware`.
- **The apps and the integration:** an app brings its own dashboard
  code, so HA's Room Tiles may be older than it. The app names the oldest
  Room Tiles it works with (app.ts `NEEDS_ROOM_TILES`, raised whenever the
  app starts asking HA for something new); the feed's `version` older
  than that shows "Update Room Tiles in Home Assistant" instead of the
  dashboard, until a new feed says otherwise (HA updated and restarted). A
  source checkout (`dev_build`) always passes. Inside HA there's no such
  check: the integration serves its own code.
- **Firmware and integration must match:** one format number
  (`PANEL_SCHEMA`, panels.py and the firmware's signing.h) covers
  everything between them - payload, packs, taps, screenshots - and is
  bumped on both sides with any change the other side can't read. An
  additive change needs no bump: a new field the old side never sends gets
  a default on the reading side that means the old behavior (e.g. the
  payload's `area_set` - missing: "has an area", no picker), and either
  side ignores fields it doesn't know - so firmware and HA can update in
  either order. Every
  panel request carries it; HA answers another number with 426 (JSON: its
  own number, and for an older panel its board's image) and lists the
  panel in Repairs, saying which side needs the update. The panel stays on its boot screen saying the same
  ("Update this panel's firmware – Room Tiles in Home Assistant is newer" /
  "Update Room Tiles in Home Assistant – this panel's firmware is newer") and tries again every 30 s. No compatibility with
  other numbers - but **an older panel always has its way out**: whatever
  it signed with then (before format 4: only its name, time and body), HA
  takes it for the 426 answer and its image's download - nothing else
  (no taps, settings, screenshots, data). A rule for good, not a shim.
  Before format 4 a panel checks none of HA's answers: it's taken by its
  name alone for that way out - the 426 and the image, unsigned (nothing
  private: the images are public; the most anyone else could do is use up
  its tries for an hour). Format 4 (0.1.6) took only answers signed with
  its ESPHome API key - one Room Tiles never reads (integrations don't read
  each other's secrets): it can't be answered (403) and needs one USB
  reinstall. **Repairs for a panel too old** comes from its firmware's
  release in HA's device registry (`sw_version` - from the panel's
  encrypted ESPHome connection, so a request can't fake it): 0.1.6 "reinstall
  over USB", older "it updates itself" (repairs.async_report_panel_versions);
  a request nobody can check never makes a notice.
- **Each panel's own key** (format 5): Room Tiles makes it (32 random
  bytes), keeps it in its own storage (`.storage/room_tiles.panel_keys` -
  never in an export, the dashboard or a payload; a panel gone from HA:
  its key goes) and hands it over through the panel's ESPHome action
  `room_tiles_key` - over the panel's encrypted ESPHome connection, so only
  that panel can get it. The panel keeps it ("RTKY"; a factory reset
  forgets it). A panel without one (new, reset) asks with an unsigned
  `&hello=1` request: HA answers 401 (nothing in it) and sends the key; a
  panel signing with a key HA doesn't have (HA restored from an older
  backup) gets 403 and the key again - at most every 10 s each.
- **Panel requests are signed whole** (format 4): HMAC-SHA256 with the
  panel's own key (format 5; its ESPHome API key before) over "RT2", the method, the path, the query as
  sent (without its sig) and the body's SHA-256 (panels.py
  request_signature / signing.cpp sign_request) - no value, path or method
  of a caught request can be changed and sent again; HA's clock +- 5 min;
  a POST's signature counts once; a request with a key twice is refused.
  **HA's answers are signed too** (`X-RT-Sig`: HMAC with the same key over
  "RT2-ANSWER", the request's sig, the status and the body's SHA-256 -
  panels.py answer_signature / signing.cpp answer_ok): the panel takes no
  data, update offer (426), pack or firmware image that isn't - nothing on
  the network can pass itself off as HA. Packs are also checked entry by
  entry (every entry inside the pack, every picture as big as it says)
  before they're kept, and again when loaded. Plain HTTP stays: the
  payload can be read on the wire (it holds no secrets), never changed.
- **A tile waits for its data:** any tile (on the board or in a pop-up)
  shows its stopwatch until HA has answered for its state and every
  attribute its kind uses. HA answers subscriptions in the order asked and
  skips attributes an entity doesn't have, so each batch is sent attributes
  first, main states last, and each kind's attribute list ends in one HA
  always sets: its last answer means the batch is done. A batch HA doesn't
  answer at all stops waiting after 3 s.
- **Editing on the panels = tile editing only** (assign, remove, reorder,
  layout, with the picker). Map, layer and board editors, settings dialogs,
  device setup and short names are dashboard-only; the panel says when there
  is something to set up there.
- **Wi-Fi set up on the panel** (firmware wifi_setup.cpp; the 7" / 10.1" -
  the round panel: the phone way only): a panel with NO network saved shows
  the networks nearby by itself once its language is picked (strongest
  first, a lock on secured ones, "Other network..." to type one in), the
  phone way on the same screen (its hotspot stays up). A panel that has a
  network saved but isn't on it yet (restarting, an update, its network
  gone) never gets it by itself - it reconnects in the background. Change
  Wi-Fi (settings, and the boot screen's button) opens it too: the network
  it's on is first with a check mark, and **it stays until the new one
  works** - tried the way ESPHome's Improv does (set, not saved; saved only
  once the panel is on THAT network; 45 s for a new panel, 90 s when leaving
  one - a mesh router's first refusal is retried meanwhile; the router
  turning the password away twice ends it at once), else the old network
  again ("still on ...") and the password field empty (typed again: hidden,
  it can't be fixed in place). The screen is never closed from outside
  while it tries. Scans: when it opens and on "Look again" (by itself only
  while nothing is found, 3 times - each scan takes the radio off its
  channel); a scan that changes the rows redraws the list, never under a
  finger or mid-scroll. On a network, the panel's own (ESP-IDF, every
  channel, staying connected - ESPHome's roaming check skips the scan on a
  good signal); without one, ESPHome's; never while ESPHome is connecting
  (it would interrupt it). The keyboard is LVGL's button grid with our
  layers (letters, numbers, symbols; backspace / shift from MDI in
  rt_font_keys), keys ~93 x 83 px. Open, the panel never goes idle; Change
  Wi-Fi left untouched closes after 3 minutes. Its words are built into the
  firmware (boot_words.h): a new panel has no pack yet.
  **The open hotspot only while no network is saved:** a set-up panel never
  opens its fallback hotspot (identity/generic.yaml ap_timeout 0 - safe mode
  too) - a router restarting
  would otherwise let anyone near give it their own network. A panel whose
  saved network is gone shows Change Wi-Fi on its boot screen after 90 s off
  Wi-Fi (the 7" / 10.1": the list; the round panel: its phone way, which
  forgets the network - the hotspot then comes back). The hotspot's setup page
  never takes firmware: ESPHome's captive portal brings an open upload
  (ota.web_server) along with it, switched off by room_tiles' code
  generation (mark_failed before setup).
- **Boot screen:** the Room Tiles icon on black (built into the firmware,
  so it shows before any download), the name, and - small and dim at the
  name's bottom right - the firmware's release ("v0.1.4"; none on a build
  that isn't a release, nor on the round panel).
  - **Factory reset** (the panel's HA button "Factory Reset", disabled by
    default - never pressed or voice-exposed by accident): Room Tiles is told
    to forget the panel's settings (area, layout, theme, language), the
    board comes down ("Resetting to new…"), the theme and wording packs and
    all of NVS (Wi-Fi, the API key HA set, every panel setting) are erased,
    and it restarts as a new panel - the hotspot, the language, "Add this
    panel", the downloads, the area. HA's old device entry is removed by
    hand before adding it again.
  - **A new panel** (no wording stored, none picked) asks for its language
    first, each language in its own name, before anything else shows: under
    the logo and name on the 1024x600 panels, the languages alone on the round
    one. Its
    boot lines are built into the firmware in every language
    (`boot_words.h`, made by `tools/make_boot_words.py` from the dashboard's
    wording; a test keeps it current): the stored wording first, then these
    in HA's language for the panel (once a payload came), else the picked
    one. Once HA has added the panel, the pick becomes the panel's own
    language there - unless it's HA's language already ("Same as Home
    Assistant" stays).
  - **No API key yet** (HA hasn't added it): "Add this panel in Home
    Assistant", the panel's name as HA's Discovered list shows it (the
    friendly name with the chip's suffix) and where that is. Added, but no
    key from Room Tiles yet: "Waiting for Room Tiles to add this panel…"
    while it asks for it (a few seconds).
  - **No area:** none picked and its device has no shown area - the payload
    says so (`area_set: false`; the first area meanwhile) and the panel opens
    its area picker by itself, once a start.
  - **HA's area seeds the room once, at setup** (`adopt_ha_area`): a panel
    with no room of its own takes its HA device's area the first time Room
    Tiles serves it, and keeps it as its own. After that the room is the
    panel's - changing or clearing the device's area in HA does nothing to
    it; the panel's area picker changes it. A factory reset clears it, so
    setting up again takes HA's area again (HA restores a re-added device's
    old area and name - no picker then).
  - **A pick on the panel is kept until HA has it** (`picked_`): the area,
    layout, theme or language picked on the panel goes to Room Tiles; a
    send HA can't take (restarting, Wi-Fi) would be lost, so the panel keeps
    each pick, sends it again with every payload that doesn't have it yet
    and every 15 s, and shows the picked area and layout meanwhile - until
    a payload has it (or the area is gone). Not kept across the panel's
    own restart.
 Home Assistant gone for 10 s (a restart, the
  router, an outage - HA's own connection, not a log viewer) takes the
  board down to it: "Connecting to Home Assistant…" (old states shown as
  current would be worse); the board comes back once HA is. A panel idle
  when HA goes (its clock, or a board an animation keeps up - not one dark
  by choice) shows "Connecting…" at the idle brightness for 10 minutes
  (OFFLINE_DARK_MS: an HA restart passes lit), then goes dark - if HA stays
  away, say overnight, a dark screen keeps nobody awake. A touch then wakes
  it for the usual sleep time, not another 10 minutes. When that darkness was only
  HA's doing (the screen was up, dimmed or the clock before), the board's
  return wakes it into what the idle rules want then, as if untouched all
  along - an animation keeps it up dimmed, the clock comes back - never full
  brightness; nothing to show within 15 s: it stays dark. (A Wi-Fi roam is
  enough to drop HA for longer than 10 s.) A theme picked on the panel goes straight
  to it ("Requesting the theme…", then downloading and saving with the
  progress bar) - nothing may draw from the old pack while it's rewritten;
  if no download starts within 20 s, the board comes back.
- **The map** (map_view, map_draw, raster): drawn in 256 px tiles by the
  panel's own anti-aliased rasterizer on a background task, into a pool of
  tile buffers in PSRAM (least recently used go first); LVGL only shows
  finished tiles as images. Every item of a map is binned into a grid of
  cells once, so a tile only looks at what's near it. The map area is always
  covered by tiles (a plain background tile until one is drawn, plain tiles
  around a map smaller than the screen), so nothing under them is painted.
  Panning follows the finger on both axes; a tile is drawn once per map and
  zoom. A new zoom (or the map opening, or a vacuum's queue changing its
  look) shows nothing of its tiles until all of them on screen are drawn -
  the plain background (or the old look) and the busy stopwatch meanwhile,
  markers and names already in place - then all at once. Zoom: the zoom box (+, a roller of 0.5 steps up to the map's limit, -: every zoom is a new set of tiles, so fewer, bigger steps than the dashboard's 0.25); viewers - the panels and the dashboard's map, not its editors - zoom to 8x, more for a map whose layers start deeper or whose smallest room needs it (viewMaxZoom / view_max_zoom_: one rule), a
  tap on a room, the map's name (its room list); the same zoom numbers as
  the dashboard. Markers: the layers showing at the zoom, coloured while on
  (gray with detail when off - theme pack versions), a tap = the direct
  action, a long press = the pop-up row (the tile, its groups, the scenes
  that set it; Room Tiles works the lists out). A vacuum tile opens its room queue: its
  map with the rooms tinted, the queue's rooms coloured and numbered, a tap
  queues a room, a bar with Start / Pause / Skip / Stop / Clear.
- **Map drawing** (sprite.h): what a pan redraws every frame is kept
  cheap. Tiles are stored at 4 bits a pixel - each tile's 16 most used
  colours, the anti-aliased edges rounded to the nearest of them - which
  quarters what each frame reads from PSRAM (the slow part: the screen's
  map is re-read for every frame). Markers (face, icon, ring), their names,
  room names and, while panning, the zoom box are pre-rendered once by LVGL
  itself (so they look the same) into 4-bit pictures with alpha, kept in
  internal RAM while there's room, one for every combination met (on, off,
  ringed...) until the theme changes. Each map layer (tiles, markers, room
  names) draws all of its pictures in one go straight into LVGL's render
  buffer - no LVGL object per tile or picture (a marker keeps an invisible
  one: what a tap hits); the zoom box's picture goes through Room Tiles' own
  image decoder.
- **No taps right beside the zoom box**: a tap that starts within a
  marker's width of it does nothing (a marker, a room), so a near miss on
  the roller can't switch a light; a pan can still start there.
- **Display settings stay on the panel** (brightness, screen-off time - the
  next touch only wakes it); language and theme are the panel's settings in
  HA. The screen dims while a theme or the firmware is written.
- **Screenshots** (screenshot.h): the panel's settings (Screenshot - the
  menu closes first, then the panel says where it went) or its "Take
  Screenshot" button in HA (diagnostic, silent) redraw the screen once and copies each part as it goes to
  the display - exactly what's shown - then POSTs it (raw RGB565, signed
  like the panel's other requests) to the integration, which saves a PNG in
  HA's media folder (Media > My media > room_tiles), the last 20 per panel.
- **Frame statistics** (perf.h): the map logs one line per phase (open,
  zoom, pan, idle) - frames, fps, frame / flush time, how much of the screen
  each frame repaints - so a change's cost shows in the log.

## Dashboard layout

- **The panel formation is kept everywhere** (the area's 5x2 / 6x3 grid):
  a tile is in the same place on a panel, the phone and the computer.
- **Portrait:** the grid TURNED by default (per device: menu "Turn the tiles
  in portrait"): columns become rows (5x2 -> 2x5, 6x3 -> 3x6), all of them
  across the screen, scrolling down - the tiles keep their slots, only the
  drawing turns (slot at column c, row r drawn at column r, row c), so the
  panels and landscape are unaffected. Switched off: tiles at the "2 wide"
  size, the panel's formation kept, panning both ways with snap to whole
  tiles, the next column peeking in. Either way a small indicator shows
  which tiles are on screen (of the grid as drawn). Tile size in portrait:
  one size per screen for both layouts (switching 5x2 <-> 6x3 doesn't
  resize the tiles) - about 165 px (~1 in: CSS px are about 1/160 in on
  phones and tablets), wider while a whole 5x2 board still fits (an 11"
  tablet upright shows all ten at once), never wider than two across the
  screen (a small phone) or 260 px; 6x3 smaller only when three don't fit
  across. The board sits in the middle when it's narrower than the screen.
- **A narrow screen held upright** (under 560 px wide): the top bar in two
  rows - the room's name across the first (after the menu button), the
  buttons under it - a one-row bar left the name no room.
- **Landscape:** the whole grid fitted to the screen, but a tile never
  narrower than 128 px (~0.8 in) - on a phone held sideways a 6x3 board
  scrolls (with the indicator) instead of shrinking its tiles past use. On touch devices Room
  Tiles covers HA's sidebar and header (full screen; a button shows HA's menu
  again); per-device setting, default on for touch, off for mouse devices.
- Orientation comes from the window's shape, not HA's "narrow" flag.
- **Compact tiles:** a tile drawn small on this screen - by its real width,
  not 5x2 vs 6x3 (a phone's 6x3, a phone held sideways) - reads like the
  panels' small tiles: under 140 px its words a step larger for its size,
  the word beside the roller and the thermostat's band left out (the icon
  says what it is); under 100 px a step more. CSS container queries on
  the tile, nothing to set. The appliance tile is sized with the tile like
  the rest (MIRRORED with the panels' build_appliance_).
- **Tile layout (5x2 / 6x3) is per area and per device**, like the panels;
  the grid button next to the area name switches it (no settings-menu entry).
- Top bar: menu, area name (opens the area picker), area lights (Done while
  editing), Help, settings. The editors (Tile, Layer, Map), Areas,
  Appliances, Short names and the device options live in the settings menu.
- **Language**: the dashboard follows Home Assistant's (the user's profile);
  Settings › This device › Language overrides it on this device (stored in
  the browser). English is in the bundle; every other language is its own
  small file (its text + the status wording, ~20 KB gzip), loaded when a
  device shows it - a page downloads one language, not all of them (i18n.ts).
- **Download size:** every .js the dashboard loads has a .gz copy beside it
  (build.mjs) - HA sends that to any browser that takes gzip, about a
  quarter of the size (HA doesn't compress these files on its own); a page
  loads only its theme's pictures.
  Opening the settings menu loads the rest, so switching stays instant; a
  page's first language is waited for (never a flash of English), a later
  switch keeps the old one until the new one is in. The integration's own
  texts (status lines, notifications) stay in HA's language.
- **Scene and script tiles** (kinds `scene` / `script`): the middle is one
  big play button - scene teal, script orange; a tap turns the scene on /
  runs the script (one tap, no confirm, like a light). A scene has no state
  of its own, so its button lights ~1 s to say it went; a script's stays lit
  while it runs. A script that asks for inputs (a required field in HA's
  `services`) is left out of the pickers. Never placed by Auto configure
  (not in defaults.TILE_DOMAINS) - people add them by hand.
- **Weather tile** (kind `weather`, an HA `weather` entity): the weather now
  (its picture, temperature, word), today's high and the overnight low (the
  coldest from now until 7 AM, from the hourly forecast - every service the
  same way; their own "today's low" differs: until midnight, or the night
  after - weather.py _overnight_low); a tap opens the
  forecast - the next 12 hours (an hour whose picture shows rain or snow:
  its chance, where the weather entity gives one) and 7 days, and the
  provider's credit line.
  A weather entity belongs to the whole home: it joins the catalog whatever
  its area (defaults.HOME_KINDS, MIRRORED with house.ts) and is never placed
  by Auto configure. Its texts come from Room Tiles' own hidden sensor for
  it (weather.py, sensor.WeatherSensor: `now`, `hours`, `days`, `credit`
  attributes, unrecorded) - worked out once for the panels and the dashboard
  alike, since panels get no entity values in their payload. One sensor per
  weather entity on at least one tile (any area, any layout - all its tiles
  share it): made when the first is placed, removed with the last, so no
  forecast is asked for that nobody sees. The sensor asks
  HA's `weather.get_forecasts` at start, after a weather change (at most every
  10 minutes) and every 30 minutes, and moves the texts on every hour; night
  pictures where the sun is down. Nothing leaves the house: the weather comes
  from whatever weather integration HA has. 12 pictures (THEMES.md
  `weather_*`). Not in Google homes, and not a map marker.
- **Music tile** (kind `music`, any HA `media_player`): the title and artist
  (else the station, or a show's episode and series), play / pause - stop
  where the player can't pause - and skip; a tap elsewhere opens its dialog
  (`rt-music`): the whole title, previous / play / skip and the volume, in
  Home Assistant also a button for HA's own card. No cover art. What the
  buttons can do is read from `supported_features` each time (some players
  change it while they play); a button the player doesn't have is dimmed.
  Off or idle: "Nothing playing", whatever was on last.
  - **Lines that don't fit scroll** while it plays and animations are on:
    2 s still, then 40 px/s, the text coming round again after 48 px; both
    lines start together, the shorter waits. Else they end in "...". The
    dashboard moves them with transforms only, and starts over only for a new
    text or width, not on every state change (music.ts `scrollPlan`,
    `rt-now-playing`).
  - A home can have dozens of media players, one speaker several times:
    never placed by Auto configure nor added to the catalog by themselves;
    in the picker last, Music Assistant's first among them, each with where
    it comes from.
  - Not on the panels yet (they show the name, and their picker leaves media
    players out), not a map marker, not in Google homes.
  **Home weather** (the Home weather tile - its entity is Room Tiles' own
  `sensor.room_tiles_home_weather`, helper_entity of itself; the idle page;
  next, the thermostats' outdoor temperature): the home's forecast
  (`idle_weather`, else the home's first by name) with, when one is picked
  and reads, a temperature sensor outside's temperature (`home_temperature`,
  in the forecast's unit - else HA's) in place of the forecast's - so
  today's high / low and the overnight low count it too; no forecast: the
  sensor's temperature alone. Always there (sensor.HomeWeatherSensor -
  `repoint` follows the settings and weather entities coming and going); it
  joins the catalog once by itself, named in HA's language (if removed,
  it stays out), and the pickers list it first, named in the display's
  language. Each weather entity's own tile keeps that service's own
  temperature. On the dashboard, Home weather with nothing to show says
  Add weather (an admin's tap: Weather and calendars).
- **Calendar tile** (kind `calendar`, no entity; `calendars`: up to six HA
  `calendar` entities, the order = the dots' colors - a new one starts with
  the home's, Settings.idle_calendars, in the tile editors (editor.ts
  _choose, board_edit.cpp); `show_names`: off - "Busy" for each event): the date, the day's holidays, the moon, sunrise and
  sunset, the next event ("In 25 min", "Today 3:00 PM"...) and the rest of
  today's - one more takes the tide's row, two or more sunrise / sunset's
  too (calendar.ts tileEvents, MIRRORED with board_calendar.cpp); the next
  tide where the home has a tide sensor (NOAA Tides, WorldTides). A tap
  opens the week: today and the next 7 days. Read only.
  Its texts come from Room Tiles' own hidden sensors (calendar_tile.py,
  sensor.py): `sensor.room_tiles_calendar` (`days`, `tides` - one for the
  home, while a calendar tile is placed) and one per calendar on a tile
  (`events`: "start|end|name;..." from today through 7 days, the home's wall
  clock; asked with HA's `calendar.get_events` at start, when the calendar
  changes, every 15 minutes and after midnight, given up on after a minute).
  The integration makes sense of what calendars send (no end, mixed
  dated / timed, midnight to midnight = all day, the same event twice) so
  the panels and the dashboard read one clean shape. Holidays from Room
  Tiles' own rules (holidays.json: HA's country), the moon worked out here
  (Meeus) - nothing fetched. Google homes work the days out on the device
  (core/calendar-days.ts, checked against tests/vectors/calendar.json): the
  date, holidays (the tablet's country) and the moon; no events. Panels
  drop characters their font lacks from event names ("Event" when nothing
  is left).

## Editing

- On the **panels**: tile editing (assign, remove, reorder, layout),
  area picker, area lights, colour picker, settings. The panel's tile picker
  filters by type: All, lights, switches, fans, covers, locks, scenes,
  scripts, then **"..."** for what a home has only a few of - thermostats,
  appliances, pools, vacuums, the weather - and the Map and Calendar tiles (the dashboard's
  tile editor has Map, Calendar and Photo as buttons beside Empty). It offers the same entities as the
  dashboard's picker (defaults.picker_kind, MIRRORED with picker.ts
  canBeTile): the catalog, and entities not in it yet - from any room,
  rooms Room Tiles hides (`picker_areas` in the payload) and no room. One
  placed from a panel joins the catalog first.
- **Dashboard only** (rare / fiddly): the map editor (zones, walls, shapes,
  floors, links), map markers, area and catalog setup, short-name review,
  and **device setup** - appliances (and later pool / spa, vacuums): adding
  what was found, editing, combining / splitting, what empties a unit.
- The **panels only say** when something new was found ("New appliance
  found - set it up in Home Assistant: Room Tiles") and point to the
  dashboard; they never run device setup themselves.

### The map editor (plan-editor.ts)

- One **draft** per session over a copy of the map; Save changes writes it in
  one step (`room_tiles.set_map`), Cancel drops it. Undo / redo (100 steps)
  covers every change incl. the map settings dialog.
- Tools: Select, Wall, Window, Opening, Room, Shape, Link, Picture. Drag draws
  (end to end, or a rectangle); taps draw corner by corner. A window /
  opening drawn along a wall **replaces that piece of the wall**.
- **Snapping** (on by default): existing corners, walls, 0/45/90 degree
  directions, lining up with corners. **Joined corners move together**
  (dragged or nudged): within the house drawing (walls, windows, openings,
  rooms, shapes), and within one vacuum's areas - a vacuum area snaps to the
  house but is never welded to it, nor to another vacuum's. The toolbar's
  "Shared corners move together" (on by default) off: a corner moves only
  for its own item.
- An edited map stops being `generated`: new HA areas no longer get a square
  on it - you draw their room and pick the HA area.
- Bounds are fitted on Save - the Map Editor's and the Layer Editor's - to everything drawn plus the map's markers: they grow when a marker goes outside and shrink again when it comes back. Markers may sit anywhere; the bounds only frame the whole-map view (panning is free). Saving only the bounds and the layers' starts (the Layer Editor) keeps a starter map `generated`.
- **Shapes are drawn by type**, bottom to top: grass, paving, deck, water,
  floor - never by the order they were added (plan-draw.ts SHAPE_ORDER; the
  panels must match). A tap still picks the smallest shape.
- A room's name can read **vertically** (bottom to top) for narrow rooms
  (`label_vertical`); the panels' map must draw it the same way.
- **Moving a room's name:** drag the bar under it (room selected); with
  Snapping on it lines up with other rooms' names (same height / same
  left-right) or its room's center, a dashed guide showing what it lined up
  with. A tap on the bar picks the name, as a tap picks a corner: Nudge (and
  the arrow keys) then move the name alone, and **Center** puts it back in
  the middle of the room (`label` null).
- The **vacuum view** button is always on the toolbar (as Help and the tips
  describe it) - off when no vacuum cleans by room.
- Markers are NOT shown in the map editor (clutter, no use there) - they're
  placed with the marker editor (pencil).
- The editor's top row names its map dialogs in words (a bare gear doesn't
  read as "edit"): **Map settings** (pencil) and **New map**.
- Maps are added (New map) / ordered / deleted (Map settings) (add_map,
  order_maps, remove_map act at once, outside the draft; deleting needs a
  second tap). Removing a layer moves its markers to the first layer.
- **Map backups** (Map settings > Backups; map_backups.py): "Back up this
  map" saves the drawing, layers and markers as they are (unsaved changes
  saved first); each backup's Restore asks in a dialog, then puts them
  back. The dialog's "Back up the map as it is now first" (on) keeps the
  map as it is then ("Before restoring", unsaved changes saved first), so a
  restore is undone the same way; off throws the changes away. The switch
  only shows when there is something to lose (unsaved changes, or a map
  none of its backups holds - map_backups' `backed_up`), and HA never makes
  a copy that's the same as one of the map's backups (restore_map_backup
  `backup_first`, on by default). Name and HA floor stay (settings, not
  the drawing); links to maps gone since are left out. 10 per map, the
  oldest going; a deleted map's go with it. Their own file
  (.storage/room_tiles.map_backups): in HA's backups, never in exports or
  payloads. Services backup_map, map_backups, restore_map_backup,
  delete_map_backup.
- **Make new starter maps** (`room_tiles.regenerate_maps`, admins only, no
  button anywhere): each map with an HA floor, and the starter Home / Other
  maps, gets the drawing a new install gets, in place - a square per area,
  walls, doorways, a lights marker per room, and a Rooms layer (from 2x)
  with each room's 5x2 board tiles in a ring, `generated` again. Each is
  backed up first (an automatic backup, "Before new starter maps"; the ids
  returned), so Backups > Restore undoes it - in place, never removed and
  re-added, so a map keeps its backups and the links to it. Name and HA
  floor stay; vacuum areas drawn on the map go with the drawing (the backup
  keeps them; a vacuum's segment-to-area mapping isn't on the map). An HA
  floor with areas but no map gets a new one; maps without a floor stay.
  `maps`: only these (then no new maps).
- **Trace picture**: a floor-plan image under the drawing - usually a phone
  photo of a paper plan, so never straight or to scale: move, resize
  (corners), stretch one way (side dots), fine turn (a knob above it, 0.1
  degree steps, tap = level), turn 90 (button), fade, hide. Stored in the browser only (IndexedDB per map) - a
  drawing aid, never sent to HA; Cancel doesn't touch it.
- Full SVG import is not planned for now: tracing over a picture covers it.

### Vacuums on the maps (no second set of maps)

- `vacuum.clean_area` takes **HA area ids**; HA maps each vacuum segment (a
  room in the vacuum's app) to an HA area ("Map vacuum segments to areas").
  So every piece a vacuum cleans on its own needs an HA area - also pieces
  that aren't real rooms (e.g. `bar_area`, only for the vacuum).
- Room Tiles **reads that mapping** (entity registry options
  `vacuum.area_mapping`; vacuums.py, live feed section `vacuums`) - never
  entered twice. A map room whose area is mapped = cleanable by that vacuum.
- **Vacuum areas** (vacuum zones in the code: `Zone.vacuum` = the vacuum entity, storage 1.6; "Vacuum area" in the UI) add the
  pieces people split their floor into for vacuuming: drawn on the same map,
  linked to the segment's HA area, shown only in that vacuum's view, may
  overlap rooms (the smaller zone wins a tap, drawn on top).
- The map editor's vacuum view (robot button): cleanable rooms highlighted,
  others greyed, vacuum zones on top, "not on a map yet" list of mapped
  areas; the Room tool adds vacuum zones there.
- Several vacuums each get their own zones; floors work as for everything
  else (a vacuum's view of each map).
- The vacuum tile / queue map (Matic add-on) will use this view: tap a room
  or zone = queue its area.
- **The room queue's UI** (decided 2026-11-11, building in step 2):
  - The queue is ONE list of HA areas (`clean_area` takes areas) - not tied
    to a map. An area with rooms on several maps / several rooms: any of
    them queues the same area once; every one of its rooms shows it queued
    (its position number).
  - **The vacuum tile shows a map** (as the panels' Matic tile does): the
    map holding the area being cleaned (else the first queued area's; else
    the vacuum's first map with a cleanable room), drawn small - colours
    only, no numbers (too small to read).
  - **Colours = the panels' key** (vacqueue.ts ROOM_STATES, theme `vac*`):
    queued blue; the room being cleaned green, amber paused, orange needs
    you, red error, pale green starting (sent, not cleaning yet). Rooms,
    room buttons, queue chips and the status line use them; the queue map
    shows the key.
  - **Adding / removing rooms is the map** in queue mode (the vacuum view):
    cleanable rooms lit, the rest grey; tap a room / vacuum zone = add or
    remove its area; queued ones show their number. It opens showing the
    whole map (every room in reach, no scrolling). A quick toggle switches
    between the maps that have rooms the vacuum cleans (only those).
  - **Start queue automatically** (per device): adding a room starts an
    idle queue - no Start press (never resumes a paused vacuum).
  - Queue controls (order, remove, Start / Pause / Stop / Clear) next to it.
  - Behaviour from the YAML Matic queue: the next room starts only after the
    last finished cleanly; an error pauses on that room; adding rooms never
    resumes a paused vacuum; a long error (12 h) cancels and clears.
  - **Taken over = let go:** while a room of the queue is in progress,
    something else controlling the vacuum (its own app, HA's vacuum card, a
    voice assistant, another automation) stops and clears the queue - its
    command stands, nothing more is sent. The status line says "Queue
    cleared - used elsewhere" (tile and queue bar) until the vacuum docks or
    the queue is used again. Seen as: a vacuum command through HA that isn't
    Room Tiles' own (its commands carry their own HA context) - any vacuum;
    and, for makers tested to work this way (robot.py IDLE_IS_A_STOP: Matic),
    the vacuum turning idle when Room Tiles didn't ask (a stop or a "go
    home" from its app goes idle first; a finished room goes straight from
    cleaning to returning). Pause never counts (the queue waits). Other
    makers: idle still counts as a finished room until someone checks theirs.
    The queue only moves on from a room of its own: a job something else
    started never starts or advances it.
- **No vacuum is assumed**: no vacuum, any brand, any number. Vacuums come
  only from HA (those with a segment-to-area mapping, plus any that already
  have vacuum zones); no vacuum = no vacuum button, nothing vacuum-related
  shown. Brand-specific things (Matic's queue add-on, its icon) are keyed on
  the device's manufacturer, never on an entity id.
- **A thermostat's time left** (thermostat_time.py; Home Assistant homes):
  each thermostat on a tile, a map or a photo has Room Tiles' own hidden
  sensor (sensor.ThermostatTimeSensor, `sensor.room_tiles_thermostat_<name>`,
  removed with its last placement): its state = when the set temperature
  should be reached, `until` = the same in unix seconds. The tiles count down
  to it by themselves, to the nearest 5 minutes (rules.ts thermostatStatus,
  MIRRORED board_kinds.cpp). A run = heating or cooling without a break
  toward one set temperature; only runs that start 2 °F / 1 °C or more away
  are learned from or shown (a one-degree run's pace says little about a
  bigger one). The pace is the median minutes per degree of the last 10 runs
  alike: the same action, about the same temperature outside (Home weather),
  a small or a large gap - a heat pump's auxiliary heat falls into its own
  group that way. Fewer than three alike: the outside temperature, then the
  gap, are left out; fewer than three at all: no time. The run's own pace
  joins in after a degree and is used alone from two. Runs are kept with the
  sensor (`runs`, restored after a restart); a new sensor first reads the ones
  in HA's history (in the recorder's executor). Google Home doesn't report
  whether a thermostat is running: none there.
- **The queue's time estimates** (robot.py RoomTimes, MIRRORED core/robot.ts):
  most vacuums (the Matic among them) don't say which room they're in or how
  long is left, so the queue times each room it sends, per clean mode - from
  the room going out to it finishing cleanly, pauses left out; a run with an
  alert, a skip, a stop or a takeover (or, in a Google home, one that ended
  while no device watched) isn't kept. The last 5 per room + mode; the
  estimate is their median (kept in the robot sensor's `room_times` - not
  recorded - or the house data's queue). Published as the room in progress's
  finish time (`until`, unix seconds: every display counts down by itself)
  and each waiting room's minutes (`queue_minutes`; two passes: a room not
  vacuumed yet adds its mop pass), also as the tile text's 5th and 6th
  fields for the panels. Shown: the tile and the queue's status ("Cleaning
  Kitchen ~12m"), each queued room's chip, "All done in ~25m" (only when
  every room has a time). A panel's queue has no room chips: the whole
  queue's time is the status's second line.
- **The room queue is a generic VACUUM queue**, not tied to a brand. Rooms go out with HA's own
  `vacuum.clean_area` (HA 2026.3+: Matter, Ecovacs, Roborock so far), one area
  at a time. Requirement = the vacuum supports `clean_area` + has a segment
  mapping, never a brand. **Matter vacuums are supported** (the current
  Matic queue is the reference: room done = returning, or docked, with no
  error - idle too for makers not known to turn idle when stopped); Matter-only extras (the RVC operational state / error sensors for
  "interrupted vs finished", "needs you") are used when present, else plain
  vacuum states. Other integrations (e.g. iRobot / Roomba without
  `clean_area`): unknown - check what they offer when we get there. Cleaning
  a room is a vacuum-profile action: `clean_area` is the first (and Matter's)
  implementation; a brand without it can be added later by a profile with
  its own way (its own service), queue unchanged. Until then such a vacuum
  gets the vacuum tile but no queue.
  **Roomba:** HA's iRobot integration gives a normal
  vacuum entity (tile fine) but no `clean_area` / segments yet. Room
  cleaning today is only `vacuum.send_command` `start` with `pmap_id` +
  `regions` ids the user digs out of debug logs (fragile, model-dependent),
  or custom integrations (roomba_rest980, Roomba+ - has a clean_area
  feature request). No send_command workaround: Roomba
  gets everything it supports, the rest is disabled.
  **Setup says what's unavailable:** a vacuum without `clean_area` (checked by
  the feature flag, not the brand) is set up with a plain note, e.g. "This
  Roomba doesn't support cleaning chosen rooms yet - room cleaning is off for
  it." Its tile works; queue / tap-a-room-to-clean are hidden for it (no
  dead buttons). If its integration adds `clean_area` later, the feature
  turns on by itself (re-checked on integration reload).
- Icons: `icon_matic` for Matic robots (device manufacturer "Matic..."),
  `icon_robot_vacuum` (generic round robot, assets/tools/
  make_robot_vacuum_icon.py) for every other brand - tiles and map markers.
  The panel firmware port needs the same rule.
  A vacuum tile on a SENSOR (e.g. a queue status sensor) names its vacuum
  in a `vacuum` attribute; the icon follows that vacuum's device.
- **NFC tags are an HA blueprint, not Room Tiles code** (decided
  2026-11-24 after a security review of a Room Tiles webhook / tag feature:
  HA already runs any action from a tag). `blueprints/automation/room_tiles/`:
  `vacuum_tag` (HA's tag trigger) calls `room_tiles.vacuum_queue` with the
  vacuum entity (the action takes it instead of the robot id). Published on
  the landing page with each release only (site.yml: a run by hand
  publishes the latest release's), the URL HA keeps for "Re-import". The
  dashboard (a vacuum's settings, vacuum-links.ts) opens HA's own import
  (`/config/blueprint/dashboard/import`), or - once `blueprint/list` has
  the file (admins) - HA's blueprint list ("Add a tag"): HA has no link
  that opens a new automation from a blueprint (its editor takes the
  blueprint from in-memory state), and a second import only asks to
  overwrite. Nothing that unlocks or opens an
  entry cover is offered. tests/test_blueprints.py runs it in a test HA.
  Shortcut links (HA's webhook trigger): see TODO.md.

### Vacuums in Google homes (the app)

- **The same interface as Home Assistant's:** google-vacuum.ts gives the
  dashboard the same robot data (the robot sensor's attributes) and the same
  queue actions as the integration's `vacuum_queue` service. core/robot.ts is
  robot.py's twin (MIRRORED; shared cases in tests/vectors/robot.json).
- **The vacuum's areas** are the rooms Google reports for the robot (Matter
  Service Area). Each one is mapped in the vacuum's settings (Settings ›
  Appliances › the vacuum) to **None**, a Room Tiles room, or a **vacuum
  area** drawn on a map. By default an area whose name matches a room's
  (ignoring case, apostrophes and punctuation) goes to that room; the rest
  start at None.
- **Vacuum areas in Google homes** are shared by every vacuum
  (`Zone.vacuum` = `vacuum.*`, area `vacuum.*#<id>`): any name, no Room
  (the Room select shows None, disabled), shown only in the vacuum view. A
  tap in one queues the areas of that vacuum mapped to it (the queue is per
  vacuum). The map editor warns on one no vacuum maps to, with the path to
  the setting.
- **The Appliances dot** shows while a vacuum's area has no choice yet, or
  is mapped to a room that isn't on any map. Choosing None on purpose clears
  it.
- **The queue lives in the house data** (key `queues`), one room at a time:
  the device that sends the next room writes it first (advance by write), so
  two devices never both send. While the queue runs the Android app keeps a
  foreground service (a notification) so it can move on to the next room in
  the background. Without Home Assistant there are no phone notifications;
  the tile still shows when the vacuum needs you.
- **A room that ended unseen** (the app closed, or the vacuum stopped or
  refused the room in its first minute, when its moves don't count): when a
  device opens, and again a minute after each room goes out, the queue looks
  at the vacuum and does what it would have done watching - the next room,
  done, or let go (a stop in the vacuum's own app). A room sent more than
  2 hours before and over by then: the queue is cleared instead (no vacuum
  heading out hours after the rooms were picked).
- **The queue's cleaning choice** (robot.py CLEAN_MODES, MIRRORED in
  core/robot.ts): one for the whole queue - vacuum, mop, both, or "then"
  (vacuum, then mop); offered when the vacuum's clean modes have it
  (`clean_modes`: picked by words, Matter's VacuumThenMop tag in Google
  homes). "Then" is the vacuum's own mode where it has one; otherwise two
  passes: each room sent vacuuming goes back on the queue's end (`vacuumed`),
  then is sent mopping. A room in a different mode from the one running
  waits for the vacuum at rest (`waiting`) - see the next point. Changing
  away from two passes drops the mop passes (to "vacuum": the rooms already
  vacuumed come off).
- **The clean mode is the job's:** set only as a job starts (the vacuum
  docked or idle), never between rooms - a vacuum mid-job refuses it
  (Matter's CleaningInProgress); refused anyway, the room goes in the mode
  it has (HA's queue too). A room refused while the vacuum heads home is
  sent again once it docks; refused again, it's left out and the next one
  tried.
- The raw vacuum is never a tile of its own in a Google home (as defaults.py
  `owned_devices` in HA): a set-up robot gets the vacuum tile.

## Room photos

A photo of a room with markers on what's in it: the lamp's marker on the
lamp, a tap switches it - like a map's marker, on the real thing.

- **An area's photos, in order.** Every photo is in an area (model.Photo
  `area`, required); an area's photos, in `photos` order, are what a swipe
  left / right - or the arrows at the screen's sides - goes through, round
  and round. Photos taken turning on one spot and a few chosen angles work
  the same; nothing to set up. One photo: no arrows. Order: dragged on the
  dashboard (`order_photos`).
- **Framed when added, never cut.** The picture is kept whole (at most
  2560 px a side). The frame chosen on the dashboard (none: the largest
  centered one), in today's panels' photo view shape (1024 x 552: the
  screen below the top bar), is data: `crop` (x, y, width, height in the
  picture's pixels; `set_photo` changes it - no upload again). Every
  screen shows that frame, widened on its short side with the picture
  around it where its shape is different (`view_box`, MIRRORED in the
  dashboard's `viewBox`), moved to stay inside the picture - trimmed only
  where the picture runs out. A panel of another size or shape, or the
  dashboard in any window, needs no photo added again; markers and links
  are in the picture's pixels, so they stay on what they mark whatever
  part a screen shows.
- **Never zoomed** (no pinch): a screen shows its view of the photo. So a
  photo has one marker layer. The dashboard shows only what the panels
  show (bars where the window's shape differs), so markers and links are
  placed and dragged only where a panel shows them. Where a screen shows
  less (a phone upright: the full height, its sides cut), a drag moves
  along it, never past its edges - in the editor too; a sideways swipe
  goes to the next photo once at the edge (a drag that moved along the
  photo isn't a swipe). The panels' screens are the frame's shape: no
  moving along there.
- **The Photo Editor** (settings menu, beside the Layer and Map editors):
  the Layer Editor's marker editing (marker-edit.ts - one module for maps
  and photos) on a photo's one layer, the photo shown by the map view
  (`rt-map` with `photo`: the picture instead of the drawing, the camera
  fixed to the window's view of the frame). By area: it opens on the area
  you're on, arrows go through the area's photos, the title picks another
  photo of the area or another area; Add photo; Take photo (touch screens:
  the camera opens at once - `capture`); Photo settings (name,
  area, order, Change the frame, delete). Areas' Photos… opens it too.
  A photo's name is what its tile and pills show, so it's a short name:
  1 to 15 characters, no other photo's (any case; `ops.check_photo_name`).
  A new photo is offered the area's short name and a free number, else
  "Photo" and one.
  Add: a tap (on a photo also a drag) puts the circle there - on a map too,
  where a drag still pans; new markers are kept inside the photo's view /
  the map's bounds, and the Add tool stays on.
- **Getting there**: the tiles' Photos button (beside the Map button,
  when the area has photos) opens the area's photos - the last one looked
  at there, else its first; a Photo tile, or a photo link, opens that
  photo; then swipes go through its area's photos.
  The photo view: markers as on the map (a tap switches, a long press opens
  the tile), a sideways swipe or the arrows go to the area's next photo, the
  title picks another area's; the Photo editor from there opens on the photo
  on screen and comes back to it. X goes back where the view was opened
  from (the tiles, the map).
- **The Photo tile**: picked in the tile editor (Photo, then the photo -
  any area's; the search and the area filter work on photos), on the board
  its name and its picture (the tile's shape of the frame, `view_box`); a
  tap opens it in the photo view (X: back to the tiles). Kept in the photo
  (`tiles`: area, layout, slot - the board's own slot stays empty: an older
  Room Tiles sees an empty slot); `set_tile` kind `photo` + `photo`. Any
  tile put in that slot, or the slot cleared, takes its place; `move_tile`
  moves it; it goes with its photo. An automatic board (a new area, Auto
  configure) shows the area's first photo as one Photo tile, right after
  its tiles - one slot fewer for devices, only one so the rest stays for
  them (`defaults.place_photo`). Clients get it on the board (`client_dict`: kind `photo`,
  `photo`); the panels' payload leaves it out until the panel firmware
  draws photos.
- **Photo links**: a pill with a picture icon and its label (none: the
  photo's name) - a map link's pill; a tap or long press opens that photo.
  The same on a map and on a photo (a doorway into the hall's photo), and
  placed as the Map Editor places map links: the Link tool (Layer Editor /
  Photo Editor) - a tap where it goes puts a link to a photo not linked
  there yet, selected (the tool stays on for the next; the Map Editor's
  Link too) - then its settings: Opens (the
  photo, by area) and Label. Moved, nudged, deleted, undone like a marker;
  on a map, on a marker layer. One per photo on a map / photo. Kept in the
  linked photo (`pins`: map = the map's or photo's id, x, y, layer,
  label), never on the map -
  an older Room Tiles reading the map wouldn't know a photo; saved with
  the view's markers (`set_markers`' `photos`: all the links on it). A
  removed layer moves its links to the map's first; a removed map or photo
  takes the links on it. `links` (a photo's spots that open a map) are
  for later: then every Link tool places either kind (TODO.md).
- **Everything a photo has lives in it** - markers, links, pins and its
  tiles (`tiles`: its places on area boards; the boards' own slots stay
  empty there). An older Room Tiles reading the data ignores `photos` whole
  and loads (storage 1.12, rule 2 below): a marker in `markers` on a photo,
  or a tile kind it doesn't know, would stop it loading. The payload puts
  the photo tiles on the boards for the clients.
- **The picture** (photos.py): uploaded by an admin from the dashboard
  (`POST /api/room_tiles/photo`, with its frame), turned upright, made
  sRGB, at most 2560 px a side (~0.5-1 MB), saved whole as a baseline JPEG
  with no metadata at all (no EXIF / GPS / camera: a picture of the inside
  of a home) in `<config>/room_tiles_photos/`, named `<photo id>-<hash>.jpg`
  (a new picture is a new name: cached for good). Sizes are a fixed set
  (photos.py), so no request makes HA keep another copy. The dashboard:
  `thumb` (a list's) and `tile` (a Photo tile's) - the view of the frame -
  and, for the photo view and the frame editor, `?fit=<px>`: the long side
  its screen needs (`fitFor`: the frame filling the screen's long side, so
  turning the device never asks again); HA answers with the smallest of
  its fits (1280, 1920 px) that is enough, else `full` (the stored
  picture). The panels: `panel` (exactly 1024 x 552) and the Photo tiles'
  exact sizes (PANEL_SIZES, MIRRORED with the firmware and checked by a
  test) - a panel never scales; any other size is refused. Each made on
  first ask and kept in `.cache/` (the frame in the file name; the
  dashboard puts it in the address too, so a new frame is never an old
  cached picture). In HA's
  backups and Back up and restore copies; never in reports or diagnostics (those count photos
  and their markers' kinds only). A removed photo's files go with it. At
  most 200 photos (MAX_PHOTOS; ~0.8 MB each with its smaller copies:
  ~170 MB at most - disk and backups; the panels' memory doesn't grow with
  them). The dashboard reads the limit from HA (`max_photos`).
- **Panels**: a photo is fetched when opened (~0.1-0.2 s), the
  compressed pictures kept in a capped PSRAM cache, only the one on screen
  decoded (1024 x 552 x 16 bit = 1.1 MB; Kitchen 10 has ~27.9 MB PSRAM
  free on its board), the photos either side fetched ahead so a swipe is
  instant. Measured file sizes decide the cap. No photos on the round
  panel (no maps).
- **Decoded by the P4's JPEG engine - never in software.** The firmware
  calls the hardware decoder (ESP-IDF `esp_driver_jpeg`) straight into a
  DMA-capable PSRAM RGB565 buffer, and LVGL shows that buffer as raw
  pixels (an RGB565 image descriptor): LVGL never decodes it. LVGL's own
  JPEG decoder (TJPGD) is left out of the build, so a wrong path fails
  instead of quietly running in software. Every decode logs its time
  ("decoded by the JPEG engine in N ms" - a few ms; a software decode of
  1024 x 552 is well over 100 ms): checked on the hardware. The engine
  writes whole 16-pixel blocks: 552 rows come out as 560 - the buffer has
  560 rows, the view shows 552 (to check on the hardware too). Baseline
  JPEG only (photos.py never writes progressive).
- **Style (to try)**: besides the plain JPEG, pictures made by HA when the
  photo is added - "natural" (each photo's own 16 / 256 colors, an
  edge-preserving filter: drawn, not blotchy) and "themed" (brightness only,
  16 steps, colored by the theme's ramp - one file for every theme; 4 bits
  a pixel like the map's tiles, ~283 KB raw, far less packed). Compared on
  real photos at the panels' resolution first.

## Storage compatibility (people restore backups and downgrade at any time)

1. **Every stored version ever released must keep loading.** Each version has
   a step in `migrate.py` and a sample in `tests/fixtures/storage/`
   (`v<major>.<minor>.json`); CI loads every sample.
2. **A minor version bump is additive only:** new optional fields; nothing
   renamed, removed or newly required. Older Room Tiles can then still read
   newer data (the model ignores fields it doesn't know); CI checks this.
   A new tile kind needs no version bump: a Room Tiles that doesn't know it
   (after 0.2.3) loads that tile as an empty slot and leaves its catalog
   entry out. Up to 0.2.3 an unknown kind stops the data from loading.
3. **Anything else is a major version bump.** Home Assistant won't let older
   code load it, so before every migration the old-format data is saved to
   `room_tiles_backups/before-migration-v<old>-<time>.json` (as HA stores
   it, with its version), which can be loaded again with
   `room_tiles.import_data` - so can a removal copy (`removed-*`): import
   unwraps a storage file and migrates it (backups.py). The folder keeps
   the newest 5 copies of each kind.
4. Storage 1.1 -> 1.2 broke rule 2 before the first release; the first public
   release is the baseline.

The dashboard's **Back up and restore** (settings menu, admins) is the same
setup as one file: `transfer.py` serves a zip - `room_tiles.json` (the data
with its storage version) and `photos/<file>` for each photo's picture - and
takes one back (or a plain JSON copy) to replace the setup through the same
steps as `import_data`. An upload is measured before it's read: its size, its
entries, only the pictures its photos name. The apps' own homes make and read
the same file (`frontend/src/data/local-shared.ts`), so a setup moves between
Home Assistant and an app; `tests/vectors/transfer.json` checks the two agree.
A copy says which home made it (`home_id`: the home's own id hashed - HA's
instance id, an app home's id), and the dashboard reads a chosen copy before
loading it: from another home, or with areas this home doesn't have (those
are left out - areas follow the home), the question says so. It's a warning,
not a block: a new install or a move to an app is "another home" too.

## Where the dashboard runs

- The dashboard runs inside Home Assistant's page, or on a page of its own
  (the browser demo). It talks to HA only through `hass` (the small part of
  HA's frontend object named in `frontend/src/types.ts`); whoever opens it
  hands it one: HA's page, the demo's made-up home (`host/demo-hass.ts`).
- What HA's page itself does for it - the entity details dialog, opening HA's
  own pages - goes through `frontend/src/host/host.ts`. A page without HA
  around it leaves those out. A test keeps the rest of the code off HA's
  page.
- The app (`app/`, page in `frontend/src/app/`) connects to HA itself
  (`host/ha-direct.ts`). It tries HA's addresses in turn - the home
  network's first, then the ones for away (the user's, HA's external and
  cloud) - whenever it connects or reconnects; connected away, it keeps
  checking whether HA takes the sign-in at home again. The app fills the
  whole screen, so the HA-only screen controls go (`Host.ownScreen`).
- **Several homes in the app:** the app keeps a list of the homes opened on
  the device (`room-tiles:app-homes`: kind, id, name) and opens the last one
  at start. A Google home's id is Google's home (structure) id; a Home
  Assistant's is made up on the device when it's added (`haServerId`). Each
  home keeps what's its own under its own keys: a Home Assistant's sign-in
  and addresses (`haKey`), every home's room, maps, layouts and lock PINs
  (`Host.homeKey`). The first Home Assistant uses the plain keys, so a device
  set up before there were several keeps its sign-in and settings. Settings
  › Homes switches, adds and removes.
- **Android version:** 10 or newer (minSdk 29 - Google's Home APIs need it;
  one minimum for every smart home, so the app is one build). Google Home
  also needs full Android with Google Play: Android (Go edition) has Play
  services without the Home APIs, so the app doesn't offer Google Home there
  (`GoogleHomePlugin.available`: a low-RAM device). Older devices use the
  dashboard in a browser. (docs/SUPPORTED.md says this for users.)
- **Android WebView:** version 88 is the minimum; 111 or newer is
  recommended for the best experience. Before the page loads, the app checks
  the WebView in use (`WebViewCheck.java`, `MIN_WEBVIEW`); missing, turned
  off or older than 88, it says so and opens its Play Store page instead.
  The app's code is built for 88 (`frontend/build-app.mjs`). Below 111, a
  few newer looks fall back: see-through backgrounds solid, dialog heights by
  `vh`, no smaller text on very narrow tiles.
- **Features by smart home:** a page declares how much of a feature its smart
  home supports (`Host.features`: appliances, pool, robots, reports - "full",
  "live" or "none"; unset = full, as inside HA). The feed is trimmed once
  where it arrives (`featureDoc`), and a few direct checks cover the rest:
  what can be a tile (`canBeTile`), smart-plug setup and the Done / emptied
  settings (full only: they need memory), Report a problem. "live"
  appliances show what the appliance reports right now
  (`core/appliance-states.ts`).

## Sending changes to HA (dashboard and panels)

- **A control sends ONLY in direct response to the user's input** (touch,
  drag, wheel, click, keys). Programmatic updates (showing HA's value), layout
  changes (resize, rotation, full screen) and re-renders must never send
  (e.g. a roller must not take its own scroll during a layout change as
  input and set a thermostat by itself).
- Never flood HA: rollers send once they come to rest; continuous controls
  (colour ring, sliders) send at most once per 0.5 s while moving (1.5 s for
  light groups) plus the exact value when the user stops, and nothing when the
  value didn't change since the last call.
- Hold the user's value on screen until HA reports it (within a tolerance) or a
  settle window runs out (per kind, like the panels; 15 s for light groups,
  whose members report in-between colours as they change one by one).

## Edits

- Every edit runs on a copy of the data that must validate before it replaces
  the live data: a refused edit changes nothing.
- Changes are announced per document section (`areas`, `maps`, `markers`,
  `catalog`, `settings`) so a tile edit never resends map geometry.
