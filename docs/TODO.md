# Room Tiles - still to do

Open work in priority order. Decisions and rules live in DESIGN.md / UI.md;
this is only the list. Remove an item when it's built.

Public since 2026-11-18. Section 1's rest waits on beta testers or the
first users.

## 1. Installing and updating panels

Goal: nobody compiles anything. A first install is a browser and a USB
cable; after that, panels update with Room Tiles itself.

**First install (what the user does):**
1. Open the Room Tiles install page in Chrome / Edge, pick the board (photos:
   7" V1.0, 7" V1.2, 10.1" ...), plug in USB-C, Install (~2 min).
2. Wi-Fi: the install page asks for the network right after flashing
   (Improv over USB); on the 7" / 10.1", right on the panel's screen; or
   the panel's hotspot, from a phone.
3. HA shows "Discovered: Room Tiles Panel" - Add (one click; HA sets the
   encryption key).
4. The panel asks which room it's in; its board appears.

**Updates (what the user does):** nothing, by default. A Room Tiles update
(the Marketplace) carries the matching firmware for every board; panels install it on
their own ("Updating firmware… 45%", restart, back to the board). Turned
off: each panel has HA's usual update entry (Settings › Updates: Install,
Skip, release notes) and Room Tiles' settings can update all of them. A
panel whose format no longer matches (PANEL_SCHEMA) updates right away even
then; its Repairs notice gets an "Update now" button.

**Built so far:** the frozen flash layout (DESIGN.md "Flash layout"); one
generic firmware per board - the panel's identity a package of its own
(`firmware/identity/`), device files per board named by what's printed on
it (`firmware/devices/`, `tools/sync-firmware.sh`), Wi-Fi through the
panel's hotspot (also when its network goes away), ⚙ › Change Wi-Fi and the
boot screen's Change Wi-Fi; updates through Room Tiles - each build's board,
build and kind reported, images read from the integration's and the config
folder, an update entity on each panel's device, the panel's own install
with progress (DESIGN.md "Firmware updates through Room Tiles"). Every
existing panel has moved over and updates this way. Also built: "Update
panels automatically" (on by default; never to an older build, a few tries
at most), a panel too old for HA updating itself from its 426 answer, the
image's panel format in its tag (another format is never offered), the
dashboard's Panels page (each panel's firmware, Install, the switch,
Upload firmware), one image per board in the folder.

**Left, by phase:**
- **A + B. CI** (`.github/workflows/firmware.yml`, written 2026-11-15; the
  one-board build runs green, the all-boards / release run not tried yet).
  Run by hand (free on the public repo; a build takes minutes): the device
  files named (or "all") for a chip kind - each fails above 80% of a slot
  (`tools/check_firmware_size.py`) - and on a pull request; "all" or a
  release, every board's update + factory image (a release: attached to it), for
  engineering-sample chips (v1.x) and production ones (v3.x) from the same
  device file (`esphome -s engineering_sample false`; a production 10.1"
  build compiles). The chip's revision is never the user's pick (it isn't
  printed anywhere): the install page reads it from the chip, updates go by
  what the panel reports. Production images take chips from v3.0 up
  (`CONFIG_ESP32P4_REV_MIN_300` in the board file - ESP-IDF's default v3.1
  would refuse a v3.0 board). Left: the production builds come with the
  HACS pre-release test (E: a release builds every board for both chip
  kinds); a production board booting one waits for a beta tester or the
  first users. Unknown whether production boards are sold yet: boards
  bought straight from Elecrow's store so far are engineering samples
  (v1.x).
- **C. The install page - drafted 2026-11-15** (`install/index.html`,
  `tools/make_install_site.py`, the firmware workflow's install-page job:
  GitHub Pages for each release, once the repo is public). ESP Web Tools'
  tasmota fork (Apache-2.0) tells an ESP32-P4's chip revisions apart
  ("rev0" below v3.0, "rev300" from v3.0) and picks the matching build -
  the user only picks what's printed on the board. Improv over USB after
  flashing is on. Tried 2026-11-20: the install page flashed a 7" V1.0
  (engineering sample) from the browser, and it then updated itself
  through Room Tiles. Left: board photos, production-chip builds, the other
  boards from the browser.
- **D. Setup screens on the panel - built and tried 2026-11-17** (DESIGN.md
  "Boot screen"): a Factory Reset (the panel's HA button) took a 7" V1.0
  back to new; the language picker, the hotspot's Wi-Fi page, "Add this
  panel in Home Assistant", the first downloads all worked. Left: the area
  picker on a panel HA has never seen (a re-added one gets its old HA area
  back), each line in another language, the 10.1" screen (a Factory Reset
  there - no USB needed); the round one untested (section 3). A new
  10.1" straight from the box is waiting: it covers the never-seen panel
  and the 10.1" screens in one go (with G).
- **F. Safety - proven 2026-11-17 on a 7" V1.0:** an image that crashes 10 s
  after starting (a throwaway branch), installed through Room Tiles'
  automatic update, came back on the old build both times (ESP-IDF
  rollback: it crashed before safe_mode marked it good; "CRASH DETECTED ON
  PREVIOUS BOOT", the old build running), and automatic updates stopped
  after two tries (AUTO_TRIES). Also checked in the build: a failed download
  or write never touches the running slot, one job at a time. The try count
  is kept across HA restarts (.storage/room_tiles.firmware_tries, only the
  builds still offered). Left (cosmetic): the crashing build briefly checks
  in before it crashes, so its update card flips to "installed" for a few
  seconds.
- **G. The Wi-Fi chip's firmware** (DESIGN.md "The Wi-Fi chip"): every
  image carries ESPHome's `network_adapter` 2.12.13 and brings an older
  chip up to it once, at startup - all the maintainer's panels are on
  2.12.13 (2026-11-18). Left:
  - A board straight from the box (2.3.0 / 2.12.3): never tried - a new
    10.1" is waiting to be the first test (read its Wi-Fi chip's version
    in the boot log before and after). The 2.3.0 path (no
    "activate", restart after 25 s) rests on the 2026-10-12 V1.0 update.
  - Keep in step: an ESPHome upgrade that moves ESP-Hosted needs the
    matching image (firmware/wifi_chip/README.md).

## 2. Early users

- **Theme pictures for the photos' icons**: each theme (light, dark,
  christmas, holly_ivy) draws its own picture for what photos added, as it
  does for the Map ones (`bar_map`, `tile_map`; the Photos button's
  `bar_photos` is done): the Photo tile while its picture loads
  (mdi:image-outline), the photo link pill's icon (mdi:image-outline), the
  photo view's arrows (mdi:chevron-left / -right). New optional slots in the
  theme format (docs/THEMES.md, BUTTON_ART / theme_format.BAR_ART), the
  firmware falling back to the glyphs like IMG_BAR_MAP does.
- **Map pictures for colorful theme packs**: markers, names and room names
  are 4-bit sprites (16 colors each) - fine for one color per marker, but a
  theme pack with multi-colored icons or gradients would band. Measure
  8-bit indexed (256 colors) for marker faces: memory (~3.5 KB a face vs
  ~1.4 KB; a map's 15-25 combinations may spill to PSRAM) and draw time.
  Likely answer: the depth per picture, with a tolerance - 4-bit when 16
  colors cover the picture closely enough (e.g. 98% of its pixels exact,
  the rest near), else 8-bit; the threshold tuned by eye on a colorful pack.
- **Animations per appliance type** (next theme format): a theme has one
  set of appliance animations, so a dishwasher drying plays the dryer's
  (Holly & Ivy: the fireplace hides the plate). Optional, per animation:
  a theme may keep sharing one set, or add its own for a type (e.g.
  `dishwasher/sun_dry.png`) - whatever it doesn't add falls back to the
  shared one. Dashboard and panel packs alike. Check memory on the
  ESP32-S3 (round panel) first: every extra sheet in its pack costs PSRAM
  and pack space, so measure a pack with a full separate set.
- **Report all my answers**: a button on the Appliances page that sends
  every answer given there ("Dryer reported "steam_fresh" - Not running")
  at once, as **Also tell Room Tiles** does for one (brand, preset, model,
  the raw state and the answer - nothing else; DESIGN.md "Privacy").
- **Report scrubber** (DESIGN.md "Privacy: what reports send") - **the
  scrubber is written 2026-11-17** (custom_components/room_tiles/report.py,
  tests/test_report.py): the report layout as an allow-list (REPORT - kind,
  versions, integration, device, kind / preset, states and recordings by
  role, answers from fixed choices, checklist, outcome); every value typed;
  strings checked for addresses, ids, hardware addresses, serials, entity
  ids, times of day (full timestamps become deltas from the report's
  earliest) and the home's own words (secrets_from_hass - the names
  the user gave, ids, serials; never the integrations' own words); each
  drop noted with why; summary() for the screen. **The flow is written
  too** (DESIGN.md "Privacy" - report.ts, room_tiles/report_preview, the
  wording in 7 languages; a developer build's gear > Test report). Left:
  the reports that use it, on the Appliances page - unknown states ("Also
  tell Room Tiles": **written 2026-11-17**, report.py build_unknown_state),
  model reports ("Report how it went": checklist + works / partly /
  broken - **written 2026-11-18**, model_report.py, model-report.ts),
  and problems ("Report a problem" for appliances, pools and
  robot vacuums: the user's words + a whole cycle / pump run / clean from
  HA's history or recorded live, HA restarts marked - **written
  2026-11-17**, cycles.py, DESIGN.md "Privacy"; it replaces "Record a
  cycle"), and "Send feedback" in the settings menu (bug / idea / question;
  appliance, pool and vacuum problems handed to their Report a problem;
  issue forms with labels - **written 2026-11-18**, feedback.ts, DESIGN.md
  "Privacy"). The labels the forms use exist (problem, model-report,
  unknown-state, and GitHub's bug, enhancement, question).
- **Reports: what's left** (after panel facts in panel bugs, the
  dashboard's recent errors in dashboard bugs, and HA's Download
  diagnostics - 2026-11-18):
  - Later (the repo public, or a GitHub sign-in): send reports from inside
    the app (device flow); show open issues for a model before a duplicate
    goes out; tell the reporter when their fix is released; a QR code on
    the panels that opens Send feedback with that panel filled in.
- **Formal procedure to clear a beta flag**. Beta must only go away through
  a defined, recorded path - never by hand-waving:
  1. **The user reports in the app** (done 2026-11-18 on the Appliances
     page's set-up cards; setup's own beta notes still to link): every beta
     note has "Report how it went" -> the Model report,
     prefilled: brand, model / setup, integration + version, Room Tiles + HA
     versions, preset, the features-by-model rows as a checklist (works /
     partly / broken / not tried), plus a "works" or "has problems" choice.
  2. **Evidence attached automatically** (done: a recent cycle / pump run /
     clean or a pool's last hours, picked by default; shown before
     sending): a recorded cycle (raw states over a real cycle - "record a
     cycle") or, for pools / vacuums, a few hours of the raw entities'
     states. No house details.
  3. **Maintainer checklist** (an issue template + label "model-report"):
     evidence replays through the preset as a CI test; each feature row
     checked; then the PR adds the model to the preset's
     `confirmed_models` (a robot: model_report.py CONFIRMED_ROBOTS; a pool
     setup: CONFIRMED_POOLS) + SUPPORTED.md "Confirmed
     models" + its ? marks -> ✓ / ✗, and links the report. Problems -> a
     fix PR first, then the same checklist.
  4. **Released:** the next version drops the beta note for that model;
     the reporter is told (issue closed with the release).
  Bugs on verified models go the same way (Bug report) and can put a model
  back to beta until fixed.
- **Make contributing hardware support easy**. Anyone can fork, fix and open
  a pull request; lower the bar:
  - `CONTRIBUTING.md` (the general flow is there) gets an "Add your brand /
    model" guide; the pull-request template a checklist for it (preset,
    finder, test, SUPPORTED.md row).
  - Presets as DATA files (one per brand, e.g.
    `presets/appliances/lg_thinq.yaml`) instead of Python, so a new brand is
    a file, not code; finders stay code only where matching needs it.
  - **Record a cycle:** an action / dashboard button that records an
    appliance's raw state changes during a real cycle into a JSON file. It
    doubles as the TEST for that model (CI replays it through the preset and
    checks the phases), and as evidence for "Confirmed models".
  - **No-code route:** the user's own answers for unknown states (overrides)
    plus a dashboard "Share as a preset" that turns them + the recorded
    cycle into a ready pull request / issue (through the same GitHub sign-in
    as the feedback page) - people who don't code can still add support.
  - CI on every pull request (already runs: tests, hassfest, frontend) plus
    a check that SUPPORTED.md was updated when a preset changed.
- **Feedback page** in the dashboard (settings menu "Send feedback", plus a
  "Report" button next to every beta note in setup). Three kinds:
  - **Model report:** a device works / partly works / is broken. Prefilled:
    brand, model, integration + version, Room Tiles + HA versions, the
    preset, that type's features-by-model rows as a checklist
    (works / partly / broken / not tried), unknown raw states seen.
  - **Bug report:** what happened, where, versions. (Done: Send feedback.)
  - **Feature request.** (Done: Send feedback's idea and question.)
  How - through GitHub, which delivers everything to the repo owner as
  issues (notifications, labels, one place). Nothing is sent by itself: the
  user sees exactly what goes out. No entity names / areas / house details
  unless the user types them. Needs the public repo. Steps:
  1. v1 (done): the page builds a prefilled GitHub issue (issue forms in
     `.github/ISSUE_TEMPLATE/`, labeled by kind) and opens it; the user
     presses Submit on GitHub (needs a GitHub account).
  2. Fully in-app: "Sign in with GitHub" once (GitHub's device flow - a
     Room Tiles OAuth app, the user types a code at github.com/login/device);
     the integration then files the issue through GitHub's API as that user,
     straight from the page, and can show its replies / status.
  NOT possible without the user's own GitHub account through GitHub alone:
  a project token can't ship inside open-source code (anyone could pull it
  out and spam). A no-account route would need a small relay server holding
  the token - hosting, spam and privacy to weigh first.
  GitHub Actions can then sort reports automatically (labels by brand /
  model, link to the SUPPORTED.md row).
  Reports feed docs/SUPPORTED.md: a confirmed model moves to "Confirmed
  models", its ? marks to ✓ / ✗.
- **Marketplace:** releases are stable only - no GitHub pre-releases (the
  Marketplace offers them only behind a per-repo switch, and takes the
  FIRST stable release in GitHub's list as the newest - keep the list in
  order). Retest once: a fresh "Add from link" + Install with nothing
  chosen picks the latest stable. Later: ask to be listed in the
  Marketplace's main catalog (found without a link).
- **Panel screenshots for the landing page:** the 7" ones are up ("On the
  touch panels", from the demo home on a panel - DESIGN.md "The demo home
  on a panel"); maybe later: the round panel's.
## 3. Round panel

Built and tried on the hardware (every screen: the strip, the knob,
settings, the color picker, the idle clock; the dashboard's round-panel
settings). Nothing left.

- **Not planned:** a firmware build without the map code - it would save
  ~74 KB of the round image's 2.0 MB (its slot 51% full) and no RAM (the
  map is off at run time); revisit only if the image nears its slot.

## 4. Panels - smaller items

- Measure what the 8-bit (I8) animations cost to draw.
- Maybe: on boards with 32 MB of PSRAM, copy the theme's animations from
  the asset area into PSRAM (PSRAM reads ~85-100 MB/s measured; flash is
  quad SPI, likely slower on cache misses). First time 1 MB from each,
  cold and warm cache. Not on the round panel (8 MB, ~4.4 MB free).
- Offer ESPHome the one-line mipi_dsi change upstream (its refresh callback
  in IRAM - CONFIG_LCD_DSI_ISR_CACHE_SAFE, no blue flash while flash is
  written), then drop the copy in firmware/components/mipi_dsi.
- Keep in mind: 16-bit sprite sheets (faster drawing, ~3x size) if the asset
  area ever has room.
- **A 7" ESP32-S3 panel: Elecrow CrowPanel Advance 7 (800 x 480 IPS,
  ESP32-S3 240 MHz, 8 MB PSRAM, 16 MB flash - the round panel's memory).**
  Get one (V1.4 on sale), then port with the map and room photos:
  1. Board file: the screen (most likely RGB parallel - check the schematic
     in Elecrow-RD's CrowPanel-Advance-7 repo), touch at 0x5D (GT911?), the
     backlight through its STC8H1K28 at 0x30 (V1.2 on: send 0x10 first).
  2. A test build first, measured on the board: the map's frames per second
     (the S3 reads its screen from PSRAM all the time - less left for
     drawing) and a photo's software JPEG decode (no JPEG engine on the S3;
     ESP-IDF's S3-tuned decoder). Then decide map / photos / tiles only.
  3. The 800 x 480 layout: ~0.78 of the 1024 x 600 one - one scale for the
     grid, bar, dialogs and map, smaller fonts; the photo view's size from
     the screen (PhotoStore W / H).
  4. Smaller memory budgets than the P4's (map tile pool, photo pictures).

## 5. Dashboard - later

- **Pool / Spa tile: its own controls dialog** (the tile's switch = pump /
  spa mode, its heater button = heater on / off already). For the rare
  settings: heat or chill, the "pump with heater" setting, spa mode on a
  shared system; a press elsewhere on the tile keeps opening the HA Card
  (the heater's thermostat dialog) like now.
- **Vacuum queue: how rooms are cleaned** - Vacuum, Mop, Vacuum + mop
  (together), or Vacuum, then mop (two passes - many prefer it: the mop
  never pushes dry dirt around). A choice in the room queue (a queued room's
  own, or one for the whole queue - to decide), on panels and the dashboard
  alike; a choice the vacuum can't do is grayed out.
  - Vacuum, then mop: the vacuum's own mode where it has one (Dreame "Mop
    After Vac", TP-Link / Tapo "Vac then Mop", Matter's VacuumThenMop tag);
    otherwise each room twice - vacuumed, then mopped (Roborock's Vac & Mop
    is one pass; its owners ask for exactly this).
  - Works with vacuum only, mop only, vacuum + mop, and separate vacuum and
    mop modes with no combined one.
  - Pick modes by meaning: Matter's mode tags (Vacuum, Mop, VacuumThenMop,
    DeepClean) where the vacuum has them (the app reads them; HA's select
    shows only labels), by the words otherwise. Today every queued room asks
    for both, or vacuum only where there's no combined mode (robot.py
    mode_option - picked by words, the shortest label: "Vac & Mop" beats
    "Vac then Mop" by luck).
  - The clean mode stays the job's: set as a job starts, so a different
    mode for the next room (or the mop pass) means stopping between rooms
    first.
  - **Our own time estimates:** Room Tiles times each room the queue
    sends, per clean mode asked for (from the room going out to the vacuum
    finishing it - most vacuums, the Matic among them, don't say which room
    they're in or how long is left). After a cleaning or two of a room:
    "about 12 min left" on the tile and the queue (each waiting room's time
    added up). Rooms cleaned outside the queue aren't timed; pauses and
    refills are left out of the time. A run with an alert or error (stuck,
    a full bin...) or one that didn't finish (stopped, skipped, taken over)
    isn't used for estimates at all. Kept with the queue (HA's
    store; the house data in Google homes). A vacuum's own estimate comes
    first where it reports one (Matter Service Area's progress: each area's
    estimated end time; the app reads it from Google - in HA only if HA's
    Matter integration shows it, check then); ours only where it doesn't.
    A reported estimate that's missing, 0, already past, or far off (more
    than a few times ours) while the room still runs counts as none: ours
    instead, until the vacuum's makes sense again.
- **Music tile (Music Assistant):** a media player's tile showing what's
  playing (title, artist; the cover art if it fits the panels) with
  play / pause and skip (next track); off / idle: the player's name. Music
  Assistant's players first (any HA media_player should work the same);
  same on panels and the dashboard, a marker for it on maps / photos.
- **Weather tile** - built in, no custom tile needed, Home Assistant only
  (Google Home and Apple Home don't share weather with apps; a weather
  service of our own would send the home's location - not planned). Any HA
  weather entity, any provider; the forecast through HA's get_forecasts
  action (asked for when the weather changes, about hourly otherwise).
  - The tile: a condition icon, the temperature now, today's high / low.
  - A tap: a weather dialog - the next 12 hours (icon + temperature) and
    the next 5-7 days (icon, high / low); closes from its X.
  - Icons: HA's 15 conditions on about 10 icons (close ones share: rainy /
    pouring); each theme draws its own; units from the weather entity.
  - In the "Home" group of the catalog (tiles not tied to a room's
    devices; any room can have them).
  - Later: the idle screen (the clock with the weather, a setting) and a
    marker on maps / photos (outside, the yard).
  - Step 2 - animated weather on the tile: static icons come first (they
    stay as the first frame, for reduced motion, the round panel, map
    markers and the dialog's forecast rows). Then the tile's main icon
    animates through the appliance animations' sprite-sheet path (32
    frames of 196 px, 16 fps; panels and web from the same art). Themes
    draw only parts (sun, moon, cloud, raindrop, snowflake, bolt...); one
    build script moves them (clouds drift, rain falls, stars twinkle) and
    renders each theme's sheets. To work out: an always-moving weather tile
    must not keep a screen awake the way an appliance alert does; maybe a
    few loops when the weather changes or the board opens, then still.
    Estimated: +0.2-1.5 MB per theme pack (5.8 MB art area; the firmware
    image unchanged), ~1.2 MB panel memory for the one on screen; measure
    the frame cost on a panel.
- **Calendar tile** - built in. Works with no calendar picked: the day of
  the week and the date, the moon phase, sunrise and sunset, and the tide
  where the home has a tide sensor. With calendars picked (any HA calendar:
  Google Calendar, Local Calendar, CalDAV, Holiday...; one or more per tile,
  each with its own colored dot): the next event as well - its name and
  "Today 3:00 PM" / "In 25 min", "Nothing today" when none.
  - Events through HA's calendar get_events action (every ~15 min and when
    a calendar changes); read only - no adding events.
  - "Show event names" per tile, on by default; off: "Busy" and the time
    (panels can be seen by anyone walking by).
  - A tap: today and the next 7 days, grouped by day; with no calendar
    picked, the week ahead with sunrise / sunset and the moon.
  - Moon phase and sunrise / sunset are worked out by Room Tiles itself
    (from the date, and for the sun the home's location in HA) - no
    internet service; tides only from a tide sensor the home has.
  - Panels: event names can hold any character (emoji, other alphabets) -
    characters missing from the panel's font need a clean fallback, not
    empty boxes.
  - Holidays, offline: the day's holiday on the tile and in the week
    view, from rules carried by Room Tiles (nothing fetched). Home
    Assistant: the country HA is set to. Google homes: the tablet's own
    country setting - read on the tablet, never sent.
  - Google homes (the app): the version with no calendar picked, without
    what needs a location - the date, the moon phase and holidays only (no
    sunrise / sunset, no tide, no location permission). No personal
    calendars.
  - In the "Home" group of the catalog, like the weather tile; moon icons
    per theme.
- **Both tiles:** the same on panels (7", 10.1", the round panel's
  strip), the web dashboard and the app; a tip for each; SUPPORTED.md and
  the README's "Panel or dashboard?" kept current.
- Order: the weather tile, then the calendar tile (with the font fallback),
  then weather on the idle screen and markers. First round: nothing that
  needs an internet connection of Room Tiles' own or anything the user
  has to enter.
- **Later, maybe: a place for Google homes** (weather, sunrise / sunset
  there). Scoped, not planned:
  - an optional "City or ZIP code" per home, searched offline in a list
    carried by the app (GeoNames towns, the US Census ZIP codes; ~2 MB) -
    nothing sent to find the place, no location permission;
  - sunrise / sunset / moon worked out on the device from it;
  - weather from MET Norway (free for apps, worldwide, credit "Weather:
    MET Norway"; no key, no server of ours): the place rounded, about
    hourly while the app is open, only with a place entered - the only
    outside contact;
  - needs: privacy policy section, Google Play Data safety ("approximate
    location", shared, optional), tools/privacy_check.py, the last
    forecast with "Updated ... ago" when it can't be reached, °F from
    metric;
  - not online place search (more recipients, typed addresses, provider
    rules, API keys can't be kept secret in open source).
  - tides: US only (NOAA), its own setting.
- **Custom tiles (every smart home)** - a tile built by hand from any
  sensors, switches and other entities the home has, showing their text or
  state live (a switch can also be turned on and off from it). Room Tiles
  adds no logic and talks to no hardware of its own: whatever works the
  values out lives in the smart home (an aircraft tracker that names the
  planes overhead, a solar inverter's output, a 3D printer's progress) - the tile
  only reads and shows. To work out:
  - maybe built as a custom appliance: the same setup page, a profile of
    the picked entities (a main line, a second line, an icon, what a tap
    does);
  - how much a tile can show on the panels (text length, fonts, the round
    panel), on maps and photos (a marker);
  - the same on every smart home (HA, Google, Apple) - entities from any
    bridge;
  - one setup for this and a pool built by hand from switches,
    thermostats and sensors (a home with no pool integration).
- **Device profiles** - only if there's demand (they make setup harder to
  follow): an on / off entity or a standard-phases sensor as hand-added
  fallbacks; a preset `door_states` for a brand that reports its door
  inside its status.
- **Panel: one-line "…" labels** - an LVGL label cut with dots needs a fixed
  one-line height, else a long text wraps instead (seen: the photo title, an
  appliance unit's name - both fixed). ~20 more labels set DOTS with an
  automatic height (settings rows, pickers, lists, tile names): give each its
  font's line height where one line is meant.
- **Devices that flood a voice assistant's updates** - only where it slows
  what Room Tiles shows (a Google home's tiles read Google's copy of the
  states). HA Cloud sends Google one state report at a time; a few shared
  entities that change constantly (a robot vacuum's clean mode flipping
  while it cleans, a mock thermostat's humidity jitter) back the queue up,
  HA logs "Error reporting state - timeout" and Google's states lag by
  minutes. Room Tiles (in HA) can see both sides: how often each entity
  shared with the assistant changes (exposed_entities), and the timeout
  warnings in HA's log. Only when both show for a while: a Repair listing
  the busiest shared entities with their change counts - Fix stops sharing
  the ones ticked, Ignore silences it. Never automatic (unsharing removes
  a device from the assistant, its routines and voice control).
  - Google (HA Cloud's report state) first.
  - Alexa: the same for HA Cloud's change reports to Alexa (its own
    warnings in HA's log).
  - Apple Home (HA's HomeKit Bridge): only if there's a symptom to watch -
    HomeKit is local, with no timeout of its own known yet; the bridge
    chooses its entities by its own filter, not exposed_entities.
  - The log check reads HA's warning text: when HA rewords it, the check
    goes quiet (never a wrong Repair). Test against a home where it
    happens.
- A way to see a tile's full name (long-press / tooltip - not designed yet).
- Shared C++ / TypeScript test vectors (tile behavior).

## 6. After the first release

- How-to videos (AI-generated where that works well): editing the tile
  view, drawing a floor plan, placing markers and making layers, taking room
  photos and placing markers on them. Short, one task each; linked from
  Help and the website.

- **Wi-Fi set up on the panel, the round panel:** a knob letter wheel for
  the password (the 7" / 10.1" have the on-screen keyboard) - only if people
  ask; the phone way works there.

- **Maybe: an "add this panel" step.** Today any ESPHome device that
  reports itself as a Room Tiles panel is taken as one. A one-time
  confirmation in Room Tiles would close that, at the cost of an extra
  setup step - left out for now to keep setup simple.
