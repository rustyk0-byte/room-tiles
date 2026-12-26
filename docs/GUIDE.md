# Room Tiles user guide

How to use Room Tiles and make it yours, and how to set up ESP32 touch
panels. New here? Start with the [README](../README.md).

## Install and update

Install Room Tiles from your Home Assistant's Marketplace - see
[Install](../README.md#install). You need Home Assistant **2026.11** or
newer, with your devices, scenes and scripts in Home Assistant **areas** -
Room Tiles works room by room and lists only what's in the rooms it
includes.

Updates show under Settings › **Updates**, like Home Assistant's own; the
ESP32 panels' firmware comes with them. A new version can take a day or
two to show up.

(Or download `room_tiles.zip` from a release, unzip it into
`config/custom_components/room_tiles`, and restart.)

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
  Temperatures follow your home's unit (Home Assistant's unit system):
  Fahrenheit in whole degrees, Celsius in half degrees where the thermostat
  takes them.
- Tap the weather tile for the hours and days ahead, and a calendar tile for
  the week. The **Home weather** tile shows your home's forecast, with the
  temperature from a sensor outside if you pick one (Weather and calendars).
- A music tile shows what a speaker is playing, with play / pause and skip;
  tap the rest of the tile for the volume and the whole title. If a speaker is
  in the list more than once, each line says where it comes from - Music
  Assistant's is usually the best one to pick.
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
  **Calendar tile** shows up to six of your calendars; a new one starts with
  the Home calendars (Weather and calendars).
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
- **Weather and calendars** - **Home weather**: which forecast it uses and,
  for a truer temperature, a temperature sensor outside. Home weather is
  what the idle page shows on every panel and dashboard, and what the Home
  weather tile shows. **Home calendars**: the calendars the idle page shows,
  and the ones a new Calendar tile starts with. **Times only**
  shows "Busy" for each event instead of its name. With no weather in Home
  Assistant yet, it says so and an admin can add it from here.
- **Panels** - your ESP32 panels and their updates (see below).
- **Send feedback** - report a bug, suggest an idea or ask a question (see
  below).
- **Back up and restore** - save a copy of your setup with its photos, or
  load a copy to replace your setup (administrators).
- **Theme** - pick one, or add your own: put a theme's folder in
  `/config/room_tiles_themes/` ([how themes work](THEMES.md)).
- **When idle** - for a tablet that's always on, the same choices as on a
  panel (see Panel settings), plus **Show now** to see it at once. Off
  unless you turn it on; each browser's own.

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

### A thermostat's time left

While it heats or cools, a thermostat's tile shows about how long it needs to
reach the temperature you set (**Cooling ~20m**). Room Tiles learns this from
the thermostat's earlier runs - the ones Home Assistant's history still has,
then every new one. Runs in about the same weather count first: pick a
sensor outside for **Home weather** (Weather and calendars) for the best
match.

A time shows when a run starts 2 °F (1 °C) or more away from the set
temperature, once there are three earlier runs like that.

### The vacuum's room queue

A tap on a vacuum's tile opens its room queue on the map. Tap the rooms to
add them: the vacuum cleans them one at a time, in order. **Cleaning**
chooses how: **Vacuum**, **Mop**, **Vacuum and mop**, or **Vacuum, then
mop** - every room vacuumed first, then mopped. Only the vacuum's own
choices are shown. A vacuum without a "vacuum, then mop" mode of its own
goes over the rooms twice, and the mopping starts once it is back at its
dock.

Once the queue has cleaned a room, it knows about how long that room takes:
the vacuum's tile and the queue show the time left for the room being
cleaned (**~12m**), each waiting room's time, and when the whole queue
should be done. Each room is timed for each **Cleaning** choice; a cleaning
with a problem, skipped or stopped isn't counted.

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

<img src="images/iphone-nfc-shortcut.png" width="300" alt="A Shortcuts automation: when the tag is scanned, Fire event tag_scanned with the tag's ID">

The blueprint is a plain Home Assistant automation - change it or make
more in Settings › Automations & scenes.

### Feedback and reports

- **Send feedback** (settings menu) - report a bug, suggest an idea or ask
  a question. For a bug, say where it happened: this dashboard, a touch
  panel, an appliance, pool or vacuum, or somewhere else. An appliance, pool
  or vacuum goes on to its own **Report a problem**, which can send what it
  did.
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
  answer so the next release knows it. **Report all my answers** (at the
  end of the set-up list, once you've answered one) sends every answer you
  gave, in one report.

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

You need a GitHub account (it's free). **Review and send** shows the report:
**Copy and open GitHub** copies it and opens a new issue - paste the report into
the issue, review it and press **Submit**. (A very long report is saved as
a file to attach instead.)

Writing an issue on GitHub yourself? Home Assistant's **Download
diagnostics** (Settings › Devices & services › Room Tiles › ⋮) gives a file
to attach: how Room Tiles is set up - versions, tile kinds, panels,
appliance presets - with no names or entity ids.

### Panel or dashboard?

Everyday use works on both: switching rooms, tiles (the weather and
calendars too), the lights button, the map, room photos and the vacuum's
room queue (with its **Cleaning** choice). Some things live in only one place
(every screen and smart home side by side: [docs/FEATURES.md](FEATURES.md)):

**Only on the dashboard** (phone, tablet or computer):
- Music tiles (a panel shows only the tile's name)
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
Language and **When idle** (Home weather and the calendar beside the clock:
not on the round panel) - each device keeps its own choice. Home weather and
the idle page's calendars (**Weather and calendars**) are picked on the
dashboard and shared by every device.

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
very welcome: see [CONTRIBUTING.md](../CONTRIBUTING.md).

## ESP32 panels

ESP32 touch panels running Room Tiles' own firmware, showing the same
boards and maps, are part of this project (boards: [docs/SUPPORTED.md](SUPPORTED.md)). Mount one on a
wall or stand it on a desk: 3D-printable desk stands for the 7" and 10.1"
are in [hardware/desk-stand](../hardware/desk-stand/README.md).
A tablet or any other screen with a web browser doesn't need this: it runs
the dashboard.
### Install the firmware

First install Room Tiles in Home Assistant (see [Install](../README.md#install)) - a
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

- **Screen brightness**.
- **When idle** - its own page (the menu row shows what it does, "Clock
  after 60 s"). Settings that don't apply right now are dimmed:
  - **When**: **Go idle after** - how long untouched before it goes idle
    (1 minute on a new panel; **Never** keeps it bright - an automatic
    update then waits for 10 minutes untouched, see Updates). **Show now**
    goes idle at once, to see how it looks (even with the room's lights
    off or an appliance tile animating); a touch brings back the When
    idle settings.
  - **Show**: **Screen off**, **Tiles, dimmed** (the tiles, the map or a
    photo, as they are) or a **Clock** (a new panel: the clock).
  - **Clock**: its **Face** (digital, analog or the theme's), **Second
    hand**, the **Weather** (off, **On the clock**: the weather and the
    temperature on it, or **Beside** it: the weather now, the next hours
    with any chance of rain or snow, and days) and the **Calendar**
    (**Beside** it: the rest of today, then tomorrow). With something
    beside it, **Clock size** **Small** puts the time and date on one line
    at the top, the weather and calendar under it (a small clock is always
    digital). Putting both the weather and the calendar beside it picks
    **Small**; **Big** can be picked again.
  - **Screen**: **Brightness when idle**, **Running appliances keep the
    tiles up** (dimmed, while something on them is moving - a running
    washer, say) and **Screen off while the room's lights are off**: the
    screen off instead while the room the panel is in is dark - the area
    of the panel's device in Home Assistant (set on its device page),
    whichever room it's showing - by that room's lights as set on the
    dashboard (see Room lights). The clock comes back when they're turned
    on. Under the switch, the panel names that room.
  - The weather it shows is Home weather and the calendars are the whole
    home's, picked on the dashboard (menu › **Weather and calendars**); the
    page names them.
  - The round panel has Show and the clock's face and second hand - no
    weather or calendar beside its clock.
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
version it brings, like 0.2.3. (A panel too old to work with your Room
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
