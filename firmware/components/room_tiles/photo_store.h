// Room Tiles panel: room photos' pictures (docs/DESIGN.md "Room photos" -
// Panels). A picture is fetched from Room Tiles when its photo is shown
// (signed GET /api/room_tiles/panel/photo - panels.py PanelPhotoView: the
// photo view's 1024 x 552 view of the photo's frame, a baseline JPEG), kept
// compressed in a cache with a fixed cap (the one used longest ago goes
// first), and decoded by the P4's JPEG engine (esp_driver_jpeg - never LVGL's
// software decoder) into ONE picture buffer: the photo on screen. Memory is
// the cap plus that buffer, however many photos there are - nothing grows
// with them. The photos either side are fetched ahead (compressed only).
//
// One task does the network and the decoding; the main loop asks (show) and
// takes the picture once it's ready (ready). The buffer is never decoded into
// while it's on screen: show() is called with the old picture already off.
#pragma once

#include <atomic>
#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>
#include <freertos/task.h>
#include <lvgl.h>

namespace esphome::room_tiles {

class PhotoStore {
 public:
  // MIRRORED: custom_components/room_tiles/photos.py PANEL - a change here must be made there too.
  static constexpr int W = 1024, H = 552;  // the photo view: the screen under the top bar
  static constexpr size_t CACHE_BYTES = 1024 * 1024;  // the compressed pictures kept (~12 at ~85 KB)

  /// Show photo `id`: fetched (unless kept) and decoded in the background;
  /// then the photos `ahead` are fetched too, in their order (the first the
  /// most wanted: kept over the later ones when the cache is full - the
  /// rest wait until shown). `base_url`: HA's. The picture shown before
  /// must be off the screen already (its buffer is reused).
  void show(const std::string &base_url, const std::string &id, const std::vector<std::string> &ahead);
  /// The picture of the photo show() asked for, once decoded (else nullptr).
  const lv_image_dsc_t *ready(const std::string &id) const;
  /// show()'s photo couldn't be fetched / decoded (a word for why, or "").
  std::string failed(const std::string &id) const;
  /// A photo's picture changed (its frame): fetched again when shown.
  void forget(const std::string &id);

 protected:
  struct Entry {
    std::string id;
    uint8_t *jpeg{nullptr};  // (DMA-capable: the JPEG engine reads it)
    size_t len{0}, cap{0};
    uint32_t used{0};
  };
  static void task_(void *arg);
  void run_();
  bool fetch_(const std::string &base_url, const std::string &id, std::string &error);
  bool decode_(const Entry &e, std::string &error);
  Entry *find_(const std::string &id);
  bool make_room_(size_t len, const std::string &id, bool test);
  int rank_(const std::string &id) const;
  size_t cached_bytes_() const;

  TaskHandle_t task_handle_{nullptr};
  SemaphoreHandle_t lock_{nullptr};  // the wishes and the cache
  // the wishes (main loop -> task)
  std::string base_url_, want_;
  std::vector<std::string> ahead_;
  std::vector<std::string> forget_;  // (pictures changed: the task drops them)
  uint32_t asked_{0};  // bumped by each show()
  // the results (task -> main loop)
  std::string ready_id_, failed_id_, failed_why_;
  std::vector<Entry> cache_;
  uint32_t tick_{0};
  // the one picture buffer (1024 x 560 RGB565: the JPEG engine writes whole
  // 16-row blocks) and its image
  uint8_t *pixels_{nullptr};
  size_t pixels_cap_{0};
  lv_image_dsc_t dsc_{};
  void *engine_{nullptr};  // jpeg_decoder_handle_t
  char answer_sig_[80]{};
};

}  // namespace esphome::room_tiles
