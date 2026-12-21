// Room Tiles panel: remote control's screen - a DEVELOPER BUILD ONLY
// (ROOM_TILES_REMOTE=1, never a release's; remote_link.h has the rest).
//
// While a dashboard watches (Room Tiles says "s" on the link; "x" or the link
// gone: stop), every part LVGL draws is copied as it goes to the display
// (LV_EVENT_FLUSH_START, as the screenshot does) into a copy of the screen in
// PSRAM, and its blocks marked changed (DirtyBlocks). A task sends what
// changed - at most every FRAME_MS, the strips in one signed POST - and the
// whole screen again after a send that didn't get through. On a chip with a
// JPEG encoder (the P4) each strip goes as a JPEG - once its colors are seen
// to come back right through the photo decoder (jpeg_ready_) - else as it is.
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

  /// How the screen goes: "JPEG", "uncompressed" or "not sent yet" (the JPEG check: at the first frame).
  const char *as() const {
    return this->jpeg_ > 0 ? (this->reverse_ ? "JPEG (pixels reversed)" : "JPEG")
           : this->jpeg_ < 0 ? "uncompressed"
                             : "not sent yet";
  }

 protected:
  static void on_flush_(lv_event_t *e);
  static void task_(void *arg);
  void send_();
  bool jpeg_ready_(int screen_w);
  bool jpeg_colors_ok_();
  bool jpeg_strip_(const uint8_t *px, int w, int h, uint8_t *out, size_t cap, size_t &len);

  std::mutex lock_;  // (the copy and its blocks: LVGL's thread and the task)
  std::string base_url_;
  std::atomic<bool> want_{false};
  std::atomic<bool> on_{false};
  bool hooked_{false};
  uint16_t *px_{nullptr};  // (the screen's copy, RGB565)
  int w_{0}, h_{0};
  DirtyBlocks dirty_;
  char answer_sig_[80]{};
  // the JPEG encoder (the task's): 0 not tried yet, 1 on, -1 off (uncompressed)
  std::atomic<int8_t> jpeg_{0};  // (read by the status too)
  bool reverse_{false};  // (its pixel_reverse: whichever gave the right colors)
  void *enc_{nullptr};
  uint8_t *jin_{nullptr}, *jout_{nullptr};
  size_t jin_cap_{0}, jout_cap_{0};
};

}  // namespace esphome::room_tiles

#endif  // USE_ROOM_TILES_REMOTE
