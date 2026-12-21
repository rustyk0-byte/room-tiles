// Room Tiles panel: remote control from the dashboard - a DEVELOPER BUILD
// ONLY (built in with ROOM_TILES_REMOTE=1, never in a release's; Room Tiles'
// side: custom_components/room_tiles/remote.py, its own developer builds only).
//
// A task keeps one signed GET open to Room Tiles; each line that comes is a
// touch from the dashboard, signed with the panel's key for that request and
// numbered (remote_line_ok) - anything else ends the link. The touches go into
// the touchscreen's own input (its read callback wrapped): to everything on
// the panel they're a finger on the glass - the tap guard, the map's drags,
// the dark screen's wake alike. While a dashboard watches, the screen goes the
// other way (remote_screen.h).
#pragma once

#include "esphome/core/defines.h"

#ifdef USE_ROOM_TILES_REMOTE

#include <mutex>
#include <string>

#include <lvgl.h>

#include "remote_queue.h"
#include "remote_screen.h"

namespace esphome::room_tiles {

class RemoteLink {
 public:
  /// Where HA answers (main loop - RoomTiles::set_base_url).
  void set_base_url(const std::string &url);
  /// Once, when LVGL's touchscreen input exists: wraps its reads and starts
  /// the link's task.
  void start();
  bool connected() const { return this->connected_; }
  /// How the screen goes: "JPEG", "uncompressed" or "not sent yet".
  const char *screen_as() const { return this->screen_.as(); }

 protected:
  static void task_(void *arg);
  static void read_(lv_indev_t *in, lv_indev_data_t *data);
  void run_once_();
  bool line_(const std::string &request_sig, const std::string &line, uint32_t &want);

  std::mutex lock_;  // (the base URL and the queue: the task and the loop)
  std::string base_url_;
  RemoteQueue queue_;
  RemoteScreen screen_;  // (the screen, while a dashboard watches)
  lv_indev_read_cb_t glass_{nullptr};  // (the touchscreen's own read)
  bool started_{false};
  volatile bool connected_{false};
  char answer_sig_[80]{};
};

}  // namespace esphome::room_tiles

#endif  // USE_ROOM_TILES_REMOTE
