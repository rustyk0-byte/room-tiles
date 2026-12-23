// Room Tiles panel: the calendar tile, its week and the choice of its
// calendars. What it shows comes from Room Tiles' own sensors (custom_
// components/room_tiles/calendar_tile.py works the texts out once, for the
// panels and the dashboard alike):
//   sensor.room_tiles_calendar
//     days:  "2026-12-16,3,christmas+...,07:02,17:31;..." - today and the
//            next 7: the date, the moon (MOONS index), the holidays (name
//            keys, "+" between), sunrise and sunset ("" unknown)
//     tides: "H,2026-12-16T12:44;L,..." - the next tides (H high, L low)
//   sensor.room_tiles_calendar_<calendar> (one per calendar on a tile)
//     events: "start|end|name;..." - all-day ones dated ("2026-12-16", the
//             end the day after), others with their time ("2026-12-16T15:00"),
//             all in the home's time zone
// Times are compared as the home's wall-clock text ("2026-12-16T15:00").
// MIRRORED: frontend/src/calendar.ts - a change here must be made there too.

#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <ctime>
#include <string>
#include <vector>

#include "board.h"
#include "drag_bar.h"
#include "room_tiles.h"

namespace esphome::room_tiles {

static const char *const DAYS_SENSOR = "sensor.room_tiles_calendar";
static const int MAX_TILE_CALENDARS = 6;  // (const.py MAX_TILE_CALENDARS)

// MIRRORED: frontend/src/theme.ts CALENDAR_COLORS - a change here must be made there too.
static const uint32_t CALENDAR_COLORS[] = {0x4FA6F5, 0xE6483C, 0x4CAF50, 0xFF9800, 0xAB47BC, 0x26A69A};
static uint32_t cal_color(int i) { return CALENDAR_COLORS[i % 6]; }

// MIRRORED: frontend/src/calendar.ts EXTRA_ROWS - a change here must be made there too.
static const int EXTRA_ROWS = 3;

// The moon's 8 phases (calendar_tile.py MOON_PHASES order): their pictures
// (5x2 tile and the week's rows, 6x3 tile) and words. (The words' keys are written
// out whole: the panel's string pack carries only the keys its source names.)
struct MoonPhase {
  AssetId big, small;
  const char *word;
};
static const MoonPhase MOONS[8] = {
    {IMG_MOON_NEW_MOON, IMG_MOON_NEW_MOON_S, "moon.new_moon"},
    {IMG_MOON_WAXING_CRESCENT, IMG_MOON_WAXING_CRESCENT_S, "moon.waxing_crescent"},
    {IMG_MOON_FIRST_QUARTER, IMG_MOON_FIRST_QUARTER_S, "moon.first_quarter"},
    {IMG_MOON_WAXING_GIBBOUS, IMG_MOON_WAXING_GIBBOUS_S, "moon.waxing_gibbous"},
    {IMG_MOON_FULL_MOON, IMG_MOON_FULL_MOON_S, "moon.full_moon"},
    {IMG_MOON_WANING_GIBBOUS, IMG_MOON_WANING_GIBBOUS_S, "moon.waning_gibbous"},
    {IMG_MOON_LAST_QUARTER, IMG_MOON_LAST_QUARTER_S, "moon.last_quarter"},
    {IMG_MOON_WANING_CRESCENT, IMG_MOON_WANING_CRESCENT_S, "moon.waning_crescent"},
};

// ---- the texts ----------------------------------------------------------------------

struct CalDay {
  std::string date;  // "2026-12-16"
  int moon{-1};      // (MOONS index; -1 unknown)
  std::vector<std::string> holidays;
  std::string rise, set;  // "07:02" ("" unknown)
};
struct Tide {
  bool high;
  std::string at;  // "2026-12-16T12:44"
};
struct CalEvent {
  std::string start, end, name;  // ("2026-12-16" all day / "2026-12-16T15:00")
  bool all_day{false};
  int cal{0};  // (its calendar's place on the tile: the dot's color)
};

static std::vector<std::string> cut(const std::string &s, char sep) {
  std::vector<std::string> out;
  size_t from = 0;
  while (from <= s.size()) {
    const size_t at = s.find(sep, from);
    if (at == std::string::npos) {
      out.push_back(s.substr(from));
      break;
    }
    out.push_back(s.substr(from, at - from));
    from = at + 1;
  }
  return out;
}

static void replace_all(std::string &s, const char *key, const std::string &with) {
  const std::string k = key;
  for (size_t at = s.find(k); at != std::string::npos; at = s.find(k, at + with.size()))
    s.replace(at, k.size(), with);
}

// calendar.ts DATE / TIME: "2026-12-16" / "2026-12-16T15:00"
static bool fits(const std::string &s, const char *shape) {  // ('9': a digit)
  size_t i = 0;
  for (; shape[i] != 0; i++)
    if (i >= s.size() || (shape[i] == '9' ? !(s[i] >= '0' && s[i] <= '9') : s[i] != shape[i]))
      return false;
  return i == s.size();
}
static bool is_date(const std::string &s) { return fits(s, "9999-99-99"); }
static bool is_time(const std::string &s) { return fits(s, "9999-99-99T99:99"); }

// days since 1970-01-01 (H. Hinnant's days_from_civil) and back
static long days_from_civil(int y, int m, int d) {
  y -= m <= 2;
  const long era = (y >= 0 ? y : y - 399) / 400;
  const unsigned yoe = (unsigned) (y - era * 400);
  const unsigned doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1;
  const unsigned doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  return era * 146097 + (long) doe - 719468;
}
static std::string civil(long z) {
  z += 719468;
  const long era = (z >= 0 ? z : z - 146096) / 146097;
  const unsigned doe = (unsigned) (z - era * 146097);
  const unsigned yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
  const long y = (long) yoe + era * 400;
  const unsigned doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
  const unsigned mp = (5 * doy + 2) / 153;
  const unsigned d = doy - (153 * mp + 2) / 5 + 1;
  const unsigned m = mp < 10 ? mp + 3 : mp - 9;
  char buf[40];  // (sized for the compiler's worst case)
  snprintf(buf, sizeof(buf), "%04ld-%02u-%02u", y + (m <= 2), m, d);
  return buf;
}
static long day_num(const std::string &day) {
  return days_from_civil(atoi(day.substr(0, 4).c_str()), atoi(day.substr(5, 2).c_str()), atoi(day.substr(8, 2).c_str()));
}

// calendar.ts nextDay
static std::string next_day(const std::string &day) { return civil(day_num(day) + 1); }

// calendar.ts weekdayOf: Sunday 0 ... Saturday 6
static int weekday_of(const std::string &day) {
  const long z = day_num(day);
  return (int) (((z % 7) + 11) % 7);  // (1970-01-01: a Thursday, 4)
}

// minutes from a to b ("2026-12-16T15:00" both)
static long minutes(const std::string &a, const std::string &b) {
  auto at = [](const std::string &s) {
    return day_num(s) * 1440 + atoi(s.substr(11, 2).c_str()) * 60 + atoi(s.substr(14, 2).c_str());
  };
  return at(b) - at(a);
}

// calendar.ts parseCalDays
static std::vector<CalDay> parse_days(const std::string &s) {
  std::vector<CalDay> out;
  for (const auto &e : cut(s, ';')) {
    const auto f = cut(e, ',');
    if (f.size() < 5 || !is_date(f[0]))
      continue;
    CalDay d;
    d.date = f[0];
    d.moon = f[1].size() == 1 && f[1][0] >= '0' && f[1][0] <= '7' ? f[1][0] - '0' : -1;
    if (!f[2].empty())
      d.holidays = cut(f[2], '+');
    d.rise = f[3];
    d.set = f[4];
    out.push_back(std::move(d));
  }
  return out;
}

// calendar.ts parseTides
static std::vector<Tide> parse_tides(const std::string &s) {
  std::vector<Tide> out;
  for (const auto &e : cut(s, ';')) {
    const auto f = cut(e, ',');
    if (f.size() == 2 && (f[0] == "H" || f[0] == "L") && f[1].size() == 16)
      out.push_back({f[0] == "H", f[1]});
  }
  return out;
}

// calendar.ts parseEvents
static void parse_events(const std::string &s, int cal, std::vector<CalEvent> &out) {
  for (const auto &e : cut(s, ';')) {
    const size_t a = e.find('|');
    const size_t b = a == std::string::npos ? a : e.find('|', a + 1);
    if (b == std::string::npos)
      continue;
    CalEvent ev;
    ev.start = e.substr(0, a);
    ev.end = e.substr(a + 1, b - a - 1);
    ev.name = e.substr(b + 1);
    if (!is_date(ev.start) && !is_time(ev.start))
      continue;
    ev.all_day = ev.start.size() == 10;
    // (an all-day one: at least its own day; a timed one never ends before it starts)
    if (ev.all_day)
      ev.end = is_date(ev.end) && ev.end > ev.start ? ev.end : next_day(ev.start);
    else if (!(is_time(ev.end) && ev.end >= ev.start))
      ev.end = ev.start;
    ev.cal = cal;
    out.push_back(std::move(ev));
  }
}

// calendar.ts ended / onDay
static bool ended(const CalEvent &e, const std::string &now) {
  if (e.all_day)
    return e.end <= now.substr(0, 10);
  return e.end == e.start ? e.start < now : e.end <= now;
}
static bool on_day(const CalEvent &e, const std::string &day) {
  if (e.all_day)
    return e.start <= day && day < e.end;
  return e.start.substr(0, 10) <= day && (e.end > day + "T00:00" || e.end == e.start) && e.start < next_day(day) + "T00:00";
}

// calendar.ts mergeEvents: by day, a day's all-day ones first, then by time, then calendar;
// one in two of the calendars (the same times and name) once - the first one's
static void sort_events(std::vector<CalEvent> &ev) {
  std::stable_sort(ev.begin(), ev.end(), [](const CalEvent &a, const CalEvent &b) {
    const std::string da = a.start.substr(0, 10), db = b.start.substr(0, 10);
    if (da != db)
      return a.start < b.start;
    if (a.all_day != b.all_day)
      return a.all_day;
    if (a.start != b.start)
      return a.start < b.start;
    return a.cal < b.cal;
  });
  std::vector<CalEvent> once;
  once.reserve(ev.size());
  for (auto &e : ev) {
    // (the same start sorts into one run: only that run looked through)
    bool seen = false;
    for (size_t k = once.size(); k-- > 0 && once[k].start == e.start;)
      if (once[k].end == e.end && once[k].name == e.name) {
        seen = true;
        break;
      }
    if (!seen)
      once.push_back(std::move(e));
  }
  ev = std::move(once);
}

// calendar.ts nextEvent
static const CalEvent *next_event(const std::vector<CalEvent> &ev, const std::string &now) {
  const std::string today = now.substr(0, 10);
  for (const auto &e : ev)
    if (!ended(e, now) && !e.all_day && e.start.substr(0, 10) <= today)
      return &e;
  for (const auto &e : ev)
    if (!ended(e, now) && e.all_day && e.start <= today)
      return &e;
  for (const auto &e : ev)
    if (!ended(e, now) && e.start.substr(0, 10) > today)
      return &e;
  return nullptr;
}

// calendar.ts tileEvents
struct TileEvents {
  const CalEvent *main{nullptr};
  std::vector<const CalEvent *> extras;
  int more{0};
  bool tide{true}, sun{true};
};
static TileEvents tile_events(const std::vector<CalEvent> &ev, const std::string &now) {
  TileEvents te;
  te.main = next_event(ev, now);
  const std::string today = now.substr(0, 10);
  std::vector<const CalEvent *> rest;
  if (te.main != nullptr && on_day(*te.main, today))
    for (const auto &e : ev)
      if (&e != te.main && !ended(e, now) && on_day(e, today))
        rest.push_back(&e);
  std::stable_sort(rest.begin(), rest.end(), [](const CalEvent *a, const CalEvent *b) { return !a->all_day && b->all_day; });
  if (rest.empty())
    return te;
  te.tide = false;
  if (rest.size() == 1) {
    te.extras = rest;
    return te;
  }
  te.sun = false;
  const size_t n = rest.size() <= (size_t) EXTRA_ROWS ? rest.size() : (size_t) EXTRA_ROWS - 1;
  te.extras.assign(rest.begin(), rest.begin() + n);
  te.more = (int) (rest.size() - n);
  return te;
}

// calendar.ts nextTide
static const Tide *next_tide(const std::vector<Tide> &tides, const std::string &now) {
  for (const auto &x : tides)
    if (x.at >= now)
      return &x;
  return nullptr;
}

// ---- words (the board's: its language) --------------------------------------------------

// the home's wall clock now: "2026-12-16T15:04" ("" until the panel knows the time)
static std::string wall_clock() {
  const time_t t_now = ::time(nullptr);
  if (t_now < 1600000000)
    return "";
  struct tm t;
  localtime_r(&t_now, &t);
  char buf[64];  // (sized for the compiler's worst case)
  snprintf(buf, sizeof(buf), "%04d-%02d-%02dT%02d:%02d", t.tm_year + 1900, t.tm_mon + 1, t.tm_mday, t.tm_hour, t.tm_min);
  return buf;
}

// calendar.ts timeLabel: "3:00 PM" / "15:00"; `ampm` false: "3:00"
static std::string time_label(RoomTiles *rt, const std::string &hhmm, bool ampm = true) {
  if (hhmm.size() != 5 || hhmm[2] != ':')
    return "";
  if (!rt->hours12())
    return hhmm;
  const int h = atoi(hhmm.substr(0, 2).c_str());
  char buf[24];
  snprintf(buf, sizeof(buf), "%d:%s", h % 12 == 0 ? 12 : h % 12, hhmm.substr(3).c_str());
  if (!ampm)
    return buf;
  std::string word = rt->t(h < 12 ? "clock.am" : "clock.pm");
  if (word == "clock.am" || word == "clock.pm")
    word = h < 12 ? "AM" : "PM";
  return std::string(buf) + " " + word;
}

static std::string nth(RoomTiles *rt, const char *key, int i) {
  const auto names = cut(rt->t(key), ',');
  return i >= 0 && i < (int) names.size() ? names[i] : "";
}

// calendar.ts dayWord: "Today" / "Tomorrow" / "Wednesday"
static std::string day_word(RoomTiles *rt, const std::string &day, const std::string &today) {
  if (day == today)
    return rt->t("calendar.today");
  if (day == next_day(today))
    return rt->t("calendar.tomorrow");
  return nth(rt, "clock.weekdays", weekday_of(day));
}

// calendar.ts whenText
static std::string when_text(RoomTiles *rt, const CalEvent &e, const std::string &now) {
  const std::string today = now.substr(0, 10);
  if (e.all_day)
    return day_word(rt, e.start <= today ? today : e.start, today);
  if (e.start <= now)
    return rt->t("calendar.now");
  const long mins = minutes(now, e.start);
  if (mins <= 60) {
    std::string s = rt->t("calendar.in_min");
    replace_all(s, "{n}", std::to_string(std::max(1L, mins)));
    return s;
  }
  std::string s = rt->t("calendar.at");
  replace_all(s, "{day}", day_word(rt, e.start.substr(0, 10), today));
  replace_all(s, "{time}", time_label(rt, e.start.substr(11)));
  return s;
}

// calendar.ts eventTime: the week's "All day" / "3:00 PM" / "Until 5:00 PM"
static std::string event_time(RoomTiles *rt, const CalEvent &e, const std::string &day) {
  if (e.all_day)
    return rt->t("calendar.all_day");
  if (e.start.substr(0, 10) == day)
    return time_label(rt, e.start.substr(11));
  if (e.end.substr(0, 10) == day && e.end != e.start) {
    std::string s = rt->t("calendar.until");
    replace_all(s, "{time}", time_label(rt, e.end.substr(11)));
    return s;
  }
  return rt->t("calendar.all_day");
}

// calendar.ts extraTime
static std::string extra_time(RoomTiles *rt, const CalEvent &e, const std::string &now) {
  if (e.all_day)
    return "";
  return e.start <= now ? rt->t("calendar.now") : time_label(rt, e.start.substr(11));
}

// calendar.ts holidayNames ("holiday." keys: every one is in the string pack)
static std::string holiday_names(RoomTiles *rt, const CalDay *day) {
  std::string out;
  if (day == nullptr)
    return out;
  for (const auto &k : day->holidays) {
    if (!out.empty())
      out += ", ";
    out += rt->t(("holiday." + k).c_str());
  }
  return out;
}

// MIRRORED: frontend/src/calendar.ts monthDay / dayDate - a change here must be made there too.
// "December 16" / "16. Dezember" (clock.month_day: the language's order);
// with the weekday: "Wednesday, December 16" (clock.date)
static std::string month_day(RoomTiles *rt, const std::string &day, bool weekday = false) {
  std::string s = rt->t(weekday ? "clock.date" : "clock.month_day");
  if (s == "clock.date" || s == "clock.month_day")
    s = weekday ? "{weekday}, {month} {day}" : "{month} {day}";
  replace_all(s, "{weekday}", nth(rt, "clock.weekdays", weekday_of(day)));
  replace_all(s, "{month}", nth(rt, "clock.months", atoi(day.substr(5, 2).c_str()) - 1));
  replace_all(s, "{day}", std::to_string(atoi(day.substr(8, 2).c_str())));
  return s;
}

static std::string events_sensor(const std::string &calendar) {
  const size_t dot = calendar.find('.');
  return std::string(DAYS_SENSOR) + "_" + (dot == std::string::npos ? calendar : calendar.substr(dot + 1));
}

// An event's name as the panel's font can draw it: characters the font
// doesn't have (emoji, other alphabets) left out - never empty boxes; nothing
// left to read: "Event".
std::string Board::calendar_text_(const std::string &s, const lv_font_t *font) const {
  std::string out;
  bool readable = false;
  size_t i = 0;
  while (i < s.size()) {
    const unsigned char c = (unsigned char) s[i];
    const size_t n = c < 0x80 ? 1 : (c >> 5) == 0x6 ? 2 : (c >> 4) == 0xE ? 3 : (c >> 3) == 0x1E ? 4 : 1;
    uint32_t cp = n == 1 ? c : c & (0xFF >> (n + 1));
    for (size_t k = 1; k < n && i + k < s.size(); k++)
      cp = (cp << 6) | ((unsigned char) s[i + k] & 0x3F);
    lv_font_glyph_dsc_t g{};
    if (cp == ' ') {
      if (!out.empty() && out.back() != ' ')
        out += ' ';
    } else if (cp >= 0x20 && lv_font_get_glyph_dsc(font, &g, cp, 0)) {
      out.append(s, i, n);
      readable = readable || cp > ' ';
    }
    i += n;
  }
  while (!out.empty() && out.back() == ' ')
    out.pop_back();
  return readable ? out : this->rt_->t("calendar.event");
}

// ---- the tile -------------------------------------------------------------------------

void Board::watch_calendar_(const std::vector<std::string> &calendars) {
  auto &st = this->rt_->states();
  st.watch(DAYS_SENSOR);
  for (const char *a : {"days", "tides"})
    st.watch(DAYS_SENSOR, a);
  for (const auto &c : calendars) {
    st.watch(events_sensor(c));
    st.watch(events_sensor(c), "events");
  }
}

bool Board::calendar_follows_(const TileView &tv, const std::string &entity) const {
  if (entity == DAYS_SENSOR)
    return true;
  for (const auto &c : tv.calendars)
    if (events_sensor(c) == entity)
      return true;
  return false;
}

static lv_obj_t *text(lv_obj_t *parent, const lv_font_t *font, uint32_t colour) {
  lv_obj_t *l = lv_label_create(parent);
  lv_label_set_text(l, "");
  lv_obj_set_style_text_font(l, font, 0);
  lv_obj_set_style_text_color(l, lv_color_hex(colour), 0);
  return l;
}

// one line, "..." when too long: LVGL's dots need a fixed height (else the
// label grows and wraps)
static void one_line(lv_obj_t *l, const lv_font_t *font) {
  lv_label_set_long_mode(l, LV_LABEL_LONG_MODE_DOTS);
  lv_obj_set_height(l, lv_font_get_line_height(font));
}

static lv_obj_t *flex_row(lv_obj_t *parent, lv_flex_align_t main, int gap) {
  lv_obj_t *row = lv_obj_create(parent);
  lv_obj_remove_style_all(row);
  lv_obj_set_flex_flow(row, LV_FLEX_FLOW_ROW);
  lv_obj_set_flex_align(row, main, LV_FLEX_ALIGN_CENTER, LV_FLEX_ALIGN_CENTER);
  lv_obj_set_style_pad_column(row, gap, 0);
  lv_obj_remove_flag(row, LV_OBJ_FLAG_SCROLLABLE);
  lv_obj_remove_flag(row, LV_OBJ_FLAG_CLICKABLE);
  return row;
}

static lv_obj_t *dot(lv_obj_t *parent, int d, uint32_t colour) {
  lv_obj_t *o = lv_obj_create(parent);
  lv_obj_remove_style_all(o);
  lv_obj_set_size(o, d, d);
  lv_obj_set_style_radius(o, LV_RADIUS_CIRCLE, 0);
  lv_obj_set_style_bg_opa(o, LV_OPA_COVER, 0);
  lv_obj_set_style_bg_color(o, lv_color_hex(colour), 0);
  lv_obj_remove_flag(o, LV_OBJ_FLAG_CLICKABLE);
  return o;
}

static void show(lv_obj_t *o, bool on) {
  if (o == nullptr)
    return;
  if (on)
    lv_obj_remove_flag(o, LV_OBJ_FLAG_HIDDEN);
  else
    lv_obj_add_flag(o, LV_OBJ_FLAG_HIDDEN);
}

static void set_image(lv_obj_t *img, const lv_image_dsc_t *src) {
  if (src == nullptr) {
    show(img, false);
    return;
  }
  if (lv_image_get_src(img) != src)
    lv_image_set_src(img, src);
  show(img, true);
}

// MIRRORED: frontend/src/room-tiles-panel.ts _renderCalendar (.cal-*: its places) - a change here must be made there too.
// The date (its day big, the weekday and month beside it), the moon, the
// day's holidays, the calendars' next event and today's others (they take
// the tide's place, then sunrise / sunset's), the next tide and sunrise /
// sunset - each in its own place, empty without it; a tap: the week.
void Board::build_calendar_(TileView &tv) {
  const float k = tv.big ? 1.0f : 0.68f;
  auto px = [k](int v) { return (int) (v * k + 0.5f); };
  const int w = tv.big ? 198 : 164;
  const uint32_t fg = this->color_("text", 0xFFFFFF), dim = this->color_("textSecondary", 0x9E9E9E);
  const lv_font_t *small = tv.big ? this->fonts_.roll : this->fonts_.roll_s;
  lv_obj_add_flag(tv.box, LV_OBJ_FLAG_CLICKABLE);
  lv_obj_add_event_cb(tv.box, &Board::on_tap_, LV_EVENT_CLICKED, &tv);
  this->watch_calendar_(tv.calendars);

  // the day big, the weekday and month beside it, the moon at the right edge
  // (a 6x3 tile is wider than 0.68 of a 5x2: the rest is the words')
  const int moon = tv.big ? 32 : 22, moon_x = w - px(10) - moon;
  tv.cal_day = text(tv.box, tv.big ? this->fonts_.thermo : this->fonts_.thermo_s, fg);
  lv_obj_set_width(tv.cal_day, px(52));
  lv_obj_set_style_text_align(tv.cal_day, LV_TEXT_ALIGN_CENTER, 0);
  lv_obj_set_pos(tv.cal_day, px(8), px(48));
  tv.cal_wd = text(tv.box, small, fg);
  tv.cal_mon = text(tv.box, small, dim);
  for (lv_obj_t *l : {tv.cal_wd, tv.cal_mon}) {
    lv_obj_set_width(l, moon_x - px(4) - px(64));
    one_line(l, small);
  }
  lv_obj_set_pos(tv.cal_wd, px(64), px(50));
  lv_obj_set_pos(tv.cal_mon, px(64), px(72));
  tv.cal_moon = lv_image_create(tv.box);
  lv_obj_set_pos(tv.cal_moon, moon_x, px(50));
  show(tv.cal_moon, false);
  tv.cal_hol = text(tv.box, small, this->color_("accent", 0x4B9EF3));
  tv.cal_none = text(tv.box, small, dim);
  tv.cal_when = text(tv.box, small, dim);
  tv.cal_more = text(tv.box, small, dim);
  for (lv_obj_t *l : {tv.cal_hol, tv.cal_none}) {
    lv_obj_set_width(l, w - 2 * px(8));
    one_line(l, small);
    lv_obj_set_style_text_align(l, LV_TEXT_ALIGN_CENTER, 0);
  }
  lv_obj_set_pos(tv.cal_hol, px(8), px(102));
  lv_obj_set_width(tv.cal_when, w - px(24) - px(8));
  one_line(tv.cal_when, small);
  // the event rows: a dot, a time (today's others), a name
  for (int i = 0; i < 1 + EXTRA_ROWS; i++) {
    lv_obj_t *row = flex_row(tv.box, LV_FLEX_ALIGN_START, px(6));
    lv_obj_set_size(row, w - 2 * px(8), std::max(px(20), (int) lv_font_get_line_height(small)));  // (places: paint)
    tv.cal_row[i] = row;
    tv.cal_dot[i] = dot(row, px(10), fg);
    tv.cal_time[i] = text(row, small, dim);
    tv.cal_name[i] = text(row, small, fg);
    one_line(tv.cal_name[i], small);
    lv_obj_set_flex_grow(tv.cal_name[i], 1);
    show(row, false);
  }
  lv_obj_set_width(tv.cal_more, w - px(24) - px(8));
  one_line(tv.cal_more, small);
  show(tv.cal_more, false);
  // the next tide, sunrise / sunset: centered rows of a picture and a time
  tv.cal_tide_row = flex_row(tv.box, LV_FLEX_ALIGN_CENTER, px(2));
  lv_obj_set_size(tv.cal_tide_row, w - 2 * px(4), px(28));
  lv_obj_set_pos(tv.cal_tide_row, px(4), px(180));
  tv.cal_tide_img = lv_image_create(tv.cal_tide_row);
  tv.cal_tide = text(tv.cal_tide_row, small, dim);
  tv.cal_sun_row = flex_row(tv.box, LV_FLEX_ALIGN_CENTER, px(2));
  lv_obj_set_size(tv.cal_sun_row, w - 2 * px(4), px(28));
  lv_obj_set_pos(tv.cal_sun_row, px(4), px(214));
  tv.cal_rise_img = lv_image_create(tv.cal_sun_row);
  tv.cal_rise = text(tv.cal_sun_row, small, dim);
  lv_obj_set_style_margin_right(tv.cal_rise, px(10), 0);
  tv.cal_set_img = lv_image_create(tv.cal_sun_row);
  tv.cal_set = text(tv.cal_sun_row, small, dim);
  show(tv.cal_tide_row, false);
  show(tv.cal_sun_row, false);
}

void Board::paint_calendar_(TileView &tv) {
  if (tv.cal_day == nullptr)
    return;
  RoomTiles *rt = this->rt_;
  auto &st = rt->states();
  const std::string now = wall_clock();
  if (now.empty()) {  // (the time not known yet: nothing to say)
    lv_label_set_text(tv.cal_day, "");
    return;
  }
  const std::string today = now.substr(0, 10);
  const auto days = parse_days(st.get(DAYS_SENSOR, "days"));
  const CalDay *day = nullptr;
  for (const auto &d : days)
    if (d.date == today)
      day = &d;
  lv_label_set_text(tv.cal_day, std::to_string(atoi(today.substr(8, 2).c_str())).c_str());
  lv_label_set_text(tv.cal_wd, nth(rt, "calendar.weekdays", weekday_of(today)).c_str());
  lv_label_set_text(tv.cal_mon, nth(rt, "clock.months", atoi(today.substr(5, 2).c_str()) - 1).c_str());
  const int moon = day != nullptr ? day->moon : -1;
  set_image(tv.cal_moon, moon >= 0 ? rt->image(tv.big ? MOONS[moon].big : MOONS[moon].small) : nullptr);
  // MIRRORED: frontend/src/room-tiles-panel.ts _fitHolidays - a change here must be made there too.
  // the holidays: a size smaller when they don't fit (6x3: already the small size)
  const std::string hol = holiday_names(rt, day);
  const lv_font_t *hol_font = tv.big ? this->fonts_.roll : this->fonts_.roll_s;
  if (tv.big) {
    lv_point_t size;
    lv_text_get_size(&size, hol.c_str(), hol_font, 0, 0, LV_COORD_MAX, LV_TEXT_FLAG_NONE);
    if (size.x > 198 - 2 * 8)  // (its width: build_calendar_)
      hol_font = this->fonts_.roll_s;
  }
  lv_obj_set_style_text_font(tv.cal_hol, hol_font, 0);
  lv_obj_set_height(tv.cal_hol, lv_font_get_line_height(hol_font));
  lv_label_set_text(tv.cal_hol, hol.c_str());

  std::vector<CalEvent> events;
  for (size_t i = 0; i < tv.calendars.size(); i++)
    parse_events(st.get(events_sensor(tv.calendars[i]), "events"), (int) i, events);
  sort_events(events);
  const TileEvents te = tile_events(events, now);  // (no calendars: no events)
  const lv_font_t *font = tv.big ? this->fonts_.roll : this->fonts_.roll_s;
  // the events: up into the holiday line's place on a day without one
  const float k = tv.big ? 1.0f : 0.68f;
  auto px = [k](int v) { return (int) (v * k + 0.5f); };
  const int up = hol.empty() ? 26 : 0;
  lv_obj_set_pos(tv.cal_none, px(8), px(128 - up));
  lv_obj_set_pos(tv.cal_when, px(24), px(150 - up));
  for (int i = 0; i < 1 + EXTRA_ROWS; i++)
    lv_obj_set_pos(tv.cal_row[i], px(8), px((i == 0 ? 128 : 174 + (i - 1) * 22) - up));
  auto name_of = [&](const CalEvent &e) {
    return tv.show_names ? this->calendar_text_(e.name, font) : rt->t("calendar.busy");
  };
  // (the rows: te's events point into `events` - used before it goes)
  const bool any = !tv.calendars.empty();
  show(tv.cal_none, any && te.main == nullptr);
  lv_label_set_text(tv.cal_none, rt->t("calendar.nothing").c_str());
  show(tv.cal_when, te.main != nullptr);
  for (int i = 0; i < 1 + EXTRA_ROWS; i++) {
    const CalEvent *e = i == 0 ? te.main : i - 1 < (int) te.extras.size() ? te.extras[i - 1] : nullptr;
    show(tv.cal_row[i], e != nullptr);
    if (e == nullptr)
      continue;
    lv_obj_set_style_bg_color(tv.cal_dot[i], lv_color_hex(cal_color(e->cal)), 0);
    const std::string t = i == 0 ? "" : extra_time(rt, *e, now);
    lv_label_set_text(tv.cal_time[i], t.c_str());
    show(tv.cal_time[i], !t.empty());
    lv_label_set_text(tv.cal_name[i], name_of(*e).c_str());
  }
  if (te.main != nullptr)
    lv_label_set_text(tv.cal_when, when_text(rt, *te.main, now).c_str());
  show(tv.cal_more, te.more > 0);
  if (te.more > 0) {
    std::string s = rt->t("calendar.more");
    replace_all(s, "{n}", std::to_string(te.more));
    lv_label_set_text(tv.cal_more, s.c_str());
    lv_obj_set_pos(tv.cal_more, px(24), px(174 + (int) te.extras.size() * 22 - up));
  }
  // the next tide; sunrise / sunset (each while there's room: tileEvents)
  const auto tides = parse_tides(st.get(DAYS_SENSOR, "tides"));
  const Tide *tide = te.tide ? next_tide(tides, now) : nullptr;
  show(tv.cal_tide_row, tide != nullptr);
  if (tide != nullptr) {
    set_image(tv.cal_tide_img, rt->image(tide->high ? (tv.big ? IMG_TIDE_HIGH : IMG_TIDE_HIGH_S)
                                                     : (tv.big ? IMG_TIDE_LOW : IMG_TIDE_LOW_S)));
    lv_label_set_text(tv.cal_tide, time_label(rt, tide->at.substr(11)).c_str());
  }
  const bool sun = te.sun && day != nullptr && (!day->rise.empty() || !day->set.empty());
  show(tv.cal_sun_row, sun);
  if (sun) {
    set_image(tv.cal_rise_img, day->rise.empty() ? nullptr : rt->image(tv.big ? IMG_SUNRISE : IMG_SUNRISE_S));
    show(tv.cal_rise, !day->rise.empty());
    lv_label_set_text(tv.cal_rise, time_label(rt, day->rise, false).c_str());
    set_image(tv.cal_set_img, day->set.empty() ? nullptr : rt->image(tv.big ? IMG_SUNSET : IMG_SUNSET_S));
    show(tv.cal_set, !day->set.empty());
    lv_label_set_text(tv.cal_set, time_label(rt, day->set, false).c_str());
  }
}

// ---- the week -------------------------------------------------------------------------

// MIRRORED: frontend/src/calendar.ts RtCalendar (its layout) - a change here must be made there too.
// Today and the next 7 days, a section each: the day's word and date, sunrise
// / sunset and the moon, its holidays, its tides, its events (a dot, the
// time, the name). A wall panel: a dialog; the round panel: its page (one
// column). Drawn again when the calendar's sensors change (entity_changed).
void Board::open_calendar_(const std::vector<std::string> &calendars, bool show_names, const std::string &title) {
  const bool round = this->strip_;
  lv_obj_t *page = round ? this->strip_page_(title) : this->dialog_(700, 540, title);
  this->cal_open_ = true;  // (after dialog_: it closes any other dialog - and clears this)
  this->cal_calendars_ = calendars;
  this->cal_names_ = show_names;
  this->cal_title_ = title;
  RoomTiles *rt = this->rt_;
  auto &st = rt->states();
  const uint32_t fg = this->color_("text", 0xFFFFFF), dim = this->color_("textSecondary", 0x9E9E9E),
                 line = this->color_("tileBorder", 0x4A4A4A), accent = this->color_("accent", 0x4B9EF3);
  const std::string now = wall_clock();
  const std::string today = now.empty() ? "" : now.substr(0, 10);
  std::vector<CalEvent> events;
  for (size_t i = 0; i < calendars.size(); i++)
    parse_events(st.get(events_sensor(calendars[i]), "events"), (int) i, events);
  sort_events(events);
  const auto tides = parse_tides(st.get(DAYS_SENSOR, "tides"));

  // the column: a wall panel's scrolls inside the dialog; the round page's is the page's own
  const int W = round ? 300 : 700 - 2 * 18;
  lv_obj_t *list = page;
  if (!round) {
    lv_obj_t *frame = lv_obj_create(page);
    lv_obj_remove_style_all(frame);
    lv_obj_set_size(frame, W, 540 - 62 - 14);
    lv_obj_set_pos(frame, 18, 62);
    lv_obj_remove_flag(frame, LV_OBJ_FLAG_SCROLLABLE);
    list = lv_obj_create(frame);
    lv_obj_remove_style_all(list);
    lv_obj_set_size(list, W, 540 - 62 - 14);
    lv_obj_set_scroll_dir(list, LV_DIR_VER);
    lv_obj_set_scrollbar_mode(list, LV_SCROLLBAR_MODE_OFF);
    dragbar_attach(frame, list, dim);
  }
  const int RW = round ? W : W - 16;  // (room for the drag bar)
  auto label_at = [&](const std::string &s, const lv_font_t *font, uint32_t colour, int x, int y) {
    lv_obj_t *l = text(list, font, colour);
    lv_label_set_text(l, s.c_str());
    lv_obj_set_pos(l, x, y);
    return l;
  };
  auto picture = [&](lv_obj_t *parent, AssetId id) -> lv_obj_t * {
    const lv_image_dsc_t *img = rt->image(id);
    if (img == nullptr)
      return nullptr;
    lv_obj_t *i = lv_image_create(parent);
    lv_image_set_src(i, img);
    return i;
  };
  auto icon_time = [&](lv_obj_t *row, AssetId id, const std::string &t) {
    picture(row, id);
    lv_obj_t *l = text(row, this->fonts_.roll, dim);
    lv_label_set_text(l, t.c_str());
    lv_obj_set_style_margin_right(l, 8, 0);
  };
  int y = 0;
  bool first = true;
  for (const auto &d : parse_days(st.get(DAYS_SENSOR, "days"))) {
    if (!today.empty() && d.date < today)
      continue;
    if (!first) {
      lv_obj_t *rule = lv_obj_create(list);
      lv_obj_remove_style_all(rule);
      lv_obj_set_size(rule, RW, 1);
      lv_obj_set_style_bg_color(rule, lv_color_hex(line), 0);
      lv_obj_set_style_bg_opa(rule, LV_OPA_COVER, 0);
      lv_obj_set_pos(rule, 0, y);
    }
    first = false;
    y += 8;
    // the day: its word ("Today"), then its date
    lv_obj_t *word = label_at(day_word(rt, d.date, today), this->fonts_.roll_mid, fg, 0, y);
    lv_obj_update_layout(word);
    const std::string date = month_day(rt, d.date, d.date == today || d.date == next_day(today));
    lv_obj_t *dl = label_at(date, this->fonts_.roll, dim, lv_obj_get_width(word) + 8, y + 4);
    if (round) {  // (no room beside it: under it)
      lv_obj_set_pos(dl, 0, y + 28);
      y += 24;
    }
    // sunrise / sunset and the moon (right)
    lv_obj_t *sky = flex_row(list, LV_FLEX_ALIGN_END, 4);
    lv_obj_set_size(sky, round ? RW : RW / 2, 32);
    lv_obj_set_pos(sky, round ? 0 : RW - RW / 2, round ? y + 28 : y - 2);
    if (round)
      lv_obj_set_flex_align(sky, LV_FLEX_ALIGN_START, LV_FLEX_ALIGN_CENTER, LV_FLEX_ALIGN_CENTER);
    if (!d.rise.empty())
      icon_time(sky, IMG_SUNRISE, time_label(rt, d.rise));
    if (!d.set.empty())
      icon_time(sky, IMG_SUNSET, time_label(rt, d.set));
    if (d.moon >= 0)
      picture(sky, MOONS[d.moon].big);
    y += round ? 64 : 34;
    const std::string hol = holiday_names(rt, &d);
    if (!hol.empty()) {
      lv_obj_t *h = label_at(hol, this->fonts_.roll, accent, 0, y);
      lv_obj_set_width(h, RW);
      lv_label_set_long_mode(h, LV_LABEL_LONG_MODE_WRAP);
      lv_obj_update_layout(h);
      y += lv_obj_get_height(h) + 4;
    }
    // its tides
    bool any_tide = false;
    lv_obj_t *trow = nullptr;
    for (const auto &x : tides) {
      if (x.at.compare(0, 10, d.date) != 0 || (!now.empty() && x.at < now))
        continue;
      if (trow == nullptr) {
        trow = flex_row(list, LV_FLEX_ALIGN_START, 4);
        lv_obj_set_size(trow, RW, 30);
        lv_obj_set_pos(trow, 0, y);
      }
      icon_time(trow, x.high ? IMG_TIDE_HIGH : IMG_TIDE_LOW, time_label(rt, x.at.substr(11)));
      any_tide = true;
    }
    if (any_tide)
      y += 32;
    // its events
    for (const auto &e : events) {
      if (!on_day(e, d.date))
        continue;
      lv_obj_t *row = flex_row(list, LV_FLEX_ALIGN_START, 8);
      lv_obj_set_size(row, RW, round ? 44 : 26);
      lv_obj_set_pos(row, 0, y);
      dot(row, 12, cal_color(e.cal));
      lv_obj_t *t = text(row, this->fonts_.roll, dim);
      lv_label_set_text(t, event_time(rt, e, d.date).c_str());
      lv_obj_set_width(t, round ? LV_SIZE_CONTENT : 120);
      lv_obj_t *n = text(row, this->fonts_.roll, fg);
      lv_label_set_text(n, (show_names ? this->calendar_text_(e.name, this->fonts_.roll) : rt->t("calendar.busy")).c_str());
      one_line(n, this->fonts_.roll);
      lv_obj_set_flex_grow(n, 1);
      if (round) {  // (narrow: the name under its time)
        lv_obj_set_flex_flow(row, LV_FLEX_FLOW_ROW_WRAP);
        lv_obj_set_width(n, RW - 20);
      }
      y += round ? 46 : 28;
    }
    y += 8;
  }
  if (round) {
    // its X under the column, as the forecast's
    lv_obj_set_height(page, 300);
    lv_obj_align(page, LV_ALIGN_CENTER, 0, 6);
    lv_obj_t *x = bar_button(this->scrim_, this->color_("button", 0x333333), line, 10);
    lv_obj_align(x, LV_ALIGN_BOTTOM_MID, 0, -24);
    lv_obj_add_event_cb(
        x,
        [](lv_event_t *e) {
          lv_async_call([](void *p) { static_cast<Board *>(p)->close_dialog_(); }, lv_event_get_user_data(e));
        },
        LV_EVENT_CLICKED, this);
    lv_obj_t *g = lv_label_create(x);
    lv_label_set_text(g, "\U000F0156");  // mdi:close
    lv_obj_set_style_text_font(g, this->fonts_.glyph, 0);
    lv_obj_set_style_text_color(g, lv_color_hex(fg), 0);
    lv_obj_center(g);
  }
}

// ---- the calendars' choice (the tile picker's Calendar tile) ----------------------------

// MIRRORED: frontend/src/editor.ts _renderCalendars - a change here must be made there too.
// "Show event names", then HA's calendars to tick (at most 6; a ticked one
// shows its dot's color); Save puts the Calendar tile in the slot.
void Board::open_calendar_pick_(int slot, const std::vector<std::string> &calendars, bool show_names) {
  lv_obj_t *d = this->dialog_(700, 540, this->rt_->t("tile_editor.calendar_tile"));
  this->cal_pick_slot_ = slot;  // (after dialog_: it cleared the picker's)
  this->cal_pick_ = calendars;
  this->cal_pick_names_ = show_names;
  const uint32_t fg = this->color_("text", 0xFFFFFF), dim = this->color_("textSecondary", 0x9E9E9E);
  const uint32_t button_c = this->color_("button", 0x3A3A3A), accent = this->color_("accent", 0x4B9EF3);
  auto make_switch = [this, button_c, accent](lv_obj_t *parent) {
    lv_obj_t *sw = lv_switch_create(parent);  // (LVGL's switch: room_tiles.yaml's feature_switch)
    lv_obj_set_size(sw, 46, 26);
    lv_obj_remove_flag(sw, LV_OBJ_FLAG_CLICKABLE);  // (its row takes the tap)
    lv_obj_set_style_bg_color(sw, lv_color_hex(button_c), 0);
    lv_obj_set_style_bg_opa(sw, LV_OPA_COVER, 0);
    lv_obj_set_style_bg_color(sw, lv_color_hex(accent), (lv_style_selector_t) LV_PART_INDICATOR | LV_STATE_CHECKED);
    lv_obj_set_style_bg_color(sw, lv_color_hex(0xFFFFFF), LV_PART_KNOB);
    return sw;
  };
  // "Show event names"
  lv_obj_t *names = lv_button_create(d);
  lv_obj_remove_style_all(names);
  lv_obj_set_size(names, 700 - 2 * 18, 52);
  lv_obj_set_pos(names, 18, 62);
  lv_obj_t *nl = text(names, this->fonts_.name, fg);
  lv_label_set_text(nl, this->rt_->t("tile_editor.show_event_names").c_str());
  lv_obj_align(nl, LV_ALIGN_LEFT_MID, 0, 0);
  this->cal_pick_names_sw_ = make_switch(names);
  lv_obj_align(this->cal_pick_names_sw_, LV_ALIGN_RIGHT_MID, -8, 0);
  if (show_names)
    lv_obj_add_state(this->cal_pick_names_sw_, LV_STATE_CHECKED);
  lv_obj_add_event_cb(
      names,
      [](lv_event_t *e) {
        auto *self = static_cast<Board *>(lv_event_get_user_data(e));
        self->cal_pick_names_ = !self->cal_pick_names_;
        if (self->cal_pick_names_)
          lv_obj_add_state(self->cal_pick_names_sw_, LV_STATE_CHECKED);
        else
          lv_obj_remove_state(self->cal_pick_names_sw_, LV_STATE_CHECKED);
      },
      LV_EVENT_CLICKED, this);
  lv_obj_t *hint = text(d, this->fonts_.roll, dim);
  lv_label_set_text(hint, this->rt_->t("tile_editor.pick_calendars").c_str());
  lv_obj_set_pos(hint, 18, 124);
  // the calendars: framed, scrolling inside
  lv_obj_t *frame = lv_obj_create(d);
  lv_obj_remove_style_all(frame);
  lv_obj_set_size(frame, 700 - 2 * 18, 300);
  lv_obj_set_pos(frame, 18, 150);
  lv_obj_set_style_border_width(frame, 1, 0);
  lv_obj_set_style_border_color(frame, lv_color_hex(this->color_("tileBorder", 0x4A4A4A)), 0);
  lv_obj_set_style_radius(frame, 8, 0);
  lv_obj_remove_flag(frame, LV_OBJ_FLAG_SCROLLABLE);
  this->cal_pick_list_ = lv_obj_create(frame);
  lv_obj_remove_style_all(this->cal_pick_list_);
  lv_obj_set_size(this->cal_pick_list_, 700 - 2 * 18 - 4, 290);
  lv_obj_align(this->cal_pick_list_, LV_ALIGN_CENTER, 0, 0);
  lv_obj_set_scroll_dir(this->cal_pick_list_, LV_DIR_VER);
  lv_obj_set_scrollbar_mode(this->cal_pick_list_, LV_SCROLLBAR_MODE_OFF);
  this->calendar_pick_fill_();
  dragbar_attach(frame, this->cal_pick_list_, dim);
  // Cancel, Save
  auto bottom = [&](const char *key, uint32_t bg, uint32_t colour, int right) {
    lv_obj_t *b = lv_button_create(d);
    lv_obj_remove_style_all(b);
    lv_obj_set_size(b, 160, 48);
    lv_obj_set_style_radius(b, 10, 0);
    lv_obj_set_style_bg_opa(b, LV_OPA_COVER, 0);
    lv_obj_set_style_bg_color(b, lv_color_hex(bg), 0);
    lv_obj_align(b, LV_ALIGN_BOTTOM_RIGHT, -right, -14);
    lv_obj_t *l = text(b, this->fonts_.name, colour);
    lv_label_set_text(l, this->rt_->t(key).c_str());
    lv_obj_center(l);
    return b;
  };
  lv_obj_add_event_cb(
      bottom("common.cancel", button_c, fg, 196),
      [](lv_event_t *e) { static_cast<Board *>(lv_event_get_user_data(e))->close_dialog_(); }, LV_EVENT_CLICKED,
      this);
  lv_obj_add_event_cb(
      bottom("common.save", accent, this->color_("onAccent", 0xFFFFFF), 18),
      [](lv_event_t *e) {
        auto *self = static_cast<Board *>(lv_event_get_user_data(e));
        auto q = [](const std::string &s) {
          std::string out = "\"";
          for (char c : s) {
            if (c == '"' || c == '\\')
              out += '\\';
            out += c;
          }
          return out + "\"";
        };
        std::string cals = "[";
        for (size_t i = 0; i < self->cal_pick_.size(); i++)
          cals += (i ? "," : "") + q(self->cal_pick_[i]);
        cals += "]";
        const int slot = self->cal_pick_slot_;
        const std::string data = "{\"area\":" + q(self->area_) + ",\"layout\":" + q(self->layout_) +
                                 ",\"slot\":" + std::to_string(slot) + ",\"kind\":\"calendar\",\"calendars\":" + cals +
                                 ",\"show_names\":" + (self->cal_pick_names_ ? "true" : "false") + "}";
        self->rt_->actions().call("room_tiles.set_tile", "", data);
        self->wait_for_({slot});
        self->close_dialog_();
      },
      LV_EVENT_CLICKED, this);
}

void Board::calendar_pick_fill_() {
  if (this->cal_pick_list_ == nullptr || this->model_ == nullptr)
    return;
  lv_obj_clean(this->cal_pick_list_);
  const uint32_t fg = this->color_("text", 0xFFFFFF), dim = this->color_("textSecondary", 0x9E9E9E);
  const auto &all = this->model_->calendars;
  if (all.empty()) {
    lv_obj_t *l = text(this->cal_pick_list_, this->fonts_.roll, dim);
    lv_label_set_text(l, this->rt_->t("tile_editor.no_calendars").c_str());
    lv_obj_set_width(l, 600);
    lv_label_set_long_mode(l, LV_LABEL_LONG_MODE_WRAP);
    lv_obj_set_pos(l, 12, 12);
    return;
  }
  const bool full = (int) this->cal_pick_.size() >= MAX_TILE_CALENDARS;
  int y = 2;
  for (size_t i = 0; i < all.size(); i++) {
    const auto at = std::find(this->cal_pick_.begin(), this->cal_pick_.end(), all[i].first);
    const int ticked = at == this->cal_pick_.end() ? -1 : (int) (at - this->cal_pick_.begin());
    lv_obj_t *row = lv_button_create(this->cal_pick_list_);
    lv_obj_remove_style_all(row);
    lv_obj_set_size(row, 620, 48);
    lv_obj_set_pos(row, 6, y);
    lv_obj_set_style_radius(row, 10, 0);
    lv_obj_set_style_bg_opa(row, LV_OPA_COVER, 0);
    lv_obj_set_style_bg_color(row, lv_color_hex(this->color_("dialog", 0x2A2A2A)), 0);
    lv_obj_set_style_opa(row, ticked < 0 && full ? LV_OPA_40 : LV_OPA_COVER, 0);
    lv_obj_set_user_data(row, (void *) (intptr_t) i);
    lv_obj_t *dt = dot(row, 14, ticked >= 0 ? cal_color(ticked) : this->color_("dialog", 0x2A2A2A));
    lv_obj_set_style_border_width(dt, 1, 0);
    lv_obj_set_style_border_color(dt, lv_color_hex(this->color_("tileBorder", 0x4A4A4A)), 0);
    lv_obj_align(dt, LV_ALIGN_LEFT_MID, 12, 0);
    lv_obj_t *l = text(row, this->fonts_.name, fg);
    lv_label_set_text(l, this->calendar_text_(all[i].second.empty() ? all[i].first : all[i].second, this->fonts_.name).c_str());
    one_line(l, this->fonts_.name);
    lv_obj_set_width(l, 480);
    lv_obj_align(l, LV_ALIGN_LEFT_MID, 40, 0);
    lv_obj_t *sw = lv_switch_create(row);
    lv_obj_set_size(sw, 46, 26);
    lv_obj_remove_flag(sw, LV_OBJ_FLAG_CLICKABLE);
    lv_obj_set_style_bg_color(sw, lv_color_hex(this->color_("button", 0x3A3A3A)), 0);
    lv_obj_set_style_bg_opa(sw, LV_OPA_COVER, 0);
    lv_obj_set_style_bg_color(sw, lv_color_hex(this->color_("accent", 0x4B9EF3)),
                              (lv_style_selector_t) LV_PART_INDICATOR | LV_STATE_CHECKED);
    lv_obj_set_style_bg_color(sw, lv_color_hex(0xFFFFFF), LV_PART_KNOB);
    lv_obj_align(sw, LV_ALIGN_RIGHT_MID, -12, 0);
    if (ticked >= 0)
      lv_obj_add_state(sw, LV_STATE_CHECKED);
    lv_obj_add_event_cb(
        row,
        [](lv_event_t *e) {
          auto *self = static_cast<Board *>(lv_event_get_user_data(e));
          if (self->model_ == nullptr)
            return;
          const size_t i = (size_t) (intptr_t) lv_obj_get_user_data(static_cast<lv_obj_t *>(lv_event_get_current_target(e)));
          if (i >= self->model_->calendars.size())
            return;
          const std::string &id = self->model_->calendars[i].first;
          auto at = std::find(self->cal_pick_.begin(), self->cal_pick_.end(), id);
          if (at != self->cal_pick_.end())
            self->cal_pick_.erase(at);
          else if ((int) self->cal_pick_.size() < MAX_TILE_CALENDARS)
            self->cal_pick_.push_back(id);
          lv_async_call(
              [](void *p) {
                auto *b = static_cast<Board *>(p);
                const int32_t top = b->cal_pick_list_ != nullptr ? lv_obj_get_scroll_y(b->cal_pick_list_) : 0;
                b->calendar_pick_fill_();
                if (b->cal_pick_list_ != nullptr) {
                  lv_obj_update_layout(b->cal_pick_list_);
                  lv_obj_scroll_to_y(b->cal_pick_list_, top, LV_ANIM_OFF);
                }
              },
              self);
        },
        LV_EVENT_CLICKED, this);
    y += 52;
  }
}

// ---- the idle page's calendar part ---------------------------------------------------

// MIRRORED: frontend/src/idle-page.ts agenda - a change here must be made there too.
// The calendar part's rows: today's heading, the rest of today (Now for one
// going on; none left: "Nothing more today"), then tomorrow's heading and
// its events (none: no heading)
struct AgendaRow {
  std::string day;      // a heading
  const CalEvent *event{nullptr};
  std::string time;     // "3:00 PM" / "Now" / "All day"
  bool none{false};
};
static std::vector<AgendaRow> agenda(RoomTiles *rt, const std::vector<CalEvent> &events, const std::string &now) {
  const std::string today = now.substr(0, 10), tomorrow = next_day(today);
  std::vector<AgendaRow> rows;
  rows.push_back({rt->t("calendar.today")});
  const size_t first = rows.size();
  for (const auto &e : events)
    if (on_day(e, today) && !ended(e, now))
      rows.push_back({"", &e, !e.all_day && e.start <= now ? rt->t("calendar.now") : event_time(rt, e, today)});
  if (rows.size() == first) {
    AgendaRow none;
    none.none = true;
    rows.push_back(none);
  }
  bool heading = false;
  for (const auto &e : events)
    if (on_day(e, tomorrow)) {
      if (!heading)
        rows.push_back({rt->t("calendar.tomorrow")});
      heading = true;
      rows.push_back({"", &e, event_time(rt, e, tomorrow)});
    }
  return rows;
}

std::string Board::idle_parts_key(const std::string &weather,
                                  const std::vector<std::pair<std::string, std::string>> &calendars) const {
  auto &st = this->rt_->states();
  std::string key = wall_clock();  // (the minute: Now, what's left of today)
  if (!weather.empty()) {
    const std::string helper = weather_helper_(weather);
    for (const char *a : {"now", "hours", "days"})
      key += "|" + st.get(helper, a);
  }
  for (const auto &c : calendars)
    key += "|" + st.get(events_sensor(c.first), "events");
  return key;
}

// MIRRORED: frontend/src/idle-page.ts RtIdlePage _calendar - a change here must be made there too.
// The idle page's calendar part: the agenda's rows (40 px each) as many as
// fit in `box` (w x h) - a heading with nothing under it left off; each
// event: its calendar's dot, its time, its name ("Busy" with Times only).
// No calendars picked for the home: a hint.
void Board::build_idle_agenda(lv_obj_t *box, int w, int h, const std::vector<std::pair<std::string, std::string>> &calendars,
                              bool times_only) {
  static const int ROW_H = 40;  // (idle-page.ts ROW_PX)
  const uint32_t fg = this->color_("text", 0xFFFFFF), dim = this->color_("textSecondary", 0x9E9E9E);
  auto line = [&](const std::string &s, const lv_font_t *font, uint32_t colour, int x, int y, int lw) {
    lv_obj_t *l = text(box, font, colour);
    lv_label_set_text(l, s.c_str());
    one_line(l, font);
    lv_obj_set_width(l, std::max(20, lw));
    lv_obj_set_pos(l, x, y + (ROW_H - lv_font_get_line_height(font)) / 2);
    return l;
  };
  if (calendars.empty()) {
    lv_obj_t *l = text(box, this->fonts_.name, dim);
    lv_label_set_text(l, this->rt_->t("idle.pick_calendars_panel").c_str());
    lv_label_set_long_mode(l, LV_LABEL_LONG_MODE_WRAP);
    lv_obj_set_width(l, w);
    lv_obj_set_pos(l, 0, 8);
    return;
  }
  const std::string now = wall_clock();
  if (now.empty())
    return;  // (the time not known yet)
  std::vector<CalEvent> events;
  auto &st = this->rt_->states();
  for (size_t i = 0; i < calendars.size(); i++)
    parse_events(st.get(events_sensor(calendars[i].first), "events"), (int) i, events);
  sort_events(events);
  auto rows = agenda(this->rt_, events, now);
  const size_t fit = (size_t) std::max(1, h / ROW_H);
  if (rows.size() > fit)
    rows.resize(fit);
  if (!rows.empty() && !rows.back().day.empty())
    rows.pop_back();  // (a heading with nothing under it)
  // (the times' column: as wide as its widest, at most 40 %)
  int time_w = 0;
  for (const auto &r : rows)
    if (r.event != nullptr) {
      lv_point_t size;
      lv_text_get_size(&size, r.time.c_str(), this->fonts_.name, 0, 0, LV_COORD_MAX, LV_TEXT_FLAG_NONE);
      time_w = std::max(time_w, (int) size.x);
    }
  time_w = std::min(time_w, w * 2 / 5);
  int y = 0;
  for (const auto &r : rows) {
    if (!r.day.empty()) {
      line(upper(r.day), this->fonts_.roll_mid_s, dim, 0, y, w);
    } else if (r.none) {
      line(this->rt_->t("idle.nothing_today"), this->fonts_.name, dim, 0, y, w);
    } else {
      lv_obj_t *d = dot(box, 10, cal_color(r.event->cal));
      lv_obj_set_pos(d, 0, y + (ROW_H - 10) / 2);
      line(r.time, this->fonts_.name, dim, 20, y, time_w);
      const std::string name = times_only ? this->rt_->t("calendar.busy") : this->calendar_text_(r.event->name, this->fonts_.name);
      line(name, this->fonts_.name, fg, 20 + time_w + 16, y, w - (20 + time_w + 16));
    }
    y += ROW_H;
  }
}

}  // namespace esphome::room_tiles
