// Room Tiles panel: remote control's touches (a DEVELOPER BUILD ONLY -
// ROOM_TILES_REMOTE=1, never a release's; remote_link.h has the rest).
//
// The touches the dashboard sends, as the touchscreen's input reads them:
// one per read (a press and its lift never land in the same read, so every
// tap is a tap), a run of moves read as the latest one, a press held while
// nothing new comes, and let go after STUCK_MS without a word (a lost lift).
// Plain C++: firmware/tests/remote_queue_test.cpp builds it on a PC.
#pragma once

#if __has_include("esphome/core/defines.h")
#include "esphome/core/defines.h"
#endif

#ifdef USE_ROOM_TILES_REMOTE

#include <cstdint>
#include <deque>
#include <string>
#include <vector>

namespace esphome::room_tiles {

class RemoteQueue {
 public:
  static constexpr size_t MAX = 64;
  static constexpr uint32_t STUCK_MS = 10000;

  /// A touch: 'd' press, 'm' move, 'u' lift. False: full (dropped).
  bool push(char ev, int x, int y, uint32_t now_ms);
  /// The link's gone: what's waiting is dropped, a press still down let go.
  void lift();

  struct Read {
    bool active;   // false: nothing remote - the touchscreen's own reading stands
    bool pressed;
    int16_t x, y;
  };
  /// The touchscreen's next read.
  Read next(uint32_t now_ms);

  bool pressed() const { return this->pressed_; }

 protected:
  struct Touch {
    char ev;
    int16_t x, y;
  };
  std::deque<Touch> q_;
  bool pressed_{false};
  bool lifting_{false};  // (released last read: reported once more, then the glass again)
  int16_t x_{0}, y_{0};
  uint32_t last_ms_{0};
};

/// Which parts of the screen changed since they were last sent: blocks of
/// BLOCK x BLOCK pixels; strips() gives each row of blocks' runs of changed
/// ones as rectangles (clipped to the screen), top to bottom.
class DirtyBlocks {
 public:
  static constexpr int BLOCK = 32;
  struct Rect {
    uint16_t x, y, w, h;
  };
  void resize(int w, int h);
  void mark(int x1, int y1, int x2, int y2);  // (inclusive, as LVGL's areas)
  void mark_all();
  bool any() const { return this->any_; }
  /// The changed parts, cleared.
  std::vector<Rect> take();

 protected:
  int w_{0}, h_{0}, cols_{0}, rows_{0};
  std::vector<uint8_t> bits_;
  bool any_{false};
};

/// One line of the stream without its signature: "<n> <ev> <x> <y>" (ev: d m
/// u - a touch; k alive; s send the screen, x stop). False: not one.
bool parse_remote_line(const std::string &text, uint32_t &n, char &ev, int &x, int &y);

}  // namespace esphome::room_tiles

#endif  // USE_ROOM_TILES_REMOTE
