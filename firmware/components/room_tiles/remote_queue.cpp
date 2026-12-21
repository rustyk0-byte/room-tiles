#include "remote_queue.h"

#ifdef USE_ROOM_TILES_REMOTE

#include <cstdio>

namespace esphome::room_tiles {

bool RemoteQueue::push(char ev, int x, int y, uint32_t now_ms) {
  if (this->q_.size() >= MAX || (ev != 'd' && ev != 'm' && ev != 'u'))
    return false;
  this->q_.push_back(Touch{ev, (int16_t) x, (int16_t) y});
  this->last_ms_ = now_ms;
  return true;
}

void RemoteQueue::lift() {
  this->q_.clear();
  if (this->pressed_)
    this->q_.push_back(Touch{'u', this->x_, this->y_});
}

RemoteQueue::Read RemoteQueue::next(uint32_t now_ms) {
  while (!this->q_.empty()) {
    Touch t = this->q_.front();
    if (t.ev == 'd' && this->pressed_) {
      // a press while one is down (its lift lost): that one's let go first -
      // this press stays for the next read
      this->pressed_ = false;
      this->lifting_ = true;
      return Read{true, false, this->x_, this->y_};
    }
    this->q_.pop_front();
    if (t.ev != 'd' && !this->pressed_)
      continue;  // (a move or lift with nothing down: nothing)
    if (t.ev == 'm')
      while (!this->q_.empty() && this->q_.front().ev == 'm') {
        t = this->q_.front();  // (a run of moves: where the finger is now)
        this->q_.pop_front();
      }
    this->x_ = t.x;
    this->y_ = t.y;
    this->pressed_ = t.ev != 'u';
    this->lifting_ = !this->pressed_;
    if (this->pressed_)
      this->last_ms_ = now_ms;
    return Read{true, this->pressed_, this->x_, this->y_};
  }
  if (this->pressed_) {
    if (now_ms - this->last_ms_ > STUCK_MS) {
      this->pressed_ = false;  // (no word for that long: a lost lift)
      this->lifting_ = true;
      return Read{true, false, this->x_, this->y_};
    }
    return Read{true, true, this->x_, this->y_};
  }
  if (this->lifting_) {
    this->lifting_ = false;
    return Read{true, false, this->x_, this->y_};
  }
  return Read{false, false, 0, 0};
}

bool parse_remote_line(const std::string &text, uint32_t &n, char &ev, int &x, int &y) {
  unsigned long nn = 0;
  char e = 0;
  int xx = 0, yy = 0, used = 0;
  if (std::sscanf(text.c_str(), "%lu %c %d %d%n", &nn, &e, &xx, &yy, &used) != 4 || (size_t) used != text.size())
    return false;
  if ((e != 'd' && e != 'm' && e != 'u' && e != 'k') || xx < 0 || yy < 0 || xx > 4095 || yy > 4095 || nn == 0)
    return false;
  n = (uint32_t) nn;
  ev = e;
  x = xx;
  y = yy;
  return true;
}

}  // namespace esphome::room_tiles

#endif  // USE_ROOM_TILES_REMOTE
