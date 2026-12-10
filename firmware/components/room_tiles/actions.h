// Room Tiles panel: what the user does goes to the Room Tiles integration
// (signed POSTs, docs/DESIGN.md "Panel firmware"), which calls HA. In order,
// on one worker task, each on a new connection (actions.cpp post_).
#pragma once

#include <mutex>
#include <string>
#include <utility>
#include <vector>

#include <esp_err.h>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>

namespace esphome::room_tiles {

class ActionSender {
 public:
  void set_base_url(const std::string &url);
  /// A service call on an entity ({"service","entity","data"}).
  void call(const std::string &service, const std::string &entity, const std::string &data_json = "{}");
  /// A call whose answer the panel waits for (a lock's code): `tag` (not 0)
  /// comes back with Room Tiles' HTTP status (0: not sent) - take_reply.
  /// What it sends is never logged.
  void call_answered(const std::string &service, const std::string &entity, const std::string &data_json, int tag);
  /// The next answer to a call_answered, if one came (the main loop's: the
  /// worker task only queues it).
  bool take_reply(int &tag, int &status);
  /// This panel's own settings ({"settings": {...}}), JSON object text.
  void settings(const std::string &settings_json);

 protected:
  struct Item {
    std::string body;
    int tag{0};  // (call_answered's: its answer kept, its body never logged)
  };
  void send_(std::string body, int tag = 0);
  static void worker_(void *arg);
  esp_err_t post_(const std::string &base, const std::string &body, int &status);

  std::mutex lock_;
  std::string base_url_;
  QueueHandle_t queue_{nullptr};
  std::vector<std::pair<int, int>> replies_;  // (tag, status) - under lock_
};

}  // namespace esphome::room_tiles
