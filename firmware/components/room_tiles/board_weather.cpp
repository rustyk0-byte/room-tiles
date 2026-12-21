// Room Tiles panel: the weather tile and its forecast. A weather tile's
// entity is the HA weather entity (only "unavailable" is read from it); what
// it shows comes from Room Tiles' own sensor for it (helper_entity_ -
// custom_components/room_tiles/weather.py works the texts out once, for the
// panels and the dashboard alike):
//   now:    "icon|temperature|high|low|unit"
//   hours:  "hour,icon,temperature,chance;..."  (the next 12 hours; chance of
//           rain / snow in %, only on an hour whose icon shows it)
//   days:   "weekday,icon,high,low;..."   (today + 6 days; weekday 0 = Sunday)
//   credit: the weather provider's own line
// MIRRORED: frontend/src/weather.ts - a change here must be made there too.

#include <cmath>
#include <cstdlib>
#include <string>
#include <vector>

#include <tuple>

#include "board.h"
#include "room_tiles.h"

namespace esphome::room_tiles {

// MIRRORED: frontend/src/weather.ts weatherArt (the small picture in the forecast's rows) - a change here must be made there too.
// The 12 icons: their pictures (tile, 6x3 tile, forecast - the last two from
// the theme's small picture when it has one) and their words.
// (The words' keys are written out whole: the panel's string pack carries
// only the keys its source names.)
struct WeatherIcon {
  const char *name;
  AssetId big, small, cell;
  const char *word;
};
static const WeatherIcon WEATHER_ICONS[] = {
    {"sunny", IMG_WEATHER_SUNNY, IMG_WEATHER_SUNNY_S, IMG_WEATHER_SUNNY_D, "weather.sunny"},
    {"clear_night", IMG_WEATHER_CLEAR_NIGHT, IMG_WEATHER_CLEAR_NIGHT_S, IMG_WEATHER_CLEAR_NIGHT_D, "weather.clear_night"},
    {"partly_cloudy", IMG_WEATHER_PARTLY_CLOUDY, IMG_WEATHER_PARTLY_CLOUDY_S, IMG_WEATHER_PARTLY_CLOUDY_D,
     "weather.partly_cloudy"},
    {"partly_cloudy_night", IMG_WEATHER_PARTLY_CLOUDY_NIGHT, IMG_WEATHER_PARTLY_CLOUDY_NIGHT_S,
     IMG_WEATHER_PARTLY_CLOUDY_NIGHT_D, "weather.partly_cloudy_night"},
    {"cloudy", IMG_WEATHER_CLOUDY, IMG_WEATHER_CLOUDY_S, IMG_WEATHER_CLOUDY_D, "weather.cloudy"},
    {"fog", IMG_WEATHER_FOG, IMG_WEATHER_FOG_S, IMG_WEATHER_FOG_D, "weather.fog"},
    {"rainy", IMG_WEATHER_RAINY, IMG_WEATHER_RAINY_S, IMG_WEATHER_RAINY_D, "weather.rainy"},
    {"snowy", IMG_WEATHER_SNOWY, IMG_WEATHER_SNOWY_S, IMG_WEATHER_SNOWY_D, "weather.snowy"},
    {"sleet", IMG_WEATHER_SLEET, IMG_WEATHER_SLEET_S, IMG_WEATHER_SLEET_D, "weather.sleet"},
    {"lightning", IMG_WEATHER_LIGHTNING, IMG_WEATHER_LIGHTNING_S, IMG_WEATHER_LIGHTNING_D, "weather.lightning"},
    {"windy", IMG_WEATHER_WINDY, IMG_WEATHER_WINDY_S, IMG_WEATHER_WINDY_D, "weather.windy"},
    {"exceptional", IMG_WEATHER_EXCEPTIONAL, IMG_WEATHER_EXCEPTIONAL_S, IMG_WEATHER_EXCEPTIONAL_D,
     "weather.exceptional"},
};

static const WeatherIcon *weather_icon(const std::string &name) {
  for (const auto &w : WEATHER_ICONS)
    if (name == w.name)
      return &w;
  return nullptr;
}

// MIRRORED: custom_components/room_tiles/weather.py ICONS / NIGHT / icon() and
// frontend/src/weather.ts conditionIcon - a change here must be made there too.
// HA's 15 conditions on Room Tiles' 12 icons (close ones share one)
std::string weather_icon_for(const std::string &condition, bool night) {
  static const char *const ICONS[][2] = {
      {"sunny", "sunny"},       {"clear-night", "clear_night"}, {"partlycloudy", "partly_cloudy"},
      {"cloudy", "cloudy"},     {"fog", "fog"},                 {"rainy", "rainy"},
      {"pouring", "rainy"},     {"snowy", "snowy"},             {"snowy-rainy", "sleet"},
      {"hail", "sleet"},        {"lightning", "lightning"},     {"lightning-rainy", "lightning"},
      {"windy", "windy"},       {"windy-variant", "windy"},     {"exceptional", "exceptional"},
  };
  for (const auto &c : ICONS)
    if (condition == c[0]) {
      const std::string name = c[1];
      if (night && name == "sunny")
        return "clear_night";
      if (night && name == "partly_cloudy")
        return "partly_cloudy_night";
      return name;
    }
  return "";
}

// MIRRORED: weather.py _num (Python's round: a half to the even number) and
// frontend/src/weather.ts wholeDegrees - a change here must be made there too.
std::string whole_degrees(const std::string &v) {
  if (v.empty())
    return "";
  char *end = nullptr;
  const double n = strtod(v.c_str(), &end);
  if (end == v.c_str() || *end != '\0' || !std::isfinite(n))
    return "";
  const double r = std::nearbyint(n);  // (the default rounding: a half to the even number)
  return std::to_string((long) r == 0 ? 0L : (long) r);
}

const lv_image_dsc_t *weather_picture(RoomTiles *rt, const std::string &icon, bool small) {
  const WeatherIcon *w = weather_icon(icon);
  return w != nullptr ? rt->image(small ? w->small : w->big) : nullptr;
}

static std::vector<std::string> split(const std::string &s, char sep) {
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

static bool is_number(const std::string &s) {
  if (s.empty())
    return false;
  for (char c : s)
    if (c < '0' || c > '9')
      return false;
  return true;
}

// weather.ts degrees: "72°" ("--" when there's none)
static std::string degrees(const std::string &v) { return v.empty() ? "--" : v + "°"; }

static void replace_all(std::string &s, const char *key, const std::string &with) {
  const std::string k = key;
  for (size_t at = s.find(k); at != std::string::npos; at = s.find(k, at + with.size()))
    s.replace(at, k.size(), with);
}

static lv_obj_t *text(lv_obj_t *parent, const std::string &s, const lv_font_t *font, uint32_t colour) {
  lv_obj_t *l = lv_label_create(parent);
  lv_label_set_text(l, s.c_str());
  lv_obj_set_style_text_font(l, font, 0);
  lv_obj_set_style_text_color(l, lv_color_hex(colour), 0);
  return l;
}

// weather.ts helperEntity / HOME_WEATHER (weather.py helper_entity) - Home
// weather (its tile, the idle page) is its own sensor
std::string Board::weather_helper_(const std::string &weather) {
  if (weather == "sensor.room_tiles_home_weather")
    return weather;
  const size_t dot = weather.find('.');
  return "sensor.room_tiles_weather_" + (dot == std::string::npos ? weather : weather.substr(dot + 1));
}

// weather.ts conditionWord
std::string Board::weather_word_(const std::string &icon) const {
  const WeatherIcon *w = weather_icon(icon);
  return w != nullptr ? this->rt_->t(w->word) : "";
}

// weather.ts highLow: "H 74° L 62°" (empty without both)
std::string Board::weather_high_low_(const std::string &high, const std::string &low) const {
  if (high.empty() || low.empty())
    return "";
  std::string s = this->rt_->t("weather.high_low");
  replace_all(s, "{high}", high);
  replace_all(s, "{low}", low);
  return s;
}

// MIRRORED: frontend/src/room-tiles-panel.ts _renderTile (kind "weather": .wx-*) - a change here must be made there too.
// The weather now: its picture left, the temperature beside it, the word and
// today's high / low under them; a tap anywhere: the forecast.
void Board::build_weather_(TileView &tv) {
  const float k = tv.big ? 1.0f : 0.68f;
  auto px = [k](int v) { return (int) (v * k + 0.5f); };
  const int w = tv.big ? 198 : 164;
  lv_obj_add_flag(tv.box, LV_OBJ_FLAG_CLICKABLE);
  lv_obj_add_event_cb(tv.box, &Board::on_tap_, LV_EVENT_CLICKED, &tv);
  tv.weather_sensor = weather_helper_(tv.entity);
  tv.wx_icon = lv_image_create(tv.box);
  lv_obj_set_pos(tv.wx_icon, px(10), px(56));
  lv_obj_add_flag(tv.wx_icon, LV_OBJ_FLAG_HIDDEN);
  tv.wx_temp = text(tv.box, "", tv.big ? this->fonts_.thermo : this->fonts_.thermo_s, this->color_("text", 0xFFFFFF));
  lv_obj_set_width(tv.wx_temp, w - px(96) - px(8));
  lv_obj_set_style_text_align(tv.wx_temp, LV_TEXT_ALIGN_CENTER, 0);
  lv_obj_set_pos(tv.wx_temp, px(96), px(70));
  const lv_font_t *small = tv.big ? this->fonts_.roll : this->fonts_.roll_s;
  tv.wx_cond = text(tv.box, "", small, this->color_("text", 0xFFFFFF));
  tv.wx_hl = text(tv.box, "", small, this->color_("textSecondary", 0x9E9E9E));
  for (lv_obj_t *l : {tv.wx_cond, tv.wx_hl}) {
    lv_obj_set_width(l, w - 2 * px(8));
    lv_label_set_long_mode(l, LV_LABEL_LONG_MODE_DOTS);
    lv_obj_set_style_text_align(l, LV_TEXT_ALIGN_CENTER, 0);
  }
  lv_obj_set_pos(tv.wx_cond, px(8), px(150));
  lv_obj_set_pos(tv.wx_hl, px(8), px(180));
}

void Board::paint_weather_(TileView &tv) {
  if (tv.wx_temp == nullptr)
    return;
  const auto f = split(this->rt_->states().get(tv.weather_sensor, "now"), '|');
  auto at = [&f](size_t i) { return i < f.size() ? f[i] : std::string(); };
  const WeatherIcon *w = weather_icon(at(0));
  const lv_image_dsc_t *img = w != nullptr ? this->rt_->image(tv.big ? w->big : w->small) : nullptr;
  if (img == nullptr) {
    lv_obj_add_flag(tv.wx_icon, LV_OBJ_FLAG_HIDDEN);
  } else {
    if (lv_image_get_src(tv.wx_icon) != img)
      lv_image_set_src(tv.wx_icon, img);
    lv_obj_remove_flag(tv.wx_icon, LV_OBJ_FLAG_HIDDEN);
  }
  lv_label_set_text(tv.wx_temp, degrees(at(1)).c_str());
  lv_label_set_text(tv.wx_cond, this->weather_word_(at(0)).c_str());
  lv_label_set_text(tv.wx_hl, this->weather_high_low_(at(2), at(3)).c_str());
}

// weather.ts (the hours' chance): "40%" / "40 %"
std::string Board::weather_chance_(const std::string &chance) const {
  std::string s = this->rt_->t("weather.chance");
  if (s == "weather.chance")
    s = "{chance}%";
  replace_all(s, "{chance}", chance);
  return s;
}

// weather.ts hourLabel: "3 PM" / "15:00" (the clock's 12 / 24-hour rule)
std::string Board::weather_hour_(int hour) const {
  char buf[24];
  if (!this->rt_->hours12()) {
    snprintf(buf, sizeof(buf), "%02d:00", hour);
    return buf;
  }
  std::string ampm = this->rt_->t(hour < 12 ? "clock.am" : "clock.pm");
  if (ampm == "clock.am" || ampm == "clock.pm")
    ampm = hour < 12 ? "AM" : "PM";
  snprintf(buf, sizeof(buf), "%d %s", hour % 12 == 0 ? 12 : hour % 12, ampm.c_str());
  return buf;
}

// weather.ts dayLabel: "Today", else the weekday's first three letters
std::string Board::weather_day_(int wday, bool first) const {
  if (first)
    return this->rt_->t("weather.today");
  const auto names = split(this->rt_->t("clock.weekdays"), ',');
  if (wday < 0 || wday >= (int) names.size())
    return "";
  // (three letters, not bytes: "Sá" is three bytes)
  const std::string &n = names[wday];
  size_t end = 0;
  for (int letters = 0; end < n.size() && letters < 3; letters++) {
    end++;
    while (end < n.size() && (((unsigned char) n[end]) & 0xC0) == 0x80)
      end++;
  }
  return n.substr(0, end);
}

// MIRRORED: frontend/src/weather.ts RtWeather (its layout) - a change here must be made there too.
// The forecast: the weather now (picture, temperature, word, high / low),
// the next 12 hours and the next 7 days in rows of cells, the provider's
// line. A wall panel: a dialog; the round panel: its page (one column).
// Drawn again when the forecast changes (entity_changed).
void Board::open_weather_(const std::string &entity, const std::string &title) {
  const bool round = this->strip_;
  lv_obj_t *d = round ? this->strip_page_(title) : this->dialog_(780, 442, title);
  this->wx_entity_ = entity;  // (after dialog_: it closes any other dialog - and clears this)
  this->wx_title_ = title;
  auto &st = this->rt_->states();
  const std::string helper = weather_helper_(entity);
  const uint32_t fg = this->color_("text", 0xFFFFFF), dim = this->color_("textSecondary", 0x9E9E9E),
                 line = this->color_("tileBorder", 0x4A4A4A);
  const auto now = split(st.get(helper, "now"), '|');
  auto at = [&now](size_t i) { return i < now.size() ? now[i] : std::string(); };
  struct Cell {
    std::string label, icon, a, b;  // (b: a day's low, an hour's chance of rain / snow)
  };
  std::vector<Cell> hours, days;
  for (const auto &e : split(st.get(helper, "hours"), ';')) {
    const auto f = split(e, ',');
    if (f.size() >= 3 && is_number(f[0]))
      hours.push_back({this->weather_hour_(atoi(f[0].c_str())), f[1], f[2], f.size() >= 4 ? f[3] : ""});
  }
  for (const auto &e : split(st.get(helper, "days"), ';')) {
    const auto f = split(e, ',');
    if (f.size() >= 4 && f[0].size() == 1 && f[0][0] >= '0' && f[0][0] <= '6')
      days.push_back({this->weather_day_(f[0][0] - '0', days.empty()), f[1], f[2], f[3]});
  }
  const std::string credit = st.get(helper, "credit");
  auto picture = [&](lv_obj_t *parent, const std::string &icon, bool cell) -> lv_obj_t * {
    const WeatherIcon *w = weather_icon(icon);
    const lv_image_dsc_t *img = w != nullptr ? this->rt_->image(cell ? w->cell : w->big) : nullptr;
    if (img == nullptr)
      return nullptr;
    lv_obj_t *i = lv_image_create(parent);
    lv_image_set_src(i, img);
    return i;
  };

  if (round) {
    // one column: the weather now, then a row per hour and per day
    const int W = 300;
    int y = 0;
    if (lv_obj_t *i = picture(d, at(0), false))
      lv_obj_set_pos(i, 40, y);
    lv_obj_t *t = text(d, degrees(at(1)), this->fonts_.thermo, fg);
    lv_obj_set_pos(t, 140, y + 16);
    y += 84;
    auto line_of = [&](const std::string &s, uint32_t colour) {
      if (s.empty())
        return;
      lv_obj_t *l = text(d, s, this->fonts_.name, colour);
      lv_obj_set_width(l, W);
      lv_obj_set_style_text_align(l, LV_TEXT_ALIGN_CENTER, 0);
      lv_obj_set_pos(l, 0, y);
      y += 30;
    };
    line_of(this->weather_word_(at(0)), fg);
    line_of(this->weather_high_low_(at(2), at(3)), dim);
    auto row = [&](const Cell &c, bool day) {
      y += 6;
      lv_obj_t *rule = lv_obj_create(d);
      lv_obj_remove_style_all(rule);
      lv_obj_set_size(rule, W, 1);
      lv_obj_set_style_bg_color(rule, lv_color_hex(line), 0);
      lv_obj_set_style_bg_opa(rule, LV_OPA_COVER, 0);
      lv_obj_set_pos(rule, 0, y);
      lv_obj_t *l = text(d, c.label, this->fonts_.name, dim);
      lv_obj_set_pos(l, 10, y + 14);
      if (lv_obj_t *i = picture(d, c.icon, true))
        lv_obj_set_pos(i, 120, y + 6);
      lv_obj_t *a = text(d, degrees(c.a), this->fonts_.name, fg);
      lv_obj_align(a, LV_ALIGN_TOP_RIGHT, day ? -76 : -10, y + 14);
      if (!day && !c.b.empty()) {  // (an hour: its chance of rain / snow beside its picture)
        lv_obj_t *ch = text(d, this->weather_chance_(c.b), this->fonts_.name, dim);
        lv_obj_set_pos(ch, 172, y + 14);
      }
      if (day) {
        lv_obj_t *b = text(d, degrees(c.b), this->fonts_.name, dim);
        lv_obj_align(b, LV_ALIGN_TOP_RIGHT, -10, y + 14);
      }
      y += 52;
    };
    for (const auto &c : hours)
      row(c, false);
    for (const auto &c : days)
      row(c, true);
    if (!credit.empty()) {
      lv_obj_t *l = text(d, credit, this->fonts_.roll, dim);
      lv_obj_set_width(l, W);
      lv_label_set_long_mode(l, LV_LABEL_LONG_MODE_WRAP);
      lv_obj_set_style_text_align(l, LV_TEXT_ALIGN_CENTER, 0);
      lv_obj_set_pos(l, 0, y + 10);
    }
    // its X under the column, as the settings page's
    lv_obj_set_height(d, 300);
    lv_obj_align(d, LV_ALIGN_CENTER, 0, 6);
    lv_obj_t *x = bar_button(this->scrim_, this->color_("button", 0x333333), line, 10);
    lv_obj_align(x, LV_ALIGN_BOTTOM_MID, 0, -24);
    lv_obj_add_event_cb(
        x,
        [](lv_event_t *e) {
          lv_async_call([](void *p) { static_cast<Board *>(p)->close_dialog_(); }, lv_event_get_user_data(e));
        },
        LV_EVENT_CLICKED, this);
    lv_obj_t *g = text(x, "\U000F0156", this->fonts_.glyph, fg);  // mdi:close
    lv_obj_center(g);
    return;
  }

  // a wall panel: the weather now, then the hours' and the days' rows of cells
  const int X0 = 18, W = 780 - 2 * X0;
  int y = 62;
  if (lv_obj_t *i = picture(d, at(0), false))
    lv_obj_set_pos(i, X0, y);
  lv_obj_t *temp = text(d, degrees(at(1)), this->fonts_.thermo, fg);
  lv_obj_set_pos(temp, X0 + 94, y + 14);
  lv_obj_update_layout(temp);
  const int wx = X0 + 94 + lv_obj_get_width(temp) + 14;
  lv_obj_t *cond = text(d, this->weather_word_(at(0)), this->fonts_.name, fg);
  lv_obj_set_pos(cond, wx, y + 14);
  lv_obj_t *hl = text(d, this->weather_high_low_(at(2), at(3)), this->fonts_.roll, dim);
  lv_obj_set_pos(hl, wx, y + 46);
  y += 88;
  auto strip = [&](const std::vector<Cell> &cells, bool day) {
    if (cells.empty())
      return;
    lv_obj_t *rule = lv_obj_create(d);
    lv_obj_remove_style_all(rule);
    lv_obj_set_size(rule, W, 1);
    lv_obj_set_style_bg_color(rule, lv_color_hex(line), 0);
    lv_obj_set_style_bg_opa(rule, LV_OPA_COVER, 0);
    lv_obj_set_pos(rule, X0, y);
    const int n = (int) cells.size(), cw = W / (day ? 7 : 12);
    for (int i = 0; i < n; i++) {
      const Cell &c = cells[i];
      const int cx = X0 + i * cw;
      auto centered = [&](const std::string &s, uint32_t colour, int top, bool bold = false) {
        lv_obj_t *l = text(d, s, bold ? this->fonts_.roll_mid_s : this->fonts_.roll, colour);
        lv_obj_set_width(l, cw);
        lv_obj_set_style_text_align(l, LV_TEXT_ALIGN_CENTER, 0);
        lv_obj_set_pos(l, cx, top);
      };
      centered(c.label, dim, y + 8);
      if (lv_obj_t *img = picture(d, c.icon, true))
        lv_obj_set_pos(img, cx + (cw - 40) / 2, y + 30);
      centered(degrees(c.a), fg, y + 72, true);
      if (day)
        centered(degrees(c.b), dim, y + 94);
      else if (!c.b.empty())  // (an hour: its chance of rain / snow)
        centered(this->weather_chance_(c.b), dim, y + 94);
    }
    y += 122;
  };
  strip(hours, false);
  strip(days, true);
  if (!credit.empty()) {
    lv_obj_t *l = text(d, credit, this->fonts_.roll_s, dim);
    lv_obj_set_width(l, W);
    lv_label_set_long_mode(l, LV_LABEL_LONG_MODE_DOTS);
    lv_obj_set_pos(l, X0, y + 4);
  }
}

// MIRRORED: frontend/src/idle-page.ts RtIdlePage _weather - a change here must be made there too.
// The idle page's weather part: the weather now (picture, temperature, word,
// high / low), the next hours (with their chance of rain / snow) and (where
// there's room) the next days in rows of cells - in the middle of `box` (w x h).
void Board::build_idle_weather(lv_obj_t *box, int w, int h, const std::string &weather, bool days) {
  static const int HOURS = 6, DAYS = 5;  // (idle-page.ts HOURS / DAYS)
  auto &st = this->rt_->states();
  const std::string helper = weather_helper_(weather);
  const uint32_t fg = this->color_("text", 0xFFFFFF), dim = this->color_("textSecondary", 0x9E9E9E),
                 line = this->color_("tileBorder", 0x4A4A4A);
  const auto now = split(st.get(helper, "now"), '|');
  auto at = [&now](size_t i) { return i < now.size() ? now[i] : std::string(); };
  struct Cell {
    std::string label, icon, a, b;  // (b: a day's low, an hour's chance of rain / snow)
  };
  std::vector<Cell> hours, day_cells;
  bool chance = false;  // (an hour with a chance of rain / snow: a line more under the hours)
  for (const auto &e : split(st.get(helper, "hours"), ';')) {
    const auto f = split(e, ',');
    if (f.size() >= 3 && is_number(f[0]) && (int) hours.size() < HOURS) {
      hours.push_back({this->weather_hour_(atoi(f[0].c_str())), f[1], f[2], f.size() >= 4 ? f[3] : ""});
      chance = chance || !hours.back().b.empty();
    }
  }
  if (days)
    for (const auto &e : split(st.get(helper, "days"), ';')) {
      const auto f = split(e, ',');
      if (f.size() >= 4 && f[0].size() == 1 && f[0][0] >= '0' && f[0][0] <= '6' && (int) day_cells.size() < DAYS)
        day_cells.push_back({this->weather_day_(f[0][0] - '0', day_cells.empty()), f[1], f[2], f[3]});
    }
  const int now_h = 88, hours_h = hours.empty() ? 0 : chance ? 122 : 104, days_h = day_cells.empty() ? 0 : 126;
  // (in the middle; with the chances, into the part's padding where it's tight
  // - the weather over the calendar - counting the hours' chance line as the end)
  const int tail = chance && days_h == 0 ? 122 - 113 : 0;
  int y = std::max(chance ? -12 : 0, (h - now_h - hours_h - days_h + tail) / 2);
  // the weather now
  const WeatherIcon *wi = weather_icon(at(0));
  if (const lv_image_dsc_t *img = wi != nullptr ? this->rt_->image(wi->big) : nullptr) {
    lv_obj_t *i = lv_image_create(box);
    lv_image_set_src(i, img);
    lv_obj_set_pos(i, 0, y);
  }
  lv_obj_t *temp = text(box, degrees(at(1)), this->fonts_.thermo, fg);
  lv_obj_set_pos(temp, 94, y + 14);
  lv_obj_update_layout(temp);
  const int wx = 94 + lv_obj_get_width(temp) + 14;
  // (the word and high / low beside it: one line each, "..." when too long)
  auto beside = [&](const std::string &s, const lv_font_t *font, uint32_t colour, int dy) {
    lv_obj_t *l = text(box, s, font, colour);
    lv_label_set_long_mode(l, LV_LABEL_LONG_MODE_DOTS);
    lv_obj_set_size(l, std::max(40, w - wx), lv_font_get_line_height(font));
    lv_obj_set_pos(l, wx, y + dy);
  };
  beside(this->weather_word_(at(0)), this->fonts_.name, fg, 14);
  beside(this->weather_high_low_(at(2), at(3)), this->fonts_.roll, dim, 46);
  y += now_h;
  // the hours' and the days' rows of cells
  auto strip = [&](const std::vector<Cell> &cells, int n, bool day) {
    if (cells.empty())
      return;
    lv_obj_t *rule = lv_obj_create(box);
    lv_obj_remove_style_all(rule);
    lv_obj_set_size(rule, w, 1);
    lv_obj_set_style_bg_color(rule, lv_color_hex(line), 0);
    lv_obj_set_style_bg_opa(rule, LV_OPA_COVER, 0);
    lv_obj_set_pos(rule, 0, y);
    const int cw = w / n;
    for (int i = 0; i < (int) cells.size(); i++) {
      const Cell &c = cells[i];
      const int cx = i * cw;
      auto centered = [&](const std::string &s, uint32_t colour, int top, bool bold = false) {
        lv_obj_t *l = text(box, s, bold ? this->fonts_.roll_mid_s : this->fonts_.roll, colour);
        lv_obj_set_width(l, cw);
        lv_obj_set_style_text_align(l, LV_TEXT_ALIGN_CENTER, 0);
        lv_obj_set_pos(l, cx, top);
      };
      centered(c.label, dim, y + 8);
      const WeatherIcon *ci = weather_icon(c.icon);
      if (const lv_image_dsc_t *img = ci != nullptr ? this->rt_->image(ci->cell) : nullptr) {
        lv_obj_t *im = lv_image_create(box);
        lv_image_set_src(im, img);
        lv_obj_set_pos(im, cx + (cw - 40) / 2, y + 30);
      }
      centered(degrees(c.a), fg, y + 74, true);
      if (day)
        centered(degrees(c.b), dim, y + 96);
      else if (!c.b.empty())  // (an hour: its chance of rain / snow)
        centered(this->weather_chance_(c.b), dim, y + 94);
    }
    y += day ? days_h : hours_h;
  };
  strip(hours, HOURS, false);
  strip(day_cells, DAYS, true);
}

}  // namespace esphome::room_tiles
