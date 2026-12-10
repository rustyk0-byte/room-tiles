#include "actions.h"

#include <esp_http_client.h>
#include <freertos/task.h>

#include "esphome/core/log.h"
#include "signing.h"

namespace esphome::room_tiles {

static const char *const TAG = "room_tiles.actions";
static const char *const ACTION_PATH = "/api/room_tiles/panel/action";

static std::string quoted(const std::string &s) {
  std::string out = "\"";
  for (char c : s) {
    if (c == '"' || c == '\\')
      out += '\\';
    out += c;
  }
  return out + "\"";
}

void ActionSender::set_base_url(const std::string &url) {
  std::lock_guard<std::mutex> g(this->lock_);
  this->base_url_ = url;
}

void ActionSender::call(const std::string &service, const std::string &entity, const std::string &data_json) {
  this->send_("{\"service\":" + quoted(service) + ",\"entity\":" + quoted(entity) + ",\"data\":" +
              (data_json.empty() ? std::string("{}") : data_json) + "}");
}

void ActionSender::call_answered(const std::string &service, const std::string &entity, const std::string &data_json,
                                 int tag) {
  this->send_("{\"service\":" + quoted(service) + ",\"entity\":" + quoted(entity) + ",\"data\":" +
                  (data_json.empty() ? std::string("{}") : data_json) + "}",
              tag);
}

bool ActionSender::take_reply(int &tag, int &status) {
  std::lock_guard<std::mutex> g(this->lock_);
  if (this->replies_.empty())
    return false;
  tag = this->replies_.front().first;
  status = this->replies_.front().second;
  this->replies_.erase(this->replies_.begin());
  return true;
}

void ActionSender::settings(const std::string &settings_json) { this->send_("{\"settings\":" + settings_json + "}"); }

void ActionSender::send_(std::string body, int tag) {
  if (this->queue_ == nullptr) {
    this->queue_ = xQueueCreate(16, sizeof(Item *));
    xTaskCreate(&ActionSender::worker_, "rt_act", 6144, this, 6, nullptr);
  }
  auto *item = new Item{std::move(body), tag};
  if (xQueueSend(this->queue_, &item, 0) != pdTRUE) {
    ESP_LOGW(TAG, "Too many taps waiting - dropped one");
    if (tag != 0) {
      std::lock_guard<std::mutex> g(this->lock_);
      this->replies_.emplace_back(tag, 0);  // (not sent: said so)
    }
    delete item;
  }
}

// One try: a new connection, closed after the reply (nothing left idle to
// go stale - a kept-alive one is closed by HA, a proxy or the network after
// a quiet while, and the next tap would be lost on it). Signed per try (a
// signature is used once).
esp_err_t ActionSender::post_(const std::string &base, const std::string &body, int &status) {
  status = 0;
  std::string query;
  if (sign_request("POST", ACTION_PATH, "", &body, query) != SignResult::OK)
    return ESP_ERR_INVALID_STATE;
  const std::string url = base + ACTION_PATH + query;
  esp_http_client_config_t cfg = {};
  cfg.url = url.c_str();
  cfg.method = HTTP_METHOD_POST;
  cfg.timeout_ms = 5000;
  cfg.disable_auto_redirect = true;
  esp_http_client_handle_t client = esp_http_client_init(&cfg);
  if (client == nullptr)
    return ESP_ERR_NO_MEM;
  esp_http_client_set_header(client, "Content-Type", "application/json");
  esp_http_client_set_header(client, "Connection", "close");
  esp_http_client_set_post_field(client, body.data(), body.size());
  const esp_err_t err = esp_http_client_perform(client);
  if (err == ESP_OK)
    status = esp_http_client_get_status_code(client);
  esp_http_client_cleanup(client);
  return err;
}

void ActionSender::worker_(void *arg) {
  auto *self = static_cast<ActionSender *>(arg);
  Item *item = nullptr;
  for (;;) {
    if (xQueueReceive(self->queue_, &item, portMAX_DELAY) != pdTRUE)
      continue;
    std::string base;
    {
      std::lock_guard<std::mutex> g(self->lock_);
      base = self->base_url_;
    }
    const uint32_t start = xTaskGetTickCount();
    int status = 0;
    // (a lock's code: never in the log)
    const char *shown = item->tag != 0 ? "(a call with a code - not shown)" : item->body.c_str();
    esp_err_t err = base.empty() ? ESP_ERR_INVALID_STATE : self->post_(base, item->body, status);
    // once more only when it can't have reached Room Tiles (no connection,
    // the request not written - a tap is never done twice) and it failed
    // at once (refused, reset): a timeout means the network is gone, and a
    // second one would hold up the taps behind it and land after the tile
    // has stopped showing it (board.cpp hold_ms: 3 s for a light)
    const uint32_t first_ms = (xTaskGetTickCount() - start) * portTICK_PERIOD_MS;
    if ((err == ESP_ERR_HTTP_CONNECT || err == ESP_ERR_HTTP_WRITE_DATA) && first_ms < 1000) {
      ESP_LOGW(TAG, "Couldn't send (%s) - trying once more: %s", esp_err_to_name(err), shown);
      vTaskDelay(pdMS_TO_TICKS(250));
      err = self->post_(base, item->body, status);
    }
    const uint32_t ms = (xTaskGetTickCount() - start) * portTICK_PERIOD_MS;
    if (err == ESP_ERR_INVALID_STATE) {
      ESP_LOGW(TAG, "Not sent (not connected to Room Tiles yet): %s", shown);
    } else if (err != ESP_OK) {
      ESP_LOGW(TAG, "Couldn't send (%s): %s", esp_err_to_name(err), shown);
    } else if (status != 200) {
      ESP_LOGW(TAG, "Room Tiles refused (%d): %s", status, shown);
    } else {
      ESP_LOGD(TAG, "Sent in %u ms: %s", (unsigned) ms, shown);
    }
    if (item->tag != 0) {
      std::lock_guard<std::mutex> g(self->lock_);
      self->replies_.emplace_back(item->tag, err == ESP_OK ? status : 0);
    }
    delete item;
  }
}

}  // namespace esphome::room_tiles
