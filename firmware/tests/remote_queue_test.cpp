// Remote control's touches as the touchscreen reads them
// (components/room_tiles/remote_queue.cpp - a developer build's only).
//
// (how to build and run it: README.md)
#include <cstdio>
#include <cstdlib>
#include <string>

#include "remote_queue.h"

using esphome::room_tiles::parse_remote_line;
using esphome::room_tiles::RemoteQueue;

static int failures = 0;

static void expect(bool ok, const char *what, int line) {
  if (!ok) {
    std::printf("FAIL line %d: %s\n", line, what);
    failures++;
  }
}
#define EXPECT(x) expect((x), #x, __LINE__)

static bool is(RemoteQueue::Read r, bool active, bool pressed, int x, int y) {
  return r.active == active && (!active || (r.pressed == pressed && r.x == x && r.y == y));
}

int main() {
  {
    // a tap: the press and the lift on two reads, then the glass again
    RemoteQueue q;
    EXPECT(is(q.next(0), false, false, 0, 0));
    q.push('d', 10, 20, 0);
    q.push('u', 10, 20, 0);
    EXPECT(is(q.next(1), true, true, 10, 20));
    EXPECT(is(q.next(2), true, false, 10, 20));
    EXPECT(is(q.next(3), true, false, 10, 20));  // (released once more)
    EXPECT(is(q.next(4), false, false, 0, 0));
  }
  {
    // a drag: a run of moves read as the latest; held while nothing comes
    RemoteQueue q;
    q.push('d', 0, 0, 0);
    EXPECT(is(q.next(0), true, true, 0, 0));
    q.push('m', 5, 0, 10);
    q.push('m', 10, 0, 10);
    q.push('m', 15, 0, 10);
    q.push('u', 15, 0, 10);
    EXPECT(is(q.next(20), true, true, 15, 0));
    EXPECT(is(q.next(30), true, false, 15, 0));
  }
  {
    // a long press: held as long as it's down
    RemoteQueue q;
    q.push('d', 7, 8, 0);
    q.next(0);
    EXPECT(is(q.next(900), true, true, 7, 8));
    EXPECT(is(q.next(5000), true, true, 7, 8));
    // ... a lost lift: let go after STUCK_MS without a word
    EXPECT(is(q.next(RemoteQueue::STUCK_MS + 1), true, false, 7, 8));
    EXPECT(q.next(RemoteQueue::STUCK_MS + 2).active);
    EXPECT(!q.next(RemoteQueue::STUCK_MS + 3).active);
    // a move keeps it down (the clock starts again)
    q.push('d', 1, 1, 20000);
    q.next(20000);
    q.push('m', 2, 2, 29000);
    EXPECT(is(q.next(29000), true, true, 2, 2));
    EXPECT(is(q.next(38000), true, true, 2, 2));
    // (millis() wrapping round)
    RemoteQueue w;
    w.push('d', 1, 1, 0xFFFFFF00u);
    w.next(0xFFFFFF00u);
    EXPECT(is(w.next(100), true, true, 1, 1));
  }
  {
    // a press while one is down (its lift lost): let go, then the new press
    RemoteQueue q;
    q.push('d', 1, 1, 0);
    q.next(0);
    q.push('d', 50, 60, 1);
    EXPECT(is(q.next(1), true, false, 1, 1));
    EXPECT(is(q.next(2), true, true, 50, 60));
  }
  {
    // moves and lifts with nothing down: nothing
    RemoteQueue q;
    q.push('m', 1, 1, 0);
    q.push('u', 1, 1, 0);
    EXPECT(!q.next(0).active);
  }
  {
    // the link gone mid-press: let go; what was waiting is dropped
    RemoteQueue q;
    q.push('d', 3, 4, 0);
    q.next(0);
    q.push('m', 9, 9, 1);
    q.lift();
    EXPECT(is(q.next(2), true, false, 3, 4));
    EXPECT(q.next(3).active);
    EXPECT(!q.next(4).active);
    RemoteQueue idle;
    idle.lift();
    EXPECT(!idle.next(0).active);
  }
  {
    // full: dropped, never grows
    RemoteQueue q;
    q.push('d', 0, 0, 0);
    for (size_t i = 1; i < RemoteQueue::MAX; i++)
      EXPECT(q.push('m', (int) i, 0, 0));
    EXPECT(!q.push('m', 99, 0, 0));
    EXPECT(!q.push('x', 1, 1, 0));
  }
  {
    // the stream's lines
    uint32_t n;
    char ev;
    int x, y;
    EXPECT(parse_remote_line("1 d 10 20", n, ev, x, y) && n == 1 && ev == 'd' && x == 10 && y == 20);
    EXPECT(parse_remote_line("4294967295 k 0 0", n, ev, x, y) && n == 4294967295u && ev == 'k');
    EXPECT(parse_remote_line("2 s 0 0", n, ev, x, y) && ev == 's');
    EXPECT(parse_remote_line("3 x 0 0", n, ev, x, y) && ev == 'x');
    EXPECT(!parse_remote_line("0 d 1 1", n, ev, x, y));
    EXPECT(!parse_remote_line("1 q 1 1", n, ev, x, y));
    EXPECT(!parse_remote_line("1 d -1 1", n, ev, x, y));
    EXPECT(!parse_remote_line("1 d 1 4096", n, ev, x, y));
    EXPECT(!parse_remote_line("1 d 1", n, ev, x, y));
    EXPECT(!parse_remote_line("1 d 1 2 3", n, ev, x, y));
    EXPECT(!parse_remote_line("1 d 1 2 ", n, ev, x, y));
    EXPECT(!parse_remote_line("", n, ev, x, y));
  }
  {
    // what changed, as strips: each row of blocks' runs, clipped to the screen
    using esphome::room_tiles::DirtyBlocks;
    DirtyBlocks d;
    d.resize(100, 70);  // (4 x 3 blocks of 32; the last ones cut short)
    EXPECT(!d.any() && d.take().empty());
    d.mark(5, 5, 10, 10);  // (one block)
    d.mark(70, 40, 99, 69);  // (the last column, two rows)
    d.mark(33, 40, 40, 41);
    EXPECT(d.any());
    auto r = d.take();
    EXPECT(r.size() == 3);
    EXPECT(r.size() == 3 && r[0].x == 0 && r[0].y == 0 && r[0].w == 32 && r[0].h == 32);
    EXPECT(r.size() == 3 && r[1].x == 32 && r[1].y == 32 && r[1].w == 68 && r[1].h == 32);  // (blocks 1-3 in a run)
    EXPECT(r.size() == 3 && r[2].x == 64 && r[2].y == 64 && r[2].w == 36 && r[2].h == 6);
    EXPECT(!d.any() && d.take().empty());
    d.mark(-10, -10, 500, 500);  // (off the screen: clipped)
    r = d.take();
    EXPECT(r.size() == 3 && r[0].w == 100 && r[2].y == 64 && r[2].h == 6);
    d.mark(50, 50, 40, 60);  // (empty)
    EXPECT(!d.any());
    d.mark_all();
    EXPECT(d.take().size() == 3);
  }
  if (failures) {
    std::printf("%d failed\n", failures);
    return EXIT_FAILURE;
  }
  std::printf("remote_queue: all passed\n");
  return EXIT_SUCCESS;
}
