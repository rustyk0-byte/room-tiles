// Room Tiles panel: a room photo - the map screen in photo mode (the
// dashboard's map view showing a photo: frontend/src/map.ts `photo`). The
// photo's picture under its markers; the markers, their pop-ups, the photo
// links, the top bar's Help / settings / X work as on the map. Never zoomed
// (the picture is exactly the area: photos.py view_box for the panel's
// 1024 x 552). The arrows and a sideways swipe go through the area's photos,
// round and round; the title lists the area's photos and the other areas'.
// The picture comes from the PhotoStore (fetched, decoded by the JPEG engine).

#include <algorithm>
#include <memory>

#include <src/misc/cache/instance/lv_image_cache.h>

#include "board.h"
#include "drag_bar.h"
#include "esphome/core/hal.h"
#include "esphome/core/log.h"
#include "map_view.h"
#include "photo_store.h"
#include "psram_scope.h"
#include "room_tiles.h"

namespace esphome::room_tiles {

static const char *const TAG = "room_tiles.photo";
static const uint32_t BUSY_AFTER_MS = 250;  // (as the map's: the stopwatch only when it takes a while)

// ---- opening -----------------------------------------------------------------------

// The map screen up (the board hidden; nothing under it painted) - map or photo
void MapView::show_root_() {
  if (this->jobs_ == nullptr) {
    this->jobs_ = xQueueCreate(SLOTS, sizeof(Job *));
    this->done_ = xQueueCreate(SLOTS, sizeof(Job *));
    // core 0, low priority: drawing never holds up the main loop (LVGL)
    xTaskCreatePinnedToCore(&MapView::worker_, "rt_map", 6144, this, 1, nullptr, 0);
  }
  if (this->root_ == nullptr)
    this->build_();
  this->open_ = true;
  this->missing_since_ = millis();
  lv_obj_remove_flag(this->root_, LV_OBJ_FLAG_HIDDEN);
  lv_obj_add_flag(this->board_, LV_OBJ_FLAG_HIDDEN);  // (nothing under the map redraws)
  // the screen and the display's bottom layer aren't painted under the map
  // (their opacity only: never HIDDEN on a screen - an LVGL 9.5 crash)
  this->screen_opa_ = lv_obj_get_style_bg_opa(this->parent_, LV_PART_MAIN);
  this->bottom_opa_ = lv_obj_get_style_bg_opa(lv_layer_bottom(), LV_PART_MAIN);
  lv_obj_set_style_bg_opa(this->parent_, LV_OPA_TRANSP, 0);
  lv_obj_set_style_bg_opa(lv_layer_bottom(), LV_OPA_TRANSP, 0);
}

#if USE_ROOM_TILES_PHOTOS
void MapView::open_photo(const PanelModel &model, const std::string &photo_id, const std::string &area) {
  if (this->parent_ == nullptr || model.photos.empty())
    return;
  const PhotoSpec *p = model.photo(photo_id);
  if (p == nullptr && !area.empty()) {
    auto list = model.area_photos(area);
    auto last = this->last_photo_.find(area);
    if (last != this->last_photo_.end())
      p = model.photo(last->second);
    if ((p == nullptr || p->area != area) && !list.empty())
      p = list.front();
  }
  if (p == nullptr)
    return;
  PsramScope psram;
  this->pictures_to_internal_();
  this->close_overlays_later_();
  this->model_ = &model;
  const bool was_open = this->open_;
  if (!was_open)
    this->show_root_();
  this->leave_queue_();
  this->photo_mode_ = true;
  lv_obj_add_flag(this->zoom_box_, LV_OBJ_FLAG_HIDDEN);  // (never zoomed)
  if (!was_open)
    this->phase_(ZOOM, "Photo open " + p->id);
  this->show_photo_(*p);
}

// Back to a map (open / open_queue): the photo's picture and arrows go
void MapView::leave_photo_() {
  if (!this->photo_mode_)
    return;
  this->photo_mode_ = false;
  this->photo_ready_ = false;
  if (this->photo_img_ != nullptr)
    lv_obj_add_flag(this->photo_img_, LV_OBJ_FLAG_HIDDEN);
  for (lv_obj_t *o : {this->photo_prev_, this->photo_next_, this->photo_note_})
    if (o != nullptr)
      lv_obj_add_flag(o, LV_OBJ_FLAG_HIDDEN);
  lv_obj_remove_flag(this->tiles_layer_, LV_OBJ_FLAG_HIDDEN);
  lv_obj_remove_flag(this->zoom_box_, LV_OBJ_FLAG_HIDDEN);
  this->map_.reset();  // (the photo's stand-in map: never "the map shown")
}

// One photo: its stand-in map (its view as the bounds - the markers are in
// the picture's pixels, as a map's in its units), its markers, its picture
void MapView::show_photo_(const PhotoSpec &p) {
  this->photo_id_ = p.id;
  this->last_photo_[p.area] = p.id;
  // the picture shown before is off the screen first: its buffer gets this one
  this->photo_ready_ = false;
  if (this->photo_img_ == nullptr) {
    this->photo_img_ = lv_image_create(this->content_);
    lv_obj_move_to_index(this->photo_img_, 0);  // (under the markers)
    lv_obj_remove_flag(this->photo_img_, LV_OBJ_FLAG_CLICKABLE);
  }
  lv_obj_add_flag(this->photo_img_, LV_OBJ_FLAG_HIDDEN);
  if (const lv_image_dsc_t *old = static_cast<const lv_image_dsc_t *>(lv_image_get_src(this->photo_img_)))
    lv_image_cache_drop(old);
  if (this->photo_note_ != nullptr)
    lv_obj_add_flag(this->photo_note_, LV_OBJ_FLAG_HIDDEN);
  lv_obj_add_flag(this->tiles_layer_, LV_OBJ_FLAG_HIDDEN);  // (no map drawn)
  auto stand_in = std::make_shared<MapSpec>();
  stand_in->id = p.id;
  stand_in->name = p.name;
  for (int i = 0; i < 4; i++)
    stand_in->bounds[i] = p.view[i];
  stand_in->layers.push_back(MapLayer{"house", "", 1, 0});
  this->map_id_.clear();
  this->show_map_(stand_in);  // (the camera, the bar, the markers and links)
  this->map_id_.clear();      // (a photo isn't the map to go back to)
  lv_obj_set_pos(this->photo_img_, this->off_x_, this->off_y_);
  this->build_photo_arrows_();
  // fetched ahead, most wanted first: the next and previous photo (a
  // swipe), the photos this one links to (a tap), then the area's further
  // ones, up to AHEAD each way - the cache keeps the first over the later
  // ones; whatever doesn't fit is fetched when it's shown
  static constexpr int AHEAD = 3;
  std::vector<std::string> ahead;
  auto add = [&](const std::string &id) {
    if (id != p.id && std::find(ahead.begin(), ahead.end(), id) == ahead.end())
      ahead.push_back(id);
  };
  auto list = this->model_->area_photos(p.area);
  const int n = (int) list.size();
  const auto it = std::find(list.begin(), list.end(), &p);
  const int i = it == list.end() ? 0 : (int) (it - list.begin());
  auto step = [&](int d) { return list[((i + d) % n + n) % n]->id; };
  if (n > 1) {
    add(step(1));
    add(step(-1));
  }
  for (const PhotoSpec &other : this->model_->photos)
    for (const PhotoPin &pin : other.pins)
      if (pin.map == p.id)
        add(other.id);
  for (int d = 2; d <= AHEAD && n > 1; d++) {
    add(step(d));
    add(step(-d));
  }
  this->rt_->photos().show(this->rt_->base_url(), p.id, ahead);
}

std::string MapView::photo_title_() const {
  const PhotoSpec *p = this->model_ != nullptr ? this->model_->photo(this->photo_id_) : nullptr;
  if (p == nullptr)
    return "";
  std::string area = p->area;
  for (const AreaSpec &a : this->model_->areas)
    if (a.id == p->area)
      area = a.short_name.empty() ? a.name : a.short_name;
  return area + " \xC2\xB7 " + p->name;  // "Office · Desk"
}

// ---- the arrows, swipes ------------------------------------------------------------

void MapView::build_photo_arrows_() {
  const PhotoSpec *p = this->model_->photo(this->photo_id_);
  const bool several = p != nullptr && this->model_->area_photos(p->area).size() > 1;
  if (this->photo_prev_ == nullptr) {
    // round buttons at the sides, halfway down the picture (48 px: the 7")
    const uint32_t bg = this->rt_->color("dialog", 0x2A2A2A), border = this->rt_->color("tileBorder", 0x4A4A4A);
    const uint32_t text = this->rt_->color("text", 0xFFFFFF);
    for (int side = 0; side < 2; side++) {
      lv_obj_t *b = lv_obj_create(this->root_);
      lv_obj_remove_style_all(b);
      lv_obj_set_size(b, 52, 52);
      lv_obj_set_style_radius(b, LV_RADIUS_CIRCLE, 0);
      lv_obj_set_style_bg_color(b, lv_color_hex(bg), 0);
      lv_obj_set_style_bg_opa(b, LV_OPA_80, 0);
      lv_obj_set_style_border_width(b, 1, 0);
      lv_obj_set_style_border_color(b, lv_color_hex(border), 0);
      lv_obj_remove_flag(b, LV_OBJ_FLAG_SCROLLABLE);
      lv_obj_add_flag(b, LV_OBJ_FLAG_CLICKABLE);
      lv_obj_set_ext_click_area(b, 10);
      lv_obj_set_pos(b, side == 0 ? 12 : 1024 - 12 - 52, BAR_H + AREA_H / 2 - 26);
      // the theme's own arrows (photo_prev / photo_next), else the chevrons
      // MIRRORED: frontend/src/room-tiles-panel.ts _photoArrows - a change here must be made there too.
      if (const lv_image_dsc_t *art = this->rt_->image(side == 0 ? IMG_PHOTO_PREV : IMG_PHOTO_NEXT)) {
        lv_obj_t *g = lv_image_create(b);
        lv_image_set_src(g, art);
        lv_obj_remove_flag(g, LV_OBJ_FLAG_CLICKABLE);
        lv_obj_center(g);
      } else {
        lv_obj_t *g = lv_label_create(b);
        lv_label_set_text(g, side == 0 ? "\U000F0141" : "\U000F0142");  // mdi:chevron-left / -right
        lv_obj_set_style_text_font(g, this->fonts_->glyph, 0);
        lv_obj_set_style_text_color(g, lv_color_hex(text), 0);
        lv_obj_center(g);
      }
      lv_obj_add_event_cb(
          b,
          [](lv_event_t *e) {
            auto *self = static_cast<MapView *>(lv_event_get_user_data(e));
            const bool next = lv_event_get_current_target_obj(e) == self->photo_next_;
            lv_async_call(next ? [](void *s) { static_cast<MapView *>(s)->step_photo_(1); }
                               : [](void *s) { static_cast<MapView *>(s)->step_photo_(-1); },
                          self);
          },
          LV_EVENT_CLICKED, this);
      (side == 0 ? this->photo_prev_ : this->photo_next_) = b;
    }
  }
  for (lv_obj_t *b : {this->photo_prev_, this->photo_next_}) {
    if (several)
      lv_obj_remove_flag(b, LV_OBJ_FLAG_HIDDEN);
    else
      lv_obj_add_flag(b, LV_OBJ_FLAG_HIDDEN);
    lv_obj_move_foreground(b);
  }
}

// The area's next / previous photo, round and round
void MapView::step_photo_(int dir) {
  if (!this->open_ || !this->photo_mode_ || this->model_ == nullptr)
    return;
  const PhotoSpec *p = this->model_->photo(this->photo_id_);
  if (p == nullptr)
    return;
  auto list = this->model_->area_photos(p->area);
  if (list.size() < 2)
    return;
  const auto it = std::find(list.begin(), list.end(), p);
  const int i = it == list.end() ? 0 : (int) (it - list.begin());
  const int n = (int) list.size();
  this->close_popup_();
  this->close_rooms_();
  this->phase_(ZOOM, "Photo step");
  this->show_photo_(*list[((i + dir) % n + n) % n]);
}

// ---- each pass ---------------------------------------------------------------------

// The picture: shown once it's decoded; a note when it can't be had
void MapView::photo_loop_() {
  PhotoStore &store = this->rt_->photos();
  if (!this->photo_ready_) {
    if (const lv_image_dsc_t *pic = store.ready(this->photo_id_)) {
      lv_image_cache_drop(pic);
      lv_image_set_src(this->photo_img_, pic);
      lv_obj_remove_flag(this->photo_img_, LV_OBJ_FLAG_HIDDEN);
      this->photo_ready_ = true;
      if (this->phase_kind_ == ZOOM)
        this->phase_(IDLE, "Photo idle");
    } else if (const std::string why = store.failed(this->photo_id_); !why.empty()) {
      if (this->photo_note_ == nullptr) {
        this->photo_note_ = lv_label_create(this->root_);
        lv_obj_set_style_text_font(this->photo_note_, this->fonts_->name, 0);
        lv_obj_set_style_text_color(this->photo_note_, lv_color_hex(this->rt_->color("textSecondary", 0x9E9E9E)), 0);
        lv_obj_align(this->photo_note_, LV_ALIGN_CENTER, 0, BAR_H / 2);
      }
      lv_label_set_text(this->photo_note_, this->rt_->t("photos.not_loaded").c_str());
      lv_obj_remove_flag(this->photo_note_, LV_OBJ_FLAG_HIDDEN);
      ESP_LOGW(TAG, "Photo %s: %s", this->photo_id_.c_str(), why.c_str());
      this->photo_ready_ = true;  // (nothing more to wait for)
      if (this->phase_kind_ == ZOOM)
        this->phase_(IDLE, "Photo idle");
    }
  }
  if (this->phase_kind_ == IDLE && this->stats_.age() > 10000)
    this->phase_(IDLE, "Photo idle");
  this->markers_loop_();
  BusyIcons::show(this->busy_, !this->photo_ready_ && millis() - this->missing_since_ > BUSY_AFTER_MS);
  this->busy_icons_.animate(millis());
}

// ---- the title's list: the area's photos, then the other areas ----------------------

void MapView::open_photo_list_() {
  if (this->model_ == nullptr || this->rooms_scrim_ != nullptr)
    return;
  const PhotoSpec *cur = this->model_->photo(this->photo_id_);
  const std::string here = cur != nullptr ? cur->area : "";
  struct Row {
    std::string title, id;
    bool head{false};
  };
  std::vector<Row> rows;
  for (const PhotoSpec *p : this->model_->area_photos(here))
    rows.push_back({p->name, "p:" + p->id});
  bool other = false;
  for (const AreaSpec &a : this->model_->areas) {
    const size_t n = a.id == here ? 0 : this->model_->area_photos(a.id).size();
    if (n == 0)
      continue;
    if (!other) {
      rows.push_back({this->rt_->t("photos.other_areas"), "", true});
      other = true;
    }
    std::string count = this->rt_->t(n == 1 ? "photos.n_photos.one" : "photos.n_photos.other");
    if (const size_t at = count.find("{n}"); at != std::string::npos)
      count.replace(at, 3, std::to_string(n));
    rows.push_back({(a.short_name.empty() ? a.name : a.short_name) + " \xC2\xB7 " + count, "a:" + a.id});
  }
  this->photo_ids_.clear();
  for (auto &r : rows)
    this->photo_ids_.push_back(r.id);

  this->rooms_scrim_ = lv_obj_create(this->root_);
  lv_obj_remove_style_all(this->rooms_scrim_);
  lv_obj_set_size(this->rooms_scrim_, 1024, 600);
  lv_obj_add_flag(this->rooms_scrim_, LV_OBJ_FLAG_CLICKABLE);
  lv_obj_add_event_cb(
      this->rooms_scrim_,
      [](lv_event_t *e) {
        lv_async_call([](void *p) { static_cast<MapView *>(p)->close_rooms_(); }, lv_event_get_user_data(e));
      },
      LV_EVENT_CLICKED, this);
  const int bw = 360, bh = 52, gap = 6;
  const int n = (int) rows.size();
  const int full = n * (bh + gap) + gap + 12;
  const int h = std::min(600 - BAR_H - 16, full);
  const bool scrolls = full > h;
  lv_obj_t *list = lv_obj_create(this->rooms_scrim_);
  lv_obj_remove_style_all(list);
  lv_obj_set_pos(list, 12, BAR_H + 4);
  lv_obj_set_size(list, bw + 24 + (scrolls ? 32 : 0), h);
  lv_obj_set_style_bg_color(list, lv_color_hex(this->rt_->color("dialog", 0x2A2A2A)), 0);
  lv_obj_set_style_bg_opa(list, LV_OPA_COVER, 0);
  lv_obj_set_style_border_width(list, 1, 0);
  lv_obj_set_style_border_color(list, lv_color_hex(this->rt_->color("tileBorder", 0x4A4A4A)), 0);
  lv_obj_set_style_radius(list, 14, 0);
  lv_obj_set_style_pad_all(list, 12, 0);
  lv_obj_set_scroll_dir(list, LV_DIR_VER);
  lv_obj_add_flag(list, LV_OBJ_FLAG_CLICKABLE);  // (a tap in it isn't a tap outside)
  const uint32_t accent = this->rt_->color("accent", 0x4B9EF3), text = this->rt_->color("text", 0xFFFFFF);
  for (int i = 0; i < n; i++) {
    const Row &r = rows[i];
    if (r.head) {  // "Other areas"
      lv_obj_t *l = lv_label_create(list);
      lv_label_set_text(l, r.title.c_str());
      lv_obj_set_style_text_font(l, this->fonts_->name_s, 0);
      lv_obj_set_style_text_color(l, lv_color_hex(this->rt_->color("textSecondary", 0x9E9E9E)), 0);
      lv_obj_set_pos(l, 4, i * (bh + gap) + bh / 2 - 10);
      continue;
    }
    const bool on = r.id == "p:" + this->photo_id_;
    lv_obj_t *b = lv_obj_create(list);
    lv_obj_remove_style_all(b);
    lv_obj_set_size(b, bw, bh);
    lv_obj_set_pos(b, 0, i * (bh + gap));
    lv_obj_set_style_radius(b, 10, 0);
    lv_obj_set_style_bg_opa(b, LV_OPA_COVER, 0);
    lv_obj_set_style_bg_color(b, lv_color_hex(on ? accent : this->rt_->color("button", 0x333333)), 0);
    lv_obj_remove_flag(b, LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_add_flag(b, LV_OBJ_FLAG_CLICKABLE);
    lv_obj_add_flag(b, LV_OBJ_FLAG_SCROLL_CHAIN_VER);
    lv_obj_set_user_data(b, (void *) (uintptr_t) i);
    lv_obj_add_event_cb(
        b,
        [](lv_event_t *e) {
          auto *self = static_cast<MapView *>(lv_event_get_user_data(e));
          self->picked_room_ = (int) (uintptr_t) lv_obj_get_user_data(lv_event_get_current_target_obj(e));
          lv_async_call(
              [](void *p) {
                auto *s = static_cast<MapView *>(p);
                const int k = s->picked_room_;
                const std::string id = k >= 0 && k < (int) s->photo_ids_.size() ? s->photo_ids_[k] : "";
                s->close_rooms_();
                if (s->model_ == nullptr || id.size() < 3)
                  return;
                if (id[0] == 'p') {
                  if (const PhotoSpec *ph = s->model_->photo(id.substr(2)))
                    s->show_photo_(*ph);
                } else {
                  s->open_photo(*s->model_, "", id.substr(2));
                }
              },
              self);
        },
        LV_EVENT_CLICKED, this);
    lv_obj_t *l = lv_label_create(b);
    lv_label_set_text(l, r.title.c_str());
    lv_label_set_long_mode(l, LV_LABEL_LONG_MODE_DOTS);
    lv_obj_set_width(l, bw - 28);
    lv_obj_set_style_text_font(l, this->fonts_->name, 0);
    lv_obj_set_style_text_color(l, lv_color_hex(on ? this->rt_->color("onAccent", 0xFFFFFF) : text), 0);
    lv_obj_align(l, LV_ALIGN_LEFT_MID, 14, 0);
  }
  if (scrolls)
    dragbar_attach(this->rooms_scrim_, list, this->rt_->color("textSecondary", 0x9E9E9E));
}

#else  // (no photos - photo_store.h: never opened, never shown)
void MapView::open_photo(const PanelModel &, const std::string &, const std::string &) {}
void MapView::leave_photo_() {}
void MapView::show_photo_(const PhotoSpec &) {}
std::string MapView::photo_title_() const { return ""; }
void MapView::build_photo_arrows_() {}
void MapView::step_photo_(int) {}
void MapView::photo_loop_() {}
void MapView::open_photo_list_() {}
#endif  // USE_ROOM_TILES_PHOTOS

}  // namespace esphome::room_tiles
