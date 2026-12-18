# Room Tiles

Room-by-room control tiles, an interactive floorplan and tap-to-control room
photos for your smart home: a Home Assistant dashboard for phones, tablets
and computers, firmware for ESP32 touch panels (on a wall or a desk), and an
Android app for Home Assistant and Google Home (in testing).

> **Early days (0.x):** it works and it's changing fast - feedback is very
> welcome (see [Feedback and reports](#feedback-and-reports)).

Each room (a Home Assistant area) gets a board of large, touch-friendly
tiles: lights, fans, blinds, locks, thermostats, the weather, your
calendars, and live tiles for your washer, dryer, dishwasher, pool / spa and
robot vacuum. A
map of your home shows the same things where they are - and so do **room photos**: your own
photos of each room, where a tap on the lamp in the picture switches the
lamp, and doorways and stairs take you into the next room.

<img src="tools/site/img/photo.jpg" width="640" alt="A living room photo with a marker on each lamp, the fan, the blinds and the thermostat, and links to the kitchen and the entry">

- **In the Home Assistant Marketplace:** install it from your Home Assistant's Marketplace - [how](#install)
- See it and try it: [rustyk0-byte.github.io/room-tiles](https://rustyk0-byte.github.io/room-tiles/) - a demo in your browser, and Room Tiles in real homes
- **New: the Android app** for Home Assistant and Google Home is in testing - [try it](#android-app-testing)
- Supported brands and models: [docs/SUPPORTED.md](docs/SUPPORTED.md)
- What works with Home Assistant and Google Home, in the app and on the panels: [docs/FEATURES.md](docs/FEATURES.md)
- For contributors: [docs/DESIGN.md](docs/DESIGN.md) · [docs/UI.md](docs/UI.md)

## Get Room Tiles

Two ways to use it: in **Home Assistant** - the dashboard for every phone,
tablet and computer, and the ESP32 touch panels - or in the **Android app**
(in testing), with Home Assistant or Google Home.

### Home Assistant

#### What you need

- Home Assistant **2026.11** or newer.
- Your devices, scenes and scripts in Home Assistant **areas** - Room Tiles
  works room by room and lists only what's in the rooms it includes.

#### Install

[![Open Room Tiles in your Home Assistant's Marketplace.](https://my.home-assistant.io/badges/marketplace_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=rustyk0-byte&repository=room-tiles&category=integration)

1. Click the button above - it opens Room Tiles in your Home Assistant's
   Marketplace. (Or: Settings › **Marketplace**, and search for
   **Room Tiles**.)
2. Install **Room Tiles**, then restart Home Assistant.

Updates show under Settings › **Updates**, like Home Assistant's own; the
ESP32 panels' firmware comes with them. A new version shows up after Home
Assistant's next restart, or within two days - **Refresh information** on
Room Tiles' Marketplace page looks right away.

(Or download `room_tiles.zip` from a release, unzip it into
`config/custom_components/room_tiles`, and restart.)

Then set it up - see [Set up](#set-up).

### Android app (testing)

To try the Room Tiles app for Android, email
[room-tiles-support@googlegroups.com](mailto:room-tiles-support@googlegroups.com) and ask to be added as a tester.
It works with Home Assistant (Android with Google Play, or Go edition) and
Google Home (Android with Google Play only, not Go edition) - with Google
Home you don't need Home Assistant. It's a test build: things may still
change, and there's no release date yet.

## Set up

In Home Assistant:

1. Settings › **Devices & services** › **Add integration** › **Room Tiles**.
2. Choose the rooms to include, and submit.
3. Follow the **Open Room Tiles** link (it's also in the sidebar).

Every room gets a board of its tiles, and you get a starter map to draw over.

Supported appliances, pools and vacuums Room Tiles finds wait in the
settings menu (the gear) under **Appliances** - set each one up there.

## Using it

- Tap the room name to switch rooms (or open the map).
- The **lights button** at the top switches the room's lights.
- A tile's switch turns it on and off; its roller sets brightness, position,
  speed or temperature; the rest of the tile opens Home Assistant's controls.
- Tap the weather tile for the hours and days ahead, and a calendar tile for
  the week.
- On the map, tap a marker to switch it; long-press it for its tile.
- The **Photos** button (beside the map's) shows the room's photos: tap a
  marker on a lamp to switch it, swipe for the next photo, and tap a photo
  link to step into the next room.
- A lock set up to need a PIN asks for it - to lock, to unlock or both,
  depending on the lock's settings.
- A tile that says **Disabled** is disabled in Home Assistant. One that
  says **Needs input** is a script that asks for something first, so one
  tap can't run it. One that says **Unavailable** or **Not found** has
  lost its device in Home Assistant. A stopwatch on a tile means a tap is
  still on its way.
- The **?** button explains the screen you're on.

## Make it yours

Everything is in the settings menu (the gear):

- **Tile editor** - choose what each tile shows, and move tiles around. A
  **Calendar tile** shows up to six of your calendars.
- **Rooms** - show, hide and order rooms, and set what each lights button
  switches.
- **Short names** - everything Room Tiles lists, with the names tiles and
  the map show. It lists only what's in a room Room Tiles includes (see
  **Rooms**). Something with no area in Home Assistant, or in a hidden
  room, is listed once it's on a tile - the Tile editor (dashboard or
  panel) can place it. A device, scene or script new in one of those rooms
  joins by itself. Renaming something in Home Assistant gives it a
  new short name.
- **Appliances** - set up the washers, dryers, dishwashers, pools and robot
  vacuums Room Tiles found. Something wrong with one? Its **Report a
  problem** sends what went wrong with a recent cycle, pump run or clean,
  or records the next one; a beta one also has **Report how this model works** -
  you check everything before it goes to GitHub.
- **Map editor** - draw your home: walls, rooms, doors, windows, a yard - or
  trace a photo of your floor plan.
- **Layer editor** - place markers on the map.
- **Photo editor** - add photos of your rooms (or take them with a phone's or
  tablet's camera), then place markers on what's
  in them and links to other photos. A **Photo tile** puts a photo on a
  room's board.
- **Panels** - your ESP32 panels and their updates (see below).
- **Send feedback** - report a bug, suggest an idea or ask a question (see
  below).
- **Back up and restore** - save a copy of your setup with its photos, or
  load a copy to replace your setup (administrators).
- **Theme** - pick one, or add your own: put a theme's folder in
  `/config/room_tiles_themes/` ([how themes work](docs/THEMES.md)).
- **When idle** - for a tablet that's always on: after **Go idle after**
  with no touch, show a clock (digital, analog or the theme's), keep the
  tiles up dimmed, or turn the screen off - as on a panel (see Panel
  settings). Off unless you turn it on; each browser's own.

Editing is best on a tablet or computer; each editor's **Help** (?) shows how.

To start a map over from your rooms, run the action **Room Tiles: Make new
starter maps** (Developer tools › Actions; administrators). Each map is
backed up first: Map settings › **Backups** › **Before new starter maps** ›
**Restore** brings your drawing back.

### Room lights

Each room's **lights button** (at the top, on the dashboard and on touch
panels) switches that room's lights together. Choose them on the
dashboard: settings menu › **Rooms** › **Room lights…** beside the room:

- **All lights in this room, except the unticked ones** (the default) -
  every light Home Assistant has in that room's area. Room Tiles makes a light that
  switches them together, "<Area> Area Lights (Room Tiles)"; untick any to
  leave it out.
- **Just one (e.g. a light group)** - your own light or group instead.
- **None** - no lights button for this room.

Room lights are set on the dashboard only. ESP32 panels use what's set
there - for their lights button, and for **Screen off when the following
room lights are off** (see Panel settings).

### A vacuum from an NFC tag

Send a robot vacuum to a room with an NFC tag - for a vacuum that cleans
chosen rooms. Open its settings (settings menu › **Appliances** › the
vacuum's pencil) › **NFC tags** › **NFC tag** › **Set up**: this adds Room
Tiles' tag blueprint to Home Assistant. Make an automation from it: the tag
(its ID from Settings › Tags), the vacuum and the room. Scanning the tag
adds the room to the vacuum's queue and starts it.

Once the blueprint is in Home Assistant, the button says **Add a tag**: it
opens Home Assistant's blueprint list - pick "Room Tiles: an NFC tag
vacuums a room" there for each new tag.

**On iPhone**, a scan first shows a notification to open Home Assistant. To
skip it, add a Shortcuts automation for each tag: **NFC** › the tag, with
**Automation** on and **Notify** off, then the Home Assistant app's **Fire
event** action with the event name `tag_scanned` and
`{"tag_id": "<the tag's ID>"}`. The same action in any shortcut (on the Home
Screen, or with Siri) sends the vacuum without a tag.

<img src="docs/images/iphone-nfc-shortcut.png" width="300" alt="A Shortcuts automation: when the tag is scanned, Fire event tag_scanned with the tag's ID">

The blueprint is a plain Home Assistant automation - change it or make
more in Settings › Automations & scenes.

### Feedback and reports

- **Send feedback** (settings menu) - report a bug, suggest an idea or ask
  a question. For a bug, say where it happened: this dashboard, a touch
  panel or somewhere else. A problem with an appliance, pool or vacuum goes
  to its own **Report a problem**, which can send what it did.
- **Report a problem** (Appliances, on each appliance's, pool's and
  vacuum's card) - say what went wrong and when: a recent cycle, pump run
  or clean, or for a pool the last 6 or 24 hours. Or choose **Record the
  next cycle**: Home Assistant records it, and lets you know when it's
  ready to send.
- **Report how this model works** (Appliances, on a card marked "Beta") - for a
  model, or a pool setup, not confirmed yet: how it went, which features
  work, and a recent cycle's data. That's how a beta model gets confirmed.
- **Unknown states** - when an appliance shows a state Room Tiles doesn't
  know, its card asks what it means; **Also tell Room Tiles** sends your
  answer so the next release knows it.

A bug report adds what helps find it: on this dashboard, your browser and
Room Tiles' recent errors on the page; on an ESP32 panel, its model,
firmware, memory and recent restarts. A bug or a question can also
**include device data**: choose the devices involved, and the report adds
what your smart home says about each (its state, settings and model).

Everything goes to Room Tiles as a public GitHub issue, posted from your
own GitHub account, and you see exactly what it holds first. Reports never
hold names, addresses, serial numbers or times of day - only the words you
write, as you wrote them (anything in them that looks personal is pointed
out, so you can remove it).

You need a GitHub account (it's free). **Open GitHub** opens a new issue
with the report in it - or, for a long report, copies the report for you
to paste into the issue (a very long one is saved as a file to attach).
Then review the issue and press **Submit**.

Writing an issue on GitHub yourself? Home Assistant's **Download
diagnostics** (Settings › Devices & services › Room Tiles › ⋮) gives a file
to attach: how Room Tiles is set up - versions, tile kinds, panels,
appliance presets - with no names or entity ids.

### Panel or dashboard?

Everyday use works on both: switching rooms, tiles (the weather and
calendars too), the lights button, the map and room photos. Some things live in only one place
(every screen and smart home side by side: [docs/FEATURES.md](docs/FEATURES.md)):

**Only on the dashboard** (phone, tablet or computer):
- Map editor and Layer editor (and each map's **Backups**, in Map settings)
- Photo editor - adding room photos, their markers and links
- Rooms (with each room's **Room lights**) and Short names
- Appliances - setting up washers, dryers, dishwashers, pools and vacuums,
  and **Report a problem** with one
- A vacuum's **NFC tags** (in its settings)
- ESP32 Panels - your panels' updates, and **Update panels automatically**
- Send feedback
- Back up and restore (administrators)
- **Add a theme from a link** (under Theme; administrators)
- Animations, full screen, and **Turn the tiles in portrait** - on a phone
  held upright, a room's tiles in two or three columns, scrolling down (on
  unless you switch it off; each browser's own)
- **Tips** - short notes that point at buttons the first time a screen
  opens (on unless you switch them off; Settings can show them again; each
  browser's own)
- **Remember on this device** for a lock's PIN, and **Saved lock PINs** ›
  **Forget** in Settings (each browser's own; not on a page opened over
  plain http)

**Only on a panel** (each panel's own):
- Screen brightness and the 24-hour clock (the dashboard follows Home
  Assistant's time format)
- Change Wi-Fi and Restart panel

**On both:** the Tile editor (on a panel: the room it shows), Theme,
Language and **When idle** - each device keeps its own choice.

**In Home Assistant**, on a panel's device page: its update (Settings ›
Updates), its Wi-Fi chip's version, and **Factory Reset**.

Nothing Room Tiles creates is shown to Alexa, Google Assistant or Assist
unless you expose it yourself.

### Undo a removal

Removing Room Tiles keeps a copy of your setup in the `room_tiles_backups`
folder (in Home Assistant's config folder). To bring it back, add Room
Tiles again, then run the **Room Tiles: Import data** action (Developer
tools › Actions) with the copy's name, like
`room_tiles_backups/removed-20261115-201337.json`.

## Languages

Room Tiles follows Home Assistant's language: English, Deutsch, Español
(España and Latinoamérica), Français, Italiano, Nederlands and Português
(Portugal and Brasil). A panel can have its own
(its settings › **Language**). The translations are drafts - corrections are
very welcome: see [CONTRIBUTING.md](CONTRIBUTING.md).

## ESP32 panels

ESP32 touch panels running Room Tiles' own firmware, showing the same
boards and maps, are part of this project (boards: [docs/SUPPORTED.md](docs/SUPPORTED.md)). Mount one on a
wall or stand it on a desk: 3D-printable desk stands for the 7" and 10.1"
are in [hardware/desk-stand](hardware/desk-stand/README.md).
A tablet or any other screen with a web browser doesn't need this: it runs
the dashboard.
### Install the firmware

First install Room Tiles in Home Assistant (see [Install](#install)) - a
panel needs it to finish setting up.

1. Plug the panel into your computer with a USB-C cable (a data cable,
   not a charge-only one).
2. In **Chrome or Edge** on that computer, open the
   [install page](https://rustyk0-byte.github.io/room-tiles/install/).
3. Pick your panel - its size, and the board version printed on its back
   ("V1.2") - and press **Install**. Choose the panel's port when the browser
   asks, and let it finish (a few minutes). It erases what the panel ran
   before.
4. If the page then offers to connect the panel to Wi-Fi, you can do it
   right there (else the panel helps you - see below). On the round panel
   the page first says the USB port has changed: select the port again to
   continue, or just close the page.

Then unplug it, and power it where it will live.

> **The panel's Wi-Fi chip gets updated too.** The CrowPanel Advanced
> boards (not the round one) have a separate Wi-Fi chip (an ESP32-C6) with its own firmware, and it has to
> match the panel's firmware. Room Tiles' panel firmware carries the
> matching Wi-Fi chip firmware and installs it when the chip has an older
> version: on a new panel's first start, and after a panel update that
> brings a newer one. This replaces the Wi-Fi chip firmware the board came
> with, and it can't be skipped - the panel's Wi-Fi needs the matching
> version. It never installs an older version, and tries each version only
> once. The chip's version is on the panel's device page in Home Assistant.
> If you later put other firmware on the panel, that firmware may need its
> own Wi-Fi chip version.

### Pick its language

The first time a panel starts, it asks for its language. Tap yours. It's
the panel's language from then on; you can change it later in its settings.

Right after, a new panel may update its own Wi-Fi chip (see the note
above) - "Updating the Wi-Fi chip…" for about a minute, then it restarts by
itself. Leave it plugged in.

### Connect a panel to Wi-Fi

Then, with no Wi-Fi yet, the 7" and 10.1" panels list the Wi-Fi networks
nearby: tap yours, type its password on the screen and tap **Connect**.

Or use your phone - on any panel, the round one too. The screen shows the
name of the panel's own Wi-Fi network, such as `room-tiles-a1b2c3`:

1. On your phone, open the Wi-Fi settings and join that network.
2. Stay on the Wi-Fi settings screen for a little while - your phone opens
   the panel's Wi-Fi page by itself. (If it doesn't, open your browser and go
   to `http://192.168.4.1`.) Pick your home Wi-Fi and enter its password.
3. The panel joins your Wi-Fi, and your phone goes back to its usual network.

### Add the panel to Home Assistant

Once it's on your Wi-Fi, the panel says **Add this panel in Home
Assistant**, with its name, such as **Room Tiles Panel a1b2c3**:

> **Did this board run ESPHome before (your own firmware, or Elecrow's)?**
> Delete its old device in Home Assistant first: Settings › Devices &
> services › **ESPHome** › the old device › ⋮ › **Delete**. Then unplug the
> panel and plug it back in. Otherwise Home Assistant recognizes the board
> and offers **Reconfigure** for the old device instead of **Add** - and
> Room Tiles can't finish setting it up (the panel stays on "Connecting to
> Home Assistant…"). If that already happened: delete the device, unplug
> the panel, plug it back in, and choose **Add**.

1. Make sure the Room Tiles integration is installed and set up (above).
2. In Home Assistant, go to Settings › **Devices & services**. The panel
   shows up under **Discovered** with that name.
3. Select **Add** (never Reconfigure) and confirm.

A minute later the panel has its look and wording. If its device has no
area in Home Assistant, the panel asks which room to show.

### Panel settings

Tap the gear on the panel:

- **Screen brightness**, and **Go idle after** - how long untouched before
  it goes idle (1 minute on a new panel; **Never** keeps it bright - an
  automatic update then waits for 10 minutes untouched, see Updates).
- **When idle** - the screen goes off, shows a clock (digital, analog or
  the theme's), or stays up as it is (**Tiles**: the tiles, the map or a
  photo), at its own **Brightness** (a new panel: the digital clock,
  dimmed). **Animations keep tiles visible**
  keeps the tiles up, dimmed, while something on them is moving - a running
  washer, say. **Screen off when the following room lights are off**
  turns the screen off instead while the room the panel is in is dark -
  the area of the panel's device in Home Assistant (set on its device
  page), whichever room it's showing - by that room's lights as set on the
  dashboard (see Room lights). The clock comes back when they're turned
  on. Under the switch, the panel names that room.
- **24-hour clock** - for the clock in the top bar and the digital idle
  clock.
- **Theme**, **Language**, **Tile editor** (this room's tiles, right on the
  panel), **Change Wi-Fi** and **Restart panel**.

To show another room, tap the room's name at the top left.

To start a panel over as new (to give it away, or set it up again): on its
device page in Home Assistant, turn on **Factory Reset** and press it. It
forgets its Wi-Fi, its settings and its place in Home Assistant, then starts
like a new panel - remove the device from Home Assistant before adding it
again.

### Updates

Panels update themselves when you update Room Tiles - this is the
dashboard's **Update panels automatically** (gear › **ESP32 Panels**), on unless
you turn it off. Each panel waits until nobody's using it:
- it goes idle (its screen off, or its clock or dimmed tiles showing) - the
  update starts then;
- set to never go idle (**Go idle after: Never**), it waits for 10 minutes
  with no touch (and, on the round panel, no turn of the knob) - each use
  starts the 10 minutes over.

Until then, the ESP32 Panels page shows **Updates when nobody's using it** beside
the panel.

Then it shows "Downloading the update…" and "Installing the update…",
restarts (a minute or two) and comes back to its board. Once it has
started, a touch doesn't stop it. A panel whose screen is off when its
update starts (its idle setting, or the room's lights off) stays dark.

While Home Assistant restarts (after updating Room Tiles, say), an idle
panel showing a clock shows "Connecting to Home Assistant…", dimmed, and
is back on its clock once Home Assistant is - or lights up for its own
update. Other idle panels stay dark until then. If Home
Assistant is still away after 10 minutes, the screen goes dark until it's
back.

To update a panel now, while it's in use, press **Install** - on the
ESP32 Panels page, or on its card under Settings › **Updates** - it starts right
away. With automatic updates turned off, a panel waits for that
**Install**. The card is **Room Tiles firmware**, with the Room Tiles
version it brings, like 0.1.18. (A panel too old to work with your Room
Tiles at all updates right away.)

An update can bring a newer Wi-Fi chip firmware too (see the note under
ESP32 panels): after restarting, the panel shows "Updating the Wi-Fi chip…"
for about a minute and restarts once more. Leave it plugged in.

### Changing Wi-Fi

- **Wi-Fi down for a while** (a router restarting, an outage): just wait;
  the panel goes back to normal once your Wi-Fi is back. (A set-up panel
  never opens a network of its own then: nobody near can change its Wi-Fi.)
- **New router or password:** after a minute and a half without its network,
  the panel shows a **Change Wi-Fi** button - pick the new network (the
  round panel: tap it twice, then set it up with your phone as above).
- **Another network:** on the panel, gear › **Change Wi-Fi**. The 7" and
  10.1" list the networks to pick from - the one it's on stays until the new
  one works, so a mistyped password never strands it. (Or **Set up with your
  phone instead**; the round panel: its network is forgotten, then set it up
  with your phone as above.)
- **Stuck on "Connecting to Home Assistant…"** (the wrong network, like a
  guest one): the same **Change Wi-Fi** button appears after a minute and a
  half. (Not added to Home Assistant yet? Do that first.)

## Support

Questions or problems: email [room-tiles-support@googlegroups.com](mailto:room-tiles-support@googlegroups.com), or
[open an issue](https://github.com/rustyk0-byte/room-tiles/issues). To test the Android app, see
[Android app (testing)](#android-app-testing).

### Help cover its costs

Room Tiles is free. If you'd like to help cover its development costs:
[GitHub Sponsors](https://github.com/sponsors/rustyk0-byte) or
[Ko-fi](https://ko-fi.com/roomtiles). GitHub sponsors at $5
a month get their bug reports and ideas looked at first; fixes and features
still go to everyone in the next release.

## License

Apache License 2.0 ([LICENSE](LICENSE)). The panel firmware images are
built with ESPHome and are GPLv3 as a whole; see [NOTICE](NOTICE). The
Room Tiles name and logo aren't covered by the license.
