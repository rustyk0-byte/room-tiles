// Room Tiles panel: remote control's screen - a DEVELOPER BUILD ONLY
// (ROOM_TILES_REMOTE=1, never a release's; remote_link.h has the rest).
//
// While a dashboard watches (Room Tiles says "s" on the link; "x" or the link
// gone: stop), every part LVGL draws is copied as it goes to the display
// (LV_EVENT_FLUSH_START, as the screenshot does) into a copy of the screen in
// PSRAM, and its blocks marked changed (DirtyBlocks). A task sends what
// changed - at most every FRAME_MS, the strips in one signed POST - and the
// whole screen again after a send that didn't get through.
#pragma once

#include "esphome/core/defines.h"

#ifdef USE_ROOM_TILES_REMOTE

#include <atomic>
#include <cstdint>
#include <mutex>
#include <string>

#include <lvgl.h>

#include "remote_queue.h"

namespace esphome::room_tiles {

class RemoteScreen {
 public:
  void set_base_url(const std::string &url);
  /// Starts its task (once).
  void start();
  /// Room Tiles asks for the screen (true) or says stop (any thread).
  void want(bool on) { this->want_ = on; }
  /// LVGL's thread, every touchscreen read: starts or stops as wanted.
  void on_lvgl();

 protected:
  static void on_flush_(lv_event_t *e);
  static void task_(void *arg);
  void send_();

  std::mutex lock_;  // (the copy and its blocks: LVGL's thread and the task)
  std::string base_url_;
  std::atomic<bool> want_{false};
  std::atomic<bool> on_{false};
  bool hooked_{false};
  uint16_t *px_{nullptr};  // (the screen's copy, RGB565)
  int w_{0}, h_{0};
  DirtyBlocks dirty_;
  char answer_sig_[80]{};
};

}  // namespace esphome::room_tiles

#endif  // USE_ROOM_TILES_REMOTE
