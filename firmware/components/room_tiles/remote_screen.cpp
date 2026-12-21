#include "remote_screen.h"

#ifdef USE_ROOM_TILES_REMOTE

#include <algorithm>
#include <cstring>
#include <strings.h>

#include <esp_heap_caps.h>
#include <esp_http_client.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <src/display/lv_display_private.h>
#include <src/draw/lv_draw_private.h>

#include "esphome/core/log.h"
#include "signing.h"

namespace esphome::room_tiles {

static const char *const TAG = "room_tiles.remote";
// MIRRORED: custom_components/room_tiles/remote.py FRAME_URL - a change here must be made there too.
static const char *const FRAME_PATH = "/api/room_tiles/panel/frame";
static const uint32_t FRAME_MS = 200;  // (at most 5 a second)

void RemoteScreen::set_base_url(const std::string &url) {
  std::lock_guard<std::mutex> g(this->lock_);
  this->base_url_ = url;
}

void RemoteScreen::start() {
  if (xTaskCreate(&RemoteScreen::task_, "rt_screen", 6144, this, 2, nullptr) != pdPASS)
    ESP_LOGW(TAG, "Couldn't start sending the screen");
}

void RemoteScreen::on_lvgl() {
  const bool want = this->want_;
  if (want == this->on_)
    return;
  lv_display_t *disp = lv_display_get_default();
  if (disp == nullptr)
    return;
  if (want) {
    const int w = lv_display_get_horizontal_resolution(disp), h = lv_display_get_vertical_resolution(disp);
    auto *px = static_cast<uint16_t *>(heap_caps_calloc((size_t) w * h, 2, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT));
    if (px == nullptr) {
      ESP_LOGW(TAG, "No room for the screen's copy");
      this->want_ = false;
      return;
    }
    {
      std::lock_guard<std::mutex> g(this->lock_);
      this->px_ = px;
      this->w_ = w;
      this->h_ = h;
      this->dirty_.resize(w, h);
    }
    if (!this->hooked_) {
      this->hooked_ = true;
      lv_display_add_event_cb(disp, &RemoteScreen::on_flush_, LV_EVENT_FLUSH_START, this);
    }
    this->on_ = true;
    lv_obj_invalidate(lv_display_get_screen_active(disp));  // (all of it drawn again: the first frame)
    lv_obj_invalidate(lv_display_get_layer_top(disp));
    ESP_LOGI(TAG, "Sending the screen");
  } else {
    this->on_ = false;
    std::lock_guard<std::mutex> g(this->lock_);
    heap_caps_free(this->px_);
    this->px_ = nullptr;
    ESP_LOGI(TAG, "Stopped sending the screen");
  }
}

// FLUSH_START: this part of the screen, as it goes to the display
void RemoteScreen::on_flush_(lv_event_t *e) {
  auto *self = static_cast<RemoteScreen *>(lv_event_get_user_data(e));
  if (!self->on_)
    return;
  auto *disp = static_cast<lv_display_t *>(lv_event_get_target(e));
  const auto *area = static_cast<const lv_area_t *>(lv_event_get_param(e));
  lv_layer_t *layer = disp->layer_head;
  if (area == nullptr || layer == nullptr || layer->draw_buf == nullptr)
    return;
  const lv_draw_buf_t *buf = layer->draw_buf;
  if (buf->header.cf != LV_COLOR_FORMAT_RGB565)
    return;  // (the panels draw in RGB565)
  std::lock_guard<std::mutex> g(self->lock_);
  if (self->px_ == nullptr)
    return;
  const int x1 = std::max<int>(area->x1, 0), x2 = std::min<int>(area->x2, self->w_ - 1);
  const int y1 = std::max<int>(area->y1, 0), y2 = std::min<int>(area->y2, self->h_ - 1);
  if (x1 > x2 || y1 > y2)
    return;
  const lv_area_t &ba = layer->buf_area;  // (where the buffer's first pixel is)
  const uint32_t stride = buf->header.stride;
  const size_t row_bytes = (size_t) (x2 - x1 + 1) * 2;
  for (int y = y1; y <= y2; y++) {
    const uint8_t *src = buf->data + (size_t) (y - ba.y1) * stride + (size_t) (x1 - ba.x1) * 2;
    memcpy(self->px_ + (size_t) y * self->w_ + x1, src, row_bytes);
  }
  self->dirty_.mark(x1, y1, x2, y2);
}

void RemoteScreen::task_(void *arg) {
  auto *self = static_cast<RemoteScreen *>(arg);
  for (;;) {
    vTaskDelay(pdMS_TO_TICKS(FRAME_MS));
    if (self->on_)
      self->send_();
  }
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

static void put16(uint8_t *p, uint16_t v) {
  p[0] = (uint8_t) (v & 0xFF);
  p[1] = (uint8_t) (v >> 8);
}

// MIRRORED: custom_components/room_tiles/remote.py parse_frame - a change here must be made there too.
// What changed, in one POST: "RTF1", the screen's width, height, the strips'
// count (uint16 LE), then each strip's x, y, w, h and its RGB565 rows
void RemoteScreen::send_() {
  uint8_t *body = nullptr;
  size_t size = 0;
  std::string base;
  {
    std::lock_guard<std::mutex> g(this->lock_);
    if (this->px_ == nullptr || !this->dirty_.any())
      return;
    base = this->base_url_;
    const auto strips = this->dirty_.take();
    size = 10;
    for (const auto &r : strips)
      size += 8 + (size_t) r.w * r.h * 2;
    body = static_cast<uint8_t *>(heap_caps_malloc(size, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT));
    if (body == nullptr) {
      this->dirty_.mark_all();  // (another try, all of it)
      return;
    }
    memcpy(body, "RTF1", 4);
    put16(body + 4, (uint16_t) this->w_);
    put16(body + 6, (uint16_t) this->h_);
    put16(body + 8, (uint16_t) strips.size());
    uint8_t *at = body + 10;
    for (const auto &r : strips) {
      put16(at, r.x);
      put16(at + 2, r.y);
      put16(at + 4, r.w);
      put16(at + 6, r.h);
      at += 8;
      for (int y = r.y; y < r.y + r.h; y++) {
        memcpy(at, this->px_ + (size_t) y * this->w_ + r.x, (size_t) r.w * 2);
        at += (size_t) r.w * 2;
      }
    }
  }
  bool sent = false, watched = true;
  std::string query;
  if (!base.empty() && sign_request("POST", FRAME_PATH, "", body, size, query) == SignResult::OK) {
    const std::string request_sig = query.substr(query.rfind("&sig=") + 5);
    const std::string url = base + FRAME_PATH + query;
    esp_http_client_config_t cfg = {};
    cfg.url = url.c_str();
    cfg.method = HTTP_METHOD_POST;
    cfg.timeout_ms = 15000;
    cfg.disable_auto_redirect = true;
    cfg.event_handler = &on_header;
    this->answer_sig_[0] = '\0';
    cfg.user_data = this->answer_sig_;
    esp_http_client_handle_t client = esp_http_client_init(&cfg);
    if (client != nullptr) {
      esp_http_client_set_header(client, "Content-Type", "application/octet-stream");
      esp_err_t err = esp_http_client_open(client, (int) size);
      size_t done = 0;
      while (err == ESP_OK && done < size) {
        const int n = esp_http_client_write(client, reinterpret_cast<const char *>(body) + done,
                                            (int) std::min<size_t>(size - done, 16384));
        if (n <= 0)
          err = ESP_FAIL;
        else
          done += (size_t) n;
      }
      char answer[64] = {};
      int len = 0;
      if (err == ESP_OK && esp_http_client_fetch_headers(client) >= 0 && esp_http_client_get_status_code(client) == 200) {
        len = esp_http_client_read_response(client, answer, sizeof(answer) - 1);
        if (len >= 0 && answer_ok(request_sig, 200, reinterpret_cast<const uint8_t *>(answer), (size_t) len,
                                  this->answer_sig_)) {
          sent = true;
          // {"watched": false}: nobody's watching (a lost "x") - stop
          watched = strstr(answer, "false") == nullptr;
        }
      }
      esp_http_client_close(client);
      esp_http_client_cleanup(client);
    }
  }
  heap_caps_free(body);
  if (!watched) {
    this->want_ = false;
  } else if (!sent) {
    std::lock_guard<std::mutex> g(this->lock_);
    if (this->px_ != nullptr)
      this->dirty_.mark_all();  // (what was lost: all of it next time)
    ESP_LOGD(TAG, "A frame didn't get through");
  }
}

}  // namespace esphome::room_tiles

#endif  // USE_ROOM_TILES_REMOTE
