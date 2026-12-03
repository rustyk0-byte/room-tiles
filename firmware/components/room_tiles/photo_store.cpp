#include "photo_store.h"

#include <algorithm>
#include <cstring>

#include <driver/jpeg_decode.h>
#include <esp_err.h>
#include <esp_heap_caps.h>
#include <esp_http_client.h>
#include <esp_timer.h>

#include <soc/soc_caps.h>

#include "esphome/core/log.h"
#include "signing.h"

#if !SOC_JPEG_CODEC_SUPPORTED
// A chip without the JPEG engine (the round panel's ESP32-S3 - it shows no
// photos: never asked for any): its driver isn't there to link - these stand
// in, and say so if anything ever calls them.
extern "C" {
esp_err_t jpeg_new_decoder_engine(const jpeg_decode_engine_cfg_t *, jpeg_decoder_handle_t *) { return ESP_ERR_NOT_SUPPORTED; }
esp_err_t jpeg_decoder_get_info(const uint8_t *, uint32_t, jpeg_decode_picture_info_t *) { return ESP_ERR_NOT_SUPPORTED; }
esp_err_t jpeg_decoder_process(jpeg_decoder_handle_t, const jpeg_decode_cfg_t *, const uint8_t *, uint32_t, uint8_t *, uint32_t,
                               uint32_t *) {
  return ESP_ERR_NOT_SUPPORTED;
}
void *jpeg_alloc_decoder_mem(size_t, const jpeg_decode_memory_alloc_cfg_t *, size_t *allocated) {
  if (allocated != nullptr)
    *allocated = 0;
  return nullptr;
}
}
#endif

namespace esphome::room_tiles {

static const char *const TAG = "room_tiles.photos";
static const char *const PHOTO_PATH = "/api/room_tiles/panel/photo";
static constexpr size_t MAX_JPEG = 512 * 1024;  // (a panel picture is ~50-90 KB)
static constexpr size_t GUESS_BYTES = 96 * 1024;  // (a picture's size before it's fetched: room checked for this)
static constexpr int ROWS = (PhotoStore::H + 15) / 16 * 16;  // (the engine writes whole 16-row blocks)

// ---- the main loop's side ---------------------------------------------------------

void PhotoStore::show(const std::string &base_url, const std::string &id, const std::vector<std::string> &ahead) {
  if (this->lock_ == nullptr)
    this->lock_ = xSemaphoreCreateMutex();
  xSemaphoreTake(this->lock_, portMAX_DELAY);
  this->base_url_ = base_url;
  if (this->want_ != id)
    this->ready_id_.clear();  // (the buffer gets another picture)
  this->want_ = id;
  this->ahead_ = ahead;
  this->failed_id_.clear();
  this->asked_++;
  xSemaphoreGive(this->lock_);
  if (this->task_handle_ == nullptr) {
    // core 0, low priority: the network and the decoding never hold up LVGL
    if (xTaskCreatePinnedToCore(&PhotoStore::task_, "rt_photo", 6144, this, 2, &this->task_handle_, 0) != pdPASS) {
      ESP_LOGE(TAG, "Couldn't start the photo task");
      this->task_handle_ = nullptr;
      return;
    }
  }
  xTaskNotifyGive(this->task_handle_);
}

const lv_image_dsc_t *PhotoStore::ready(const std::string &id) const {
  if (this->lock_ == nullptr)
    return nullptr;
  xSemaphoreTake(this->lock_, portMAX_DELAY);
  const bool ok = !id.empty() && this->ready_id_ == id;
  xSemaphoreGive(this->lock_);
  return ok ? &this->dsc_ : nullptr;
}

std::string PhotoStore::failed(const std::string &id) const {
  if (this->lock_ == nullptr)
    return "";
  xSemaphoreTake(this->lock_, portMAX_DELAY);
  std::string why = this->failed_id_ == id ? this->failed_why_ : std::string();
  xSemaphoreGive(this->lock_);
  return why;
}

void PhotoStore::forget(const std::string &id) {
  if (this->lock_ == nullptr)
    return;
  xSemaphoreTake(this->lock_, portMAX_DELAY);
  this->forget_.push_back(id);  // (the task drops it: only the task frees pictures)
  if (this->ready_id_ == id)
    this->ready_id_.clear();
  xSemaphoreGive(this->lock_);
  if (this->task_handle_ != nullptr)
    xTaskNotifyGive(this->task_handle_);
}

// ---- the task ---------------------------------------------------------------------

void PhotoStore::task_(void *arg) { static_cast<PhotoStore *>(arg)->run_(); }

void PhotoStore::run_() {
  for (;;) {
    ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
    for (;;) {
      // the photo to show first, then the ones either side (fetched only)
      xSemaphoreTake(this->lock_, portMAX_DELAY);
      for (const std::string &id : this->forget_)
        for (auto it = this->cache_.begin(); it != this->cache_.end(); ++it)
          if (it->id == id) {
            free(it->jpeg);
            this->cache_.erase(it);
            break;
          }
      this->forget_.clear();
      const uint32_t asked = this->asked_;
      const std::string url = this->base_url_, want = this->want_;
      const std::vector<std::string> ahead = this->ahead_;
      const bool shown = this->ready_id_ == want || this->failed_id_ == want;
      xSemaphoreGive(this->lock_);
      std::string error;
      if (!want.empty() && !shown) {
        bool ok = this->fetch_(url, want, error);
        if (ok) {
          xSemaphoreTake(this->lock_, portMAX_DELAY);
          Entry *e = this->find_(want);
          Entry copy = e != nullptr ? *e : Entry{};  // (its bytes stay: only this task frees them)
          xSemaphoreGive(this->lock_);
          ok = copy.jpeg != nullptr && this->decode_(copy, error);
        }
        xSemaphoreTake(this->lock_, portMAX_DELAY);
        if (this->asked_ == asked || this->want_ == want) {
          if (ok)
            this->ready_id_ = want;
          else {
            this->failed_id_ = want;
            this->failed_why_ = error;
          }
        }
        xSemaphoreGive(this->lock_);
        continue;  // (asked again meanwhile: that first)
      }
      // the board's Photo tiles (each small and quick) before fetching ahead
      if (this->do_tiles_(url))
        continue;
      // in the order asked (the neighbours, the photo's links...): one at a
      // time, a new wish first; the cache full of what's asked: the rest
      // waits until it's shown (fetched then)
      bool fetched = false;
      for (const std::string &id : ahead) {
        xSemaphoreTake(this->lock_, portMAX_DELAY);
        const bool have = this->find_(id) != nullptr, changed = this->asked_ != asked;
        const bool room = have || this->make_room_(GUESS_BYTES, id, true);
        xSemaphoreGive(this->lock_);
        if (changed || !room)
          break;
        if (have)
          continue;
        fetched = this->fetch_(url, id, error) || error != "no room";
        break;
      }
      if (!fetched)
        break;
    }
  }
}

PhotoStore::Entry *PhotoStore::find_(const std::string &id) {
  for (auto &e : this->cache_)
    if (e.id == id) {
      e.used = ++this->tick_;
      return &e;
    }
  return nullptr;
}

size_t PhotoStore::cached_bytes_() const {
  size_t n = 0;
  for (auto &e : this->cache_)
    n += e.cap;
  return n;
}

// Where a picture stands: the one shown first (-1), then the ones asked
// ahead in their order; anything else after them all
int PhotoStore::rank_(const std::string &id) const {
  if (id == this->want_)
    return -1;
  const auto it = std::find(this->ahead_.begin(), this->ahead_.end(), id);
  return it == this->ahead_.end() ? (int) this->ahead_.size() : (int) (it - this->ahead_.begin());
}

// Room in the cap for `len` more bytes for picture `id`: what's no longer
// asked for goes first (used longest ago first), then what's asked for
// after `id` (the last asked first) - never the one shown, never one asked
// before `id`. `test`: only say whether there's room. False: no room.
bool PhotoStore::make_room_(size_t len, const std::string &id, bool test) {
  const int mine = this->rank_(id);
  std::vector<Entry *> order;  // (what may go, in the order it goes)
  for (auto &e : this->cache_)
    if (this->rank_(e.id) > mine)
      order.push_back(&e);
  std::sort(order.begin(), order.end(), [this](const Entry *a, const Entry *b) {
    const int ra = this->rank_(a->id), rb = this->rank_(b->id);
    return ra != rb ? ra > rb : a->used < b->used;
  });
  size_t have = this->cached_bytes_(), freed = 0;
  size_t n = 0;
  while (have - freed + len > CACHE_BYTES && n < order.size())
    freed += order[n++]->cap;
  if (have - freed + len > CACHE_BYTES)
    return false;
  if (test)
    return true;
  for (size_t i = 0; i < n; i++) {
    const std::string gone = order[i]->id;
    for (auto it = this->cache_.begin(); it != this->cache_.end(); ++it)
      if (it->id == gone) {
        free(it->jpeg);
        this->cache_.erase(it);
        break;
      }
  }
  return true;
}

static esp_err_t on_header(esp_http_client_event_t *evt) {
  if (evt->event_id == HTTP_EVENT_ON_HEADER && evt->header_key != nullptr && evt->header_value != nullptr &&
      strcasecmp(evt->header_key, "X-RT-Sig") == 0) {
    char *sig = static_cast<char *>(evt->user_data);
    strncpy(sig, evt->header_value, 79);
    sig[79] = '\0';
  }
  return ESP_OK;
}

// One signed download of a picture into memory the JPEG engine reads
uint8_t *PhotoStore::download_(const std::string &base_url, const std::string &id, const std::string &size, size_t &len,
                               size_t &cap, std::string &error) {
  len = cap = 0;
  std::string query;
  if (sign_request("GET", PHOTO_PATH, "&photo=" + id + (size.empty() ? "" : "&size=" + size), nullptr, query) !=
      SignResult::OK) {
    error = "not signed";
    return nullptr;
  }
  const std::string url = base_url + PHOTO_PATH + query;
  const std::string request_sig = query.substr(query.rfind("&sig=") + 5);
  esp_http_client_config_t cfg = {};
  cfg.url = url.c_str();
  cfg.timeout_ms = 15000;
  cfg.buffer_size = 4096;
  cfg.disable_auto_redirect = true;
  cfg.event_handler = &on_header;
  this->answer_sig_[0] = '\0';
  cfg.user_data = this->answer_sig_;
  esp_http_client_handle_t client = esp_http_client_init(&cfg);
  uint8_t *buf = nullptr;
  int status = 0;
  if (client == nullptr) {
    error = "client init failed";
  } else if (esp_err_t err = esp_http_client_open(client, 0); err != ESP_OK) {
    error = esp_err_to_name(err);
  } else {
    const int64_t length = esp_http_client_fetch_headers(client);
    status = esp_http_client_get_status_code(client);
    if (status != 200) {
      error = "HTTP " + std::to_string(status);
    } else if (length <= 0 || (size_t) length > MAX_JPEG) {
      error = "no picture";
    } else {
      // in memory the JPEG engine can read (DMA-capable, aligned)
      jpeg_decode_memory_alloc_cfg_t mem = {};
      mem.buffer_direction = JPEG_DEC_ALLOC_INPUT_BUFFER;
      buf = static_cast<uint8_t *>(jpeg_alloc_decoder_mem((size_t) length, &mem, &cap));
      if (buf == nullptr)
        error = "out of memory";
      while (buf != nullptr && len < (size_t) length) {
        const int n = esp_http_client_read(client, reinterpret_cast<char *>(buf) + len, (int) ((size_t) length - len));
        if (n <= 0) {
          error = "read failed";
          break;
        }
        len += n;
      }
    }
  }
  if (client != nullptr) {
    esp_http_client_close(client);
    esp_http_client_cleanup(client);
  }
  // HA's answer only (signed for this panel and this request)
  if (error.empty() && !answer_ok(request_sig, status, buf, len, this->answer_sig_))
    error = "the answer isn't signed by Home Assistant";
  if (!error.empty()) {
    free(buf);
    ESP_LOGW(TAG, "Photo %s%s%s: not fetched (%s)", id.c_str(), size.empty() ? "" : " ", size.c_str(), error.c_str());
    return nullptr;
  }
  return buf;
}

// Fetch a photo's picture into the cache (kept already: nothing to do)
bool PhotoStore::fetch_(const std::string &base_url, const std::string &id, std::string &error) {
  xSemaphoreTake(this->lock_, portMAX_DELAY);
  const bool have = this->find_(id) != nullptr;
  xSemaphoreGive(this->lock_);
  if (have)
    return true;
  const int64_t t0 = esp_timer_get_time();
  size_t len = 0, cap = 0;
  uint8_t *buf = this->download_(base_url, id, "", len, cap, error);
  if (buf == nullptr)
    return false;
  xSemaphoreTake(this->lock_, portMAX_DELAY);
  if (!this->make_room_(cap, id, false)) {  // (asked ahead, and the cap's full of what's asked first)
    xSemaphoreGive(this->lock_);
    free(buf);
    error = "no room";
    return false;
  }
  this->cache_.push_back(Entry{id, buf, len, cap, ++this->tick_});
  const size_t kept = this->cached_bytes_();
  const size_t n = this->cache_.size();
  xSemaphoreGive(this->lock_);
  ESP_LOGI(TAG, "Photo %s fetched: %u KB in %u ms (cache %u KB, %u pictures; PSRAM free %u KB)", id.c_str(),
           (unsigned) (len / 1024), (unsigned) ((esp_timer_get_time() - t0) / 1000), (unsigned) (kept / 1024),
           (unsigned) n, (unsigned) (heap_caps_get_free_size(MALLOC_CAP_SPIRAM) / 1024));
  return true;
}

bool PhotoStore::engine_ready_(std::string &error) {
  if (this->engine_ != nullptr)
    return true;
  jpeg_decode_engine_cfg_t ecfg = {};
  ecfg.intr_priority = 0;
  ecfg.timeout_ms = 200;
  jpeg_decoder_handle_t h = nullptr;
  if (jpeg_new_decoder_engine(&ecfg, &h) != ESP_OK) {
    error = "no JPEG engine";
    return false;
  }
  this->engine_ = h;
  return true;
}

// Decode a picture into `out` (the JPEG engine: RGB565, as LVGL draws it)
bool PhotoStore::decode_into_(const uint8_t *jpeg, size_t len, uint8_t *out, size_t out_cap, int w, int max_h,
                              lv_image_dsc_t &dsc, const std::string &what, std::string &error) {
  if (!this->engine_ready_(error))
    return false;
  jpeg_decode_picture_info_t info = {};
  if (jpeg_decoder_get_info(jpeg, len, &info) != ESP_OK || info.width != (uint32_t) w ||
      (size_t) w * ((info.height + 15) / 16 * 16) * 2 > out_cap) {
    error = "not the picture asked for";
    return false;
  }
  jpeg_decode_cfg_t cfg = {};
  cfg.output_format = JPEG_DECODE_OUT_FORMAT_RGB565;
  cfg.rgb_order = JPEG_DEC_RGB_ELEMENT_ORDER_BGR;  // (little-endian RGB565: LVGL's)
  cfg.conv_std = JPEG_YUV_RGB_CONV_STD_BT601;
  uint32_t got = 0;
  const int64_t t0 = esp_timer_get_time();
  const esp_err_t err = jpeg_decoder_process(static_cast<jpeg_decoder_handle_t>(this->engine_), &cfg, jpeg, len, out,
                                             out_cap, &got);
  const int64_t us = esp_timer_get_time() - t0;
  if (err != ESP_OK) {
    error = esp_err_to_name(err);
    ESP_LOGW(TAG, "Photo %s: not decoded (%s)", what.c_str(), error.c_str());
    return false;
  }
  dsc = {};
  dsc.header.magic = LV_IMAGE_HEADER_MAGIC;
  dsc.header.cf = LV_COLOR_FORMAT_RGB565;
  dsc.header.w = w;
  dsc.header.h = (uint32_t) std::min<uint32_t>(info.height, (uint32_t) max_h);
  dsc.header.stride = w * 2;
  dsc.data = out;
  dsc.data_size = (uint32_t) w * 2 * dsc.header.h;
  ESP_LOGI(TAG, "Photo %s decoded: %ux%u in %.1f ms by the JPEG engine (PSRAM free %u KB)", what.c_str(),
           (unsigned) info.width, (unsigned) info.height, us / 1000.0f,
           (unsigned) (heap_caps_get_free_size(MALLOC_CAP_SPIRAM) / 1024));
  return true;
}

// The photo view's picture: into its one buffer
bool PhotoStore::decode_(const Entry &e, std::string &error) {
  if (this->pixels_ == nullptr) {
    // once, then kept: the photo view's one picture
    jpeg_decode_memory_alloc_cfg_t mem = {};
    mem.buffer_direction = JPEG_DEC_ALLOC_OUTPUT_BUFFER;
    this->pixels_ = static_cast<uint8_t *>(jpeg_alloc_decoder_mem((size_t) W * ROWS * 2, &mem, &this->pixels_cap_));
    if (this->pixels_ == nullptr) {
      error = "out of memory";
      return false;
    }
  }
  return this->decode_into_(e.jpeg, e.len, this->pixels_, this->pixels_cap_, W, H, this->dsc_, e.id, error);
}

// ---- Photo tiles --------------------------------------------------------------------

static std::string tile_key(const std::string &id, int w, int h) {
  return id + "@" + std::to_string(w) + "x" + std::to_string(h);
}

void PhotoStore::want_tiles(const std::string &base_url, const std::vector<TileWish> &wishes) {
  if (this->lock_ == nullptr)
    this->lock_ = xSemaphoreCreateMutex();
  xSemaphoreTake(this->lock_, portMAX_DELAY);
  this->base_url_ = base_url;
  this->tile_wishes_ = wishes;
  this->tiles_failed_.clear();  // (asked again: tried again)
  if (this->tile_wishes_.size() > (size_t) TILE_SLOTS)
    this->tile_wishes_.resize(TILE_SLOTS);
  bool missing = false;
  for (auto &w : this->tile_wishes_) {
    bool have = false;
    for (auto &t : this->tiles_)
      have |= t.ready && t.key == tile_key(w.id, w.w, w.h);
    missing |= !have;
  }
  xSemaphoreGive(this->lock_);
  if (!missing)
    return;
  if (this->task_handle_ == nullptr &&
      xTaskCreatePinnedToCore(&PhotoStore::task_, "rt_photo", 6144, this, 2, &this->task_handle_, 0) != pdPASS) {
    this->task_handle_ = nullptr;
    return;
  }
  xTaskNotifyGive(this->task_handle_);
}

const lv_image_dsc_t *PhotoStore::tile(const std::string &id, int w, int h) const {
  if (this->lock_ == nullptr)
    return nullptr;
  const std::string key = tile_key(id, w, h);
  const lv_image_dsc_t *out = nullptr;
  xSemaphoreTake(this->lock_, portMAX_DELAY);
  for (auto &t : this->tiles_)
    if (t.ready && t.key == key)
      out = &t.dsc;
  xSemaphoreGive(this->lock_);
  return out;
}

// One tile picture the board wants and doesn't have: into a free slot (or
// one no board shows, used longest ago). True: one was done (more may wait).
bool PhotoStore::do_tiles_(const std::string &base_url) {
  xSemaphoreTake(this->lock_, portMAX_DELAY);
  const std::vector<TileWish> wishes = this->tile_wishes_;
  xSemaphoreGive(this->lock_);
  for (const TileWish &w : wishes) {
    const std::string key = tile_key(w.id, w.w, w.h);
    if (w.w > TILE_MAX_W || w.h > TILE_MAX_H)
      continue;
    xSemaphoreTake(this->lock_, portMAX_DELAY);
    const bool failed = std::find(this->tiles_failed_.begin(), this->tiles_failed_.end(), key) != this->tiles_failed_.end();
    xSemaphoreGive(this->lock_);
    if (failed)
      continue;
    xSemaphoreTake(this->lock_, portMAX_DELAY);
    TilePic *slot = nullptr;
    bool have = false;
    for (auto &t : this->tiles_)
      if (t.key == key) {
        have = t.ready;
        slot = &t;
      }
    if (!have && slot == nullptr) {
      // a slot no wish holds: the never-used first, else the one used longest ago
      for (auto &t : this->tiles_) {
        bool wished = false;
        for (auto &o : this->tile_wishes_)
          wished |= t.key == tile_key(o.id, o.w, o.h);
        if (!wished && (slot == nullptr || t.used < slot->used))
          slot = &t;
      }
    }
    if (slot != nullptr && !have) {
      slot->ready = false;  // (not shown anywhere: it may change now)
      slot->key = key;
      slot->used = ++this->tick_;
    }
    xSemaphoreGive(this->lock_);
    if (have)
      continue;
    if (slot == nullptr)
      return false;
    std::string error;
    if (slot->px == nullptr) {
      // the slot's buffer: once, big enough for any tile's picture, then kept
      jpeg_decode_memory_alloc_cfg_t mem = {};
      mem.buffer_direction = JPEG_DEC_ALLOC_OUTPUT_BUFFER;
      slot->px = static_cast<uint8_t *>(jpeg_alloc_decoder_mem((size_t) TILE_MAX_W * TILE_MAX_H * 2, &mem, &slot->cap));
      if (slot->px == nullptr)
        return false;
    }
    size_t len = 0, cap = 0;
    uint8_t *jpeg =
        this->download_(base_url, w.id, std::to_string(w.w) + "x" + std::to_string(w.h), len, cap, error);
    lv_image_dsc_t dsc{};
    const bool ok = jpeg != nullptr && this->decode_into_(jpeg, len, slot->px, slot->cap, w.w, w.h, dsc, key, error);
    free(jpeg);  // (a tile's picture is kept decoded - small - not compressed)
    xSemaphoreTake(this->lock_, portMAX_DELAY);
    if (ok && slot->key == key) {
      slot->dsc = dsc;
      slot->ready = true;
    } else if (!ok) {
      slot->key.clear();
      this->tiles_failed_.push_back(key);  // (not tried again until the board asks again)
    }
    xSemaphoreGive(this->lock_);
    if (ok)
      this->tiles_gen_++;
    return true;
  }
  return false;
}

}  // namespace esphome::room_tiles
