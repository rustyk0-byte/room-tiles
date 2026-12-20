# Room Tiles

**Every room, one tap away** - a smart home dashboard for Home Assistant,
with an interactive floorplan, tap-to-control room photos and ESP32 touch
panels.

**[Website and demo](https://rustyk0-byte.github.io/room-tiles/)** ·
[Gallery](https://rustyk0-byte.github.io/room-tiles/gallery/) ·
[Guide](https://github.com/rustyk0-byte/room-tiles/blob/main/docs/GUIDE.md)

Room Tiles gives each room a board of big, easy-to-tap tiles. Switch a
light, open the blinds or lock the door with one tap, and see at a glance
what's on - on a phone, a tablet, a computer or a touch panel on the wall.

<img src="tools/site/img/hero.png" width="100%" alt="The Living Room's board: tiles for the lamps, the calendar, the thermostat, the ceiling fan, the blinds, the front door, the fireplace, the robot vacuum and a room photo">

> **Early days (0.x):** it works and it's changing fast - feedback is very
> welcome.

## What you get

- **Room-by-room tiles** - lights, fans, blinds, locks, thermostats,
  the weather and your calendars, plus live tiles for your washer, dryer,
  dishwasher, pool and robot vacuum.
- **Interactive floorplan** - draw your floor plan once (or trace a
  picture of it), then tap anything on it.
- **Interactive room photos** - tap the lamp in a photo of your room to switch it, or
  a doorway to step into the next room.
- **Robot vacuum room queue** - tap the rooms you want cleaned, in the
  order you want, and the vacuum cleans them one after another.
- **ESP32 wall and desk touch panels** - ready-made ESPHome-based firmware
  turns a touch panel into a control for its room.
- **Themes and languages** - pick a look, and use it in seven languages.

<img src="tools/site/img/panel/map.png" width="49%" alt="The floorplan of the main floor: six rooms, a light marker in each, and a link upstairs"> <img src="tools/site/img/photo.jpg" width="49%" alt="A living room photo with a marker on each lamp, the fan, the blinds and the thermostat">

**Try it first:** the [demo](https://rustyk0-byte.github.io/room-tiles/)
runs right in your browser.

<a name="home-assistant"></a><a name="get-room-tiles"></a><a name="what-you-need"></a><a name="set-up"></a>

## Install

[![Open Room Tiles in your Home Assistant's Marketplace.](https://my.home-assistant.io/badges/marketplace_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=rustyk0-byte&repository=room-tiles&category=integration)

1. Press the button above - or in Home Assistant, open **Settings ›
   Marketplace** and search for **Room Tiles**.
2. Install it, then restart Home Assistant.
3. Go to **Settings › Devices & services › Add integration › Room Tiles**
   and pick your rooms. Room Tiles is now in the sidebar.

You need Home Assistant 2026.11 or newer, with your devices in rooms
(Home Assistant's areas). Updates show up in **Settings › Updates**.

## Learn more

<a name="using-it"></a><a name="make-it-yours"></a><a name="room-lights"></a><a name="a-vacuum-from-an-nfc-tag"></a><a name="panel-or-dashboard"></a><a name="undo-a-removal"></a><a name="languages"></a><a name="esp32-panels"></a><a name="install-the-firmware"></a><a name="pick-its-language"></a><a name="connect-a-panel-to-wi-fi"></a><a name="add-the-panel-to-home-assistant"></a><a name="panel-settings"></a><a name="updates"></a><a name="changing-wi-fi"></a>

- [User guide](docs/GUIDE.md) - everyday use, the editors, room lights,
  and what's on the dashboard and on a panel
- [ESP32 touch panels](docs/GUIDE.md#esp32-panels) - install, Wi-Fi,
  settings and updates
- [Supported devices](docs/SUPPORTED.md) · [What works where](docs/FEATURES.md)
- For contributors: [design](docs/DESIGN.md) · [UI](docs/UI.md)

## Android app (testing)

An Android app for Home Assistant and Google Home is in testing. To try
it, email
[room-tiles-support@googlegroups.com](mailto:room-tiles-support@googlegroups.com).

<a name="feedback-and-reports"></a>

## Support

Found a bug or have an idea? In Room Tiles, open the settings menu ›
**Send feedback** ([how it works](docs/GUIDE.md#feedback-and-reports)).
Or email
[room-tiles-support@googlegroups.com](mailto:room-tiles-support@googlegroups.com),
or [open an issue](https://github.com/rustyk0-byte/room-tiles/issues).

### Help cover its costs

Room Tiles is free. To help cover its costs:
[GitHub Sponsors](https://github.com/sponsors/rustyk0-byte) or
[Ko-fi](https://ko-fi.com/roomtiles). Sponsors at $5 a month get their
bug reports and ideas looked at first.

## License

Apache License 2.0 ([LICENSE](LICENSE)). The panel firmware images are
GPLv3 as a whole; see [NOTICE](NOTICE). The Room Tiles name and logo aren't
covered by the license.
