#include "remote_screen.h"

#ifdef USE_ROOM_TILES_REMOTE

#include <algorithm>
#include <cstring>
#include <vector>
#include <strings.h>

#include <esp_heap_caps.h>
#include <esp_http_client.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <src/display/lv_display_private.h>
#include <src/draw/lv_draw_private.h>

#include <soc/soc_caps.h>
#if SOC_JPEG_ENCODE_SUPPORTED
#include <driver/jpeg_decode.h>
#include <driver/jpeg_encode.h>
#endif

#include "esphome/core/log.h"
#include "signing.h"

namespace esphome::room_tiles {

static const char *const TAG = "room_tiles.remote";
// MIRRORED: custom_components/room_tiles/remote.py FRAME_URL - a change here must be made there too.
static const char *const FRAME_PATH = "/api/room_tiles/panel/frame";
static const uint32_t FRAME_MS = 200;  // (at most 5 a second)
static const size_t JPEG_MIN_BYTES = 4096;  // (smaller strips go as they are: a JPEG's own tables are ~600 bytes)
static const uint32_t JPEG_QUALITY = 70;
// MIRRORED: custom_components/room_tiles/remote.py STRIP_RAW, STRIP_JPEG - a change here must be made there too.
static const uint8_t STRIP_RAW = 0, STRIP_JPEG = 1;

void RemoteScreen::set_base_url(const std::string &url) {
  std::lock_guard<std::mutex> g(this->lock_);
  this->base_url_ = url;
}

void RemoteScreen::start() {
  if (xTaskCreate(&RemoteScreen::task_, "rt_screen", 8192, this, 2, nullptr) != pdPASS)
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

static void put32(uint8_t *p, uint32_t v) {
  for (int i = 0; i < 4; i++)
    p[i] = (uint8_t) (v >> (8 * i));
}

// The encoder, once: on, if a red and blue test picture comes back red and
// blue through the photo decoder (photo_store.cpp's settings: LVGL's RGB565)
// - plain, else with pixel_reverse; neither: off, the screen uncompressed
bool RemoteScreen::jpeg_ready_(int screen_w) {
#if SOC_JPEG_ENCODE_SUPPORTED
  if (this->jpeg_ != 0)
    return this->jpeg_ > 0;
  this->jpeg_ = -1;
  jpeg_encode_engine_cfg_t ecfg = {};
  ecfg.timeout_ms = 100;
  jpeg_encoder_handle_t enc = nullptr;
  if (jpeg_new_encoder_engine(&ecfg, &enc) != ESP_OK) {
    ESP_LOGW(TAG, "No JPEG encoder: the screen goes uncompressed");
    return false;
  }
  this->enc_ = enc;
  jpeg_encode_memory_alloc_cfg_t in = {}, out = {};
  in.buffer_direction = JPEG_ENC_ALLOC_INPUT_BUFFER;
  out.buffer_direction = JPEG_ENC_ALLOC_OUTPUT_BUFFER;
  const size_t strip = (size_t) screen_w * DirtyBlocks::BLOCK * 2;  // (the biggest strip: a whole row of blocks)
  this->jin_ = static_cast<uint8_t *>(jpeg_alloc_encoder_mem(strip, &in, &this->jin_cap_));
  this->jout_ = static_cast<uint8_t *>(jpeg_alloc_encoder_mem(strip, &out, &this->jout_cap_));
  if (this->jin_ == nullptr || this->jout_ == nullptr) {
    ESP_LOGW(TAG, "No room for the JPEG encoder: the screen goes uncompressed");
    return false;
  }
  for (int rev = 0; rev < 2; rev++) {
    this->reverse_ = rev != 0;
    if (this->jpeg_colors_ok_()) {
      this->jpeg_ = 1;
      ESP_LOGI(TAG, "The screen goes as JPEG%s", this->reverse_ ? " (pixels reversed)" : "");
      return true;
    }
  }
  ESP_LOGW(TAG, "The JPEG encoder's colors didn't come back right: the screen goes uncompressed");
#else
  this->jpeg_ = -1;  // (no encoder on this chip)
#endif
  return false;
}

bool RemoteScreen::jpeg_colors_ok_() {
#if SOC_JPEG_ENCODE_SUPPORTED
  static constexpr int W = 32, H = 16;
  // (on the heap: the task's stack is small)
  std::vector<uint16_t> pattern(W * H);
  for (int y = 0; y < H; y++)
    for (int x = 0; x < W; x++)
      pattern[y * W + x] = x < W / 2 ? 0xF800 : 0x001F;  // (red | blue, as LVGL keeps them)
  std::vector<uint8_t> jpg(4096);
  size_t len = 0;
  if (!this->jpeg_strip_(reinterpret_cast<const uint8_t *>(pattern.data()), W, H, jpg.data(), jpg.size(), len))
    return false;
  jpeg_decode_engine_cfg_t dcfg = {};
  dcfg.timeout_ms = 100;
  jpeg_decoder_handle_t dec = nullptr;
  if (jpeg_new_decoder_engine(&dcfg, &dec) != ESP_OK)
    return false;
  jpeg_decode_memory_alloc_cfg_t din = {}, dout = {};
  din.buffer_direction = JPEG_DEC_ALLOC_INPUT_BUFFER;
  dout.buffer_direction = JPEG_DEC_ALLOC_OUTPUT_BUFFER;
  size_t icap = 0, ocap = 0;
  auto *ib = static_cast<uint8_t *>(jpeg_alloc_decoder_mem(len, &din, &icap));
  auto *ob = static_cast<uint16_t *>(jpeg_alloc_decoder_mem(W * H * 2, &dout, &ocap));
  bool ok = false;
  if (ib != nullptr && ob != nullptr) {
    memcpy(ib, jpg.data(), len);
    jpeg_decode_cfg_t c = {};
    c.output_format = JPEG_DECODE_OUT_FORMAT_RGB565;
    c.rgb_order = JPEG_DEC_RGB_ELEMENT_ORDER_BGR;  // (photo_store.cpp's: LVGL's)
    c.conv_std = JPEG_YUV_RGB_CONV_STD_BT601;
    uint32_t got = 0;
    if (jpeg_decoder_process(dec, &c, ib, len, reinterpret_cast<uint8_t *>(ob), ocap, &got) == ESP_OK) {
      const uint16_t red = ob[8 * W + 6], blue = ob[8 * W + 26];
      const auto r = [](uint16_t v) { return v >> 11; };
      const auto g = [](uint16_t v) { return (v >> 5) & 0x3F; };
      const auto b = [](uint16_t v) { return v & 0x1F; };
      ok = r(red) >= 26 && g(red) <= 10 && b(red) <= 5 && b(blue) >= 26 && g(blue) <= 10 && r(blue) <= 5;
      ESP_LOGD(TAG, "JPEG check%s: %04x %04x", this->reverse_ ? " (reversed)" : "", red, blue);
    }
  }
  free(ib);
  free(ob);
  jpeg_del_decoder_engine(dec);
  return ok;
#else
  return false;
#endif
}

// One strip as a JPEG into `out` (at most `cap` bytes): false - it goes as it is
bool RemoteScreen::jpeg_strip_(const uint8_t *px, int w, int h, uint8_t *out, size_t cap, size_t &len) {
#if SOC_JPEG_ENCODE_SUPPORTED
  const size_t n = (size_t) w * h * 2;
  // (YUV422: whole 16 x 8 blocks)
  if (this->enc_ == nullptr || n > this->jin_cap_ || w % 16 != 0 || h % 8 != 0)
    return false;
  memcpy(this->jin_, px, n);
  jpeg_encode_cfg_t cfg = {};
  cfg.width = (uint32_t) w;
  cfg.height = (uint32_t) h;
  cfg.src_type = JPEG_ENCODE_IN_FORMAT_RGB565;
  cfg.sub_sample = JPEG_DOWN_SAMPLING_YUV422;
  cfg.image_quality = JPEG_QUALITY;
  cfg.pixel_reverse = this->reverse_;
  uint32_t got = 0;
  if (jpeg_encoder_process(static_cast<jpeg_encoder_handle_t>(this->enc_), &cfg, this->jin_, (uint32_t) n,
                           this->jout_, (uint32_t) this->jout_cap_, &got) != ESP_OK ||
      got == 0 || got > cap)
    return false;
  memcpy(out, this->jout_, got);
  len = got;
  return true;
#else
  return false;
#endif
}

// MIRRORED: custom_components/room_tiles/remote.py parse_frame - a change here must be made there too.
// What changed, in one POST: "RTF2", the screen's width, height, the strips'
// count (uint16 LE), then each strip's x, y, w, h (uint16), kind (uint8: raw
// RGB565 rows or JPEG), length (uint32) and bytes
void RemoteScreen::send_() {
  std::vector<DirtyBlocks::Rect> strips;
  uint8_t *raw = nullptr;
  size_t raw_size = 0;
  int w = 0, h = 0;
  std::string base;
  {
    // the changed strips' pixels, copied out (the drawing goes on meanwhile)
    std::lock_guard<std::mutex> g(this->lock_);
    if (this->px_ == nullptr || !this->dirty_.any())
      return;
    base = this->base_url_;
    strips = this->dirty_.take();
    for (const auto &r : strips)
      raw_size += (size_t) r.w * r.h * 2;
    raw = static_cast<uint8_t *>(heap_caps_malloc(raw_size, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT));
    if (raw == nullptr) {
      this->dirty_.mark_all();  // (another try, all of it)
      return;
    }
    uint8_t *at = raw;
    for (const auto &r : strips)
      for (int y = r.y; y < r.y + r.h; y++) {
        memcpy(at, this->px_ + (size_t) y * this->w_ + r.x, (size_t) r.w * 2);
        at += (size_t) r.w * 2;
      }
    w = this->w_;
    h = this->h_;
  }
  const size_t cap = 10 + strips.size() * 13 + raw_size;
  auto *body = static_cast<uint8_t *>(heap_caps_malloc(cap, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT));
  if (body == nullptr) {
    heap_caps_free(raw);
    std::lock_guard<std::mutex> g(this->lock_);
    if (this->px_ != nullptr)
      this->dirty_.mark_all();
    return;
  }
  memcpy(body, "RTF2", 4);
  put16(body + 4, (uint16_t) w);
  put16(body + 6, (uint16_t) h);
  put16(body + 8, (uint16_t) strips.size());
  uint8_t *at = body + 10;
  const uint8_t *src = raw;
  for (const auto &r : strips) {
    const size_t n = (size_t) r.w * r.h * 2;
    size_t len = 0;
    uint8_t kind = STRIP_RAW;
    if (n >= JPEG_MIN_BYTES && this->jpeg_ready_(w) && this->jpeg_strip_(src, r.w, r.h, at + 13, n, len)) {
      kind = STRIP_JPEG;
    } else {
      memcpy(at + 13, src, n);
      len = n;
    }
    put16(at, r.x);
    put16(at + 2, r.y);
    put16(at + 4, r.w);
    put16(at + 6, r.h);
    at[8] = kind;
    put32(at + 9, (uint32_t) len);
    at += 13 + len;
    src += n;
  }
  heap_caps_free(raw);
  const size_t size = (size_t) (at - body);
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
