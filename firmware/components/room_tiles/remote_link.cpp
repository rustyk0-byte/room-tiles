#include "remote_link.h"

#ifdef USE_ROOM_TILES_REMOTE

#include <cstring>
#include <strings.h>

#include <esp_http_client.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>

#include "esphome/core/hal.h"
#include "esphome/core/log.h"
#include "signing.h"

namespace esphome::room_tiles {

static const char *const TAG = "room_tiles.remote";
// MIRRORED: custom_components/room_tiles/remote.py REMOTE_URL - a change here must be made there too.
static const char *const REMOTE_PATH = "/api/room_tiles/panel/remote";
// (Room Tiles says it's alive every 15 s: a link silent this long is gone)
static const int SILENT_MS = 40000;
static const size_t MAX_LINE_BYTES = 160;

static RemoteLink *the_link = nullptr;  // (the read callback's: one touchscreen)

void RemoteLink::set_base_url(const std::string &url) {
  {
    std::lock_guard<std::mutex> g(this->lock_);
    this->base_url_ = url;
  }
  this->screen_.set_base_url(url);
}

void RemoteLink::start() {
  if (this->started_)
    return;
  this->started_ = true;
  for (lv_indev_t *in = lv_indev_get_next(nullptr); in != nullptr; in = lv_indev_get_next(in)) {
    if (lv_indev_get_type(in) != LV_INDEV_TYPE_POINTER)
      continue;
    // (its user data stays ESPHome's: the touchscreen's own read finds it)
    the_link = this;
    this->glass_ = lv_indev_get_read_cb(in);
    lv_indev_set_read_cb(in, &RemoteLink::read_);
    break;
  }
  if (this->glass_ == nullptr) {
    ESP_LOGW(TAG, "No touchscreen: remote control is off");
    return;
  }
  if (xTaskCreate(&RemoteLink::task_, "rt_remote", 6144, this, 2, nullptr) != pdPASS) {
    ESP_LOGW(TAG, "Couldn't start remote control");
    return;
  }
  this->screen_.start();
  ESP_LOGI(TAG, "Remote control is on (a developer build)");
}

// The touchscreen's read: the glass, then the dashboard's touch over it
void RemoteLink::read_(lv_indev_t *in, lv_indev_data_t *data) {
  RemoteLink *self = the_link;
  self->glass_(in, data);
  self->screen_.on_lvgl();  // (LVGL's thread: the screen's copy starts or stops here)
  RemoteQueue::Read r;
  {
    std::lock_guard<std::mutex> g(self->lock_);
    r = self->queue_.next(millis());
  }
  if (!r.active)
    return;
  data->point.x = r.x;
  data->point.y = r.y;
  data->state = r.pressed ? LV_INDEV_STATE_PRESSED : LV_INDEV_STATE_RELEASED;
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

void RemoteLink::task_(void *arg) {
  auto *self = static_cast<RemoteLink *>(arg);
  for (;;)
    self->run_once_();
}

// One link: open it, take its lines until it ends, then wait before the next
void RemoteLink::run_once_() {
  std::string base;
  {
    std::lock_guard<std::mutex> g(this->lock_);
    base = this->base_url_;
  }
  std::string query;
  if (base.empty() || sign_request("GET", REMOTE_PATH, "", nullptr, query) != SignResult::OK) {
    vTaskDelay(pdMS_TO_TICKS(5000));  // (not connected to Room Tiles yet)
    return;
  }
  const std::string request_sig = query.substr(query.rfind("&sig=") + 5);
  const std::string url = base + REMOTE_PATH + query;
  esp_http_client_config_t cfg = {};
  cfg.url = url.c_str();
  cfg.timeout_ms = SILENT_MS;
  cfg.buffer_size = 1024;
  cfg.disable_auto_redirect = true;
  cfg.event_handler = &on_header;
  this->answer_sig_[0] = '\0';
  cfg.user_data = this->answer_sig_;
  esp_http_client_handle_t client = esp_http_client_init(&cfg);
  uint32_t wait_ms = 2000;
  int status = 0;
  if (client == nullptr || esp_http_client_open(client, 0) != ESP_OK || esp_http_client_fetch_headers(client) < 0) {
    wait_ms = 10000;
  } else if ((status = esp_http_client_get_status_code(client)) != 200) {
    // 404: this Room Tiles isn't a developer build - asked again now and then
    ESP_LOGD(TAG, "Room Tiles answered %d", status);
    wait_ms = status == 404 ? 60000 : 10000;
  } else if (!answer_ok(request_sig, 200, nullptr, 0, this->answer_sig_)) {
    ESP_LOGW(TAG, "The answer isn't signed by Home Assistant");
    wait_ms = 30000;
  } else {
    ESP_LOGI(TAG, "Connected: the dashboard can control this panel");
    this->connected_ = true;
    uint32_t want = 1;
    std::string line;
    char c;
    // (a byte at a time: each line is taken the moment it ends - a few
    // dozen bytes per touch)
    while (esp_http_client_read(client, &c, 1) == 1) {
      if (c != '\n') {
        if (line.size() >= MAX_LINE_BYTES)
          break;
        line += c;
        continue;
      }
      if (!this->line_(request_sig, line, want))
        break;
      line.clear();
    }
    this->connected_ = false;
    this->screen_.want(false);  // (nobody can see it now)
    {
      std::lock_guard<std::mutex> g(this->lock_);
      this->queue_.lift();  // (a press still down is let go)
    }
    ESP_LOGI(TAG, "Disconnected");
  }
  if (client != nullptr) {
    esp_http_client_close(client);
    esp_http_client_cleanup(client);
  }
  vTaskDelay(pdMS_TO_TICKS(wait_ms));
}

// One line: signed for this link and the next in order, else the link ends
bool RemoteLink::line_(const std::string &request_sig, const std::string &line, uint32_t &want) {
  const size_t sp = line.rfind(' ');
  if (sp == std::string::npos) {
    ESP_LOGW(TAG, "Not a touch: the link ends");
    return false;
  }
  const std::string text = line.substr(0, sp);
  uint32_t n;
  char ev;
  int x, y;
  if (!remote_line_ok(request_sig, text, line.c_str() + sp + 1) || !parse_remote_line(text, n, ev, x, y) || n != want) {
    ESP_LOGW(TAG, "A line not signed by Home Assistant, or out of order: the link ends");
    return false;
  }
  want++;
  if (ev == 'k')
    return true;  // (alive)
  if (ev == 's' || ev == 'x') {
    this->screen_.want(ev == 's');  // (a dashboard watches / nobody does)
    return true;
  }
  std::lock_guard<std::mutex> g(this->lock_);
  if (!this->queue_.push(ev, x, y, millis()))
    ESP_LOGW(TAG, "Touches coming faster than they're read: one dropped");
  return true;
}

}  // namespace esphome::room_tiles

#endif  // USE_ROOM_TILES_REMOTE
