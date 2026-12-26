# What works where

Room Tiles works with more than one smart home, and on more than one kind of
screen. This page lists what works with each, and what's different. For
brands and models (appliances, pools, vacuums, panels), see
[SUPPORTED.md](SUPPORTED.md).

| Mark | Meaning |
|---|---|
| ✓ | works |
| ~ | works partly (see the note) |
| ✗ | not available |
| - | not on this kind of screen |

**Keeping this page current:** every change to a feature, a tile or a smart
home's support updates this page in the same commit.

## By smart home

- **Home Assistant:** the Room Tiles integration. Its dashboard (in Home
  Assistant's own page, or the Android app), and the ESP32 panels.
- **Google Home:** the Android app (in testing), with no Home Assistant
  needed. Android with Google Play only, not Go edition (see
  [SUPPORTED.md](SUPPORTED.md#android-phones-and-tablets-room-tiles-app)).
- **Apple Home:** planned, for an iPhone and iPad app.

### Tiles

| | Home Assistant | Google Home | Notes |
|---|---|---|---|
| Lights (color, dimmable, on/off) | ✓ | ✓ | |
| Switches and plugs | ✓ | ✓ | |
| Fans | ✓ | ✓ | |
| Blinds and shades | ✓ | ✓ | Home Assistant: garage doors too. |
| Locks | ✓ | ✓ | Home Assistant: a lock set up to need a PIN asks for it to lock, to unlock or both. Google Home: a lock that needs Google's PIN asks for it to unlock. |
| Thermostats | ✓ | ✓ | °F or °C: Home Assistant's unit system; Google Home: the phone's region. |
| Thermostats: the time left to the set temperature | ✓ | ✗ | Google Home doesn't tell apps when a thermostat is heating or cooling. |
| Scenes | ✓ | ✗ | Google doesn't give apps the scenes other services share with Google Home. |
| Scripts and routines | ✓ | ✗ | Home Assistant's scripts. Google lets an app run only the routines that app made. |
| Weather | ✓ | ✗ | Google Home doesn't share the weather with apps. |
| Home weather | ✓ | ✗ | The home's forecast, with the temperature from a sensor outside if one is picked (Weather and calendars). |
| Music | ✓ | ✗ | Any media player; best with Music Assistant's. |
| Calendar | ✓ | ~ | Google Home: the date, the day's holidays (for the phone's region), the moon and the events of the calendars on the device (Google, Samsung, Outlook... - any account the device keeps a calendar for, once calendar access is allowed). No sunrise, sunset or tides: the app doesn't use a location. |
| Photo tile, Map tile | ✓ | ✓ | |

### Appliances, pools and vacuums

| | Home Assistant | Google Home | Notes |
|---|---|---|---|
| Washers, dryers, dishwashers | ✓ | ~ | Google Home: what the appliance reports now - running, its status and the time left. Not: **Done** until it's emptied, **Waiting for the dryer**, or appliances on smart plugs (these need Home Assistant running all the time). |
| Report a problem, Report how this model works | ✓ | ✗ | They go through Home Assistant. |
| Pools and spas | ✓ | ✗ | Google Home has no pool devices. |
| Robot vacuums and the room queue | ✓ | ~ | Google Home: the queue moves on while the app runs on one of the home's devices; a notification shows while a queue runs. |
| A vacuum from an NFC tag | ✓ | ✗ | Home Assistant's blueprints. |

### Rooms, maps and photos

| | Home Assistant | Google Home | Notes |
|---|---|---|---|
| Rooms | ✓ | ✓ | Home Assistant's areas, or Google Home's rooms. |
| Room lights button | ✓ | ✓ | |
| Short names | ✓ | ✓ | Google Home: names only (no entity ids). |
| Map, Map editor, Layer editor | ✓ | ✓ | |
| Room photos, Photo editor | ✓ | ✓ | |

### Your setup

| | Home Assistant | Google Home | Notes |
|---|---|---|---|
| Where your setup is kept | in Home Assistant | on the device | Home Assistant: every screen shares it. Google Home: share it between devices with **Sync** (Google Drive, one Google account) or **Back up and restore**. |
| Back up and restore | ✓ | ✓ | Home Assistant: administrators. |
| Themes | ✓ | ✓ | |
| Add a theme from a link | ✓ | ✗ | It's saved in Home Assistant's config folder. |
| ESP32 panels | ✓ | ✗ | Panels need Home Assistant. |
| Send feedback | ✓ | ✓ | |

## By app and screen

| | Dashboard in Home Assistant | Android app | ESP32 panels (7", 9", 10.1") | Round panel (2.1") |
|---|---|---|---|---|
| Smart homes | Home Assistant | Home Assistant, Google Home | Home Assistant | Home Assistant |
| A room's tiles | ✓ | ✓ | ✓ | ~ one strip: turn the knob |
| Weather forecast, the calendar's week | ✓ | ✓ | ✓ | ✓ as a page |
| Music tile: what's playing, play, skip and volume | ✓ | ✓ in Home Assistant homes | ✗ (its name) | ✗ (its name) |
| Map, room photos | ✓ | ✓ | ✓ | ✗ |
| Robot vacuum's room queue | ✓ | ✓ | ✓ | ✗ |
| The queue's cleaning choice (vacuum, mop, both, vacuum then mop) | ✓ | ✓ | ✓ | ✗ |
| The queue's time estimates (the room being cleaned, each room, the whole queue) | ✓ | ✓ | ✓ the room's and the whole queue's | ✓ the room's, on the tile |
| Home Assistant's controls (a tap on a tile's body) | ✓ | ✗ | - | - |
| Tile editor | ✓ | ✓ | ✓ the room it shows | ✗ (edit its tiles on the dashboard) |
| Map, Layer and Photo editors; Rooms; Short names; Appliances | ✓ | ✓ | ✗ | ✗ |
| Theme, Language, When idle | ✓ | ✓ | ✓ | ✓ |
| The idle page: weather on or beside the clock | ✓ | ✓ in Home Assistant homes | ✓ | ✗ |
| The idle page: calendar beside the clock | ✓ | ✓ | ✓ | ✗ |
| Weather and calendars: Home weather's forecast and sensor outside, Home calendars: the idle page's, and new Calendar tiles start with them (for the whole home) | ✓ | ✓ | ✗ (shown) | ✗ |
| Screen brightness, 24-hour clock, Change Wi-Fi, Restart | - | - | ✓ | ✓ |
| Keep the screen on | - | ✓ | - | - |
| The device's own calendars on calendar tiles | - | ✓ in Google homes | - | - |
| Several homes | ✗ | ✓ | ✗ | ✗ |
| Tips | ✓ | ✓ | ✗ | ✗ |

More on the panels and the dashboard: the user guide's
[Panel or dashboard?](GUIDE.md#panel-or-dashboard).
