# Contributing to Room Tiles

Bug fixes, features, translations and support for more devices are welcome.
Every change goes through a pull request, and the maintainer reviews and
approves it before it's merged.

Room Tiles is under the Apache License 2.0 ([LICENSE](LICENSE)); what you
contribute is under the same license.

## How

1. **Fork** this repository and create a branch for your change.
2. Make the change, with tests where it changes behavior.
3. Open a **pull request** against `main`. The checks run automatically
   (for a first-time contributor, once the maintainer lets them start).
4. The maintainer reviews it. Changes may be asked for; push them to the same
   branch. Once it's approved, the maintainer merges it, and it goes out with
   the next release.

For something big, open an issue first so we can agree on the approach
before you put the work in.

## Running the checks yourself

- **Integration (Python):** `pip install -r requirements_test.txt`, then
  `pytest`.
- **Dashboard:** in `frontend/`: `npm install`, `npm run typecheck`,
  `npm test`.
- **Panel firmware:** `tools/sync-firmware.sh build`, then in `build/`:
  `esphome compile room-tiles-<board>.yaml` (ESPHome version: see
  `.github/workflows/firmware.yml`).
- **Android app (`app/`, not released yet):** building it on GitHub or
  on your computer, the test key, and Google Home (Google's SDK, a Google
  Cloud project): [app/README.md](app/README.md).

## Releasing (maintainer)

1. **Privacy check:** `python3 tools/privacy_check.py` lists what changed
   since the last release in the areas the privacy policy
   ([tools/site/privacy/index.html](tools/site/privacy/index.html)) speaks
   about: lock PINs, reports, Google Home and Google Drive, the app's
   permissions, new web addresses, network calls, things kept on a device,
   logging, dependencies. Read each item against the policy. Where they
   differ, change the code, or change the policy and its effective date in
   the same release.
2. The checks above pass, and one panel firmware compiles.
3. The version in `custom_components/room_tiles/manifest.json`,
   `frontend/package.json` and `firmware/room_tiles.yaml`.
4. A GitHub release (never a pre-release), tagged `v<version>`, with short
   notes. Publishing it builds and attaches the integration and every
   board's firmware, and updates the website.

## Another touch panel

Room Tiles' firmware is one ESPHome configuration for every panel; a new
panel is mostly a board file. Ports to more ESP32 touch panels are very
welcome.

What a panel needs: an ESP32-P4 or ESP32-S3 with PSRAM, 16 MB of flash, and
a screen and touch that ESPHome's LVGL can drive. A 1024x600 screen gets
the full layout; a smaller or round one can show a room's tiles in one strip
(`layout: strip` and `map: false` in its board file, like the 2.1" round
panel).

1. Open an issue first with the panel's name and a link, so we can agree on
   the approach.
2. Add the hardware in `firmware/boards/` (display, touch, backlight and
   the rest - start from the closest existing board) and a device file in
   `firmware/devices/`, named by what's printed on the board.
3. Build it and try it on your panel (see "Running the checks yourself"):
   install, Wi-Fi setup, the tiles, an update.
4. Open the pull request with what you tried, and add the panel to
   [docs/SUPPORTED.md](docs/SUPPORTED.md) as "Beta".

[firmware/README.md](firmware/README.md) explains the firmware's folders.

## Add a brand or model

Washers, dryers, dishwashers, pools and spas, robot vacuums. Three ways to
help, from the easiest:

- **You have a beta model:** no code needed. Its card on the Appliances page
  has **Report how this model works**. One recorded cycle is enough to
  confirm it.
- **Something is wrong with your model:** **Report a problem**, on the same
  card.
- **Your brand isn't supported:** if Home Assistant has an integration for it,
  add it as described here. If you don't write code, send it as an idea.

You don't need the appliance to add it: support built from an
integration's source is welcome, as "Beta".

### Washers, dryers and dishwashers

Whirlpool is a good example: search for `whirlpool` in each of these files.

1. **The preset:** `custom_components/room_tiles/appliance_presets.json` - what
   the appliance's raw states mean. Take the whole list of states from the
   integration's source code, not only the ones you've seen, and link that
   source in your pull request. A state you don't list counts as running.
   The top of the file explains it; `Preset` in `appliance.py` describes
   every field.
2. **The finder:** `appliance_detect.py` - how setup recognizes the appliance:
   by the integration (`platform`), the translation key or the end of the
   unique id. Never by entity ids or names, which people change. Add it to
   `FINDERS`.
3. **An example:** one line per preset in `tests/brand_samples.py`, with
   made-up ids. If the finder also reads a door or the time left, add a test
   for that in `tests/test_appliance_detect.py`.
4. **The shared test cases:** Home Assistant and the apps read the presets
   with the same rules. Write the cases again, then let both sides check them:
   `UPDATE_VECTORS=1 pytest tests/test_appliance_vectors.py`, then `npm test`
   in `frontend/`.
5. **[docs/SUPPORTED.md](docs/SUPPORTED.md):** a row under "Brands and models"
   (Beta, "none yet") and a column under "Features by model". Use **?** for
   what should work, **✗** for what the integration doesn't provide.

A new cycle step also needs its word: `step.steaming`, for example, in
`custom_components/room_tiles/wording/en.json`, and in the other languages if
you can.

### Pools and spas

A finder in `pool_detect.py`, its test in `tests/test_pool_detect.py`, and the
two tables under "Pools and spas" in docs/SUPPORTED.md.

### Robot vacuums

Any vacuum in Home Assistant already gets the tile, and the room queue when it
supports `vacuum.clean_area`. A new brand usually only needs its row in
docs/SUPPORTED.md, and a report of how it works.

### The check

`tests/test_supported_doc.py` (part of `pytest`) compares docs/SUPPORTED.md
with the code: every brand's row, Beta or Verified, the confirmed models, the
feature columns and marks. When it fails, it says what to change.

### From Beta to Verified (maintainer)

Only through a report with a recorded cycle:

1. `python3 tools/report_to_test.py <issue number>` - check each step it
   prints, and commit the case (see "Reports as tests").
2. Go through the report's features one by one. Something doesn't work: fix
   that first, then start again.
3. Add the model: `confirmed_models` and `verified` in the preset; a vacuum,
   `CONFIRMED_ROBOTS`; a pool, `CONFIRMED_POOLS` (both in `model_report.py`).
4. docs/SUPPORTED.md: Verified for that model, its name under "Confirmed
   models", and each **?** now ✓, ~ or ✗.
5. After the release, tell the reporter and close the issue.

A bug on a verified model goes the same way, and can put it back to Beta until
it's fixed. Never merge a pull request with a failed check: GitHub shows it,
but doesn't stop the merge.

## Reports as tests

A model report or problem report on GitHub carries a recorded cycle. To keep
it as evidence (and to make sure a fix stays fixed):
`python3 tools/report_to_test.py <issue number>` replays it through today's
logic, prints what the tile shows step by step, and saves it in
`tests/reports/`. Check the steps, then commit the case with the change -
`tests/test_reports.py` replays every case from then on. Washers, dryers,
dishwashers and vacuums so far.

## Guidelines

- **Text:** everything the user reads comes from the wording files
  (`frontend/i18n/<language>.json`, English the full set). Short and
  friendly, in US English. If you can, add your text in the other languages
  too - or leave English there and say so in the pull request.
- **Say what you mean:** in English, name the thing ("the vacuum", "this
  room") wherever "it" could mean more than one thing. In the other
  languages, write instructions the way that language usually does, and
  address the user formally: German - instructions in the infinitive
  ("Auf Einrichten tippen"), "Sie" elsewhere; Dutch - "u"; Spanish -
  "usted"; Italian - instructions in the infinitive ("Toccare"), "Lei"
  elsewhere; French - "vous"; Portuguese - "você". Button labels follow
  each language's usual style.
- **Language variants:** Spanish and Portuguese each have two files that
  are complete on their own: `es` (Spain) and `es-419` (Latin America),
  `pt` (Portugal) and `pt-BR` (Brazil). A change to one goes into its
  twin too, in that variant's own words.
- **Panels and dashboard behave alike:** logic that exists on both sides is
  marked `MIRRORED` in both places; change both.
- **Privacy:** no personal details in code, tests, screenshots or commit
  messages - no names, addresses, serial numbers or entity ids from your
  home.
- **Docs:** keep the README and docs/ describing how things work now. A
  new or changed feature or tile also updates
  [docs/FEATURES.md](docs/FEATURES.md) (what works with each smart home,
  app and panel); a brand or model, [docs/SUPPORTED.md](docs/SUPPORTED.md).

## Home Assistant's rules

The integration follows what Home Assistant's reviewers check for:

- **No file access on the event loop.** Code that runs on the loop (`async
  def`, `@callback`) never opens, reads, writes or checks files itself -
  not even `exists()` or `is_dir()`. Do it in a plain function through
  `hass.async_add_executor_job(...)`, or use HA's `Store`. Large files
  (theme packs) are read when needed and not kept in memory.
  `tests/test_event_loop_io.py` checks every change.
- **Only Room Tiles' own secrets.** Never read another integration's keys,
  tokens or config entry data; Room Tiles makes and stores its own
  (each panel's key).
- **Services that touch files are admin-only** (`async_register_admin_service`)
  and stay inside `room_tiles_backups/` - never a path the caller picks.
