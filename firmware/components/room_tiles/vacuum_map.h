// Room Tiles panel: a robot vacuum's room queue as the queue view (map_queue.cpp)
// and the vacuum tile (board_kinds.cpp) both show it - which map, the
// rooms' looks. One place, so the two never disagree.
#pragma once

#include <cstdint>
#include <ctime>
#include <memory>
#include <string>
#include <vector>

#include "map_draw.h"
#include "model.h"

namespace esphome::room_tiles {

class RoomTiles;

/// The queue right now (the robot sensor's attributes).
struct QueueState {
  std::vector<std::string> queue;  // HA areas, in order
  std::string current;             // the area being cleaned ("" = none)
  std::string cls, text;           // what the vacuum is doing: its tile class, its words (+ its time left)
  int total{0};                    // minutes until the whole queue is done (0: not known)
};
QueueState read_queue(RoomTiles *rt, const RobotSpec &robot);

// MIRRORED: frontend/src/rules.ts vacuumLeft / vacuumTotal - a change here must be made there too.
/// The queue's own estimates (robot.py RoomTimes) from the robot sensor's tile
/// text "class|status|current|queue|until|minutes": minutes left for the room
/// being cleaned (0: none - no estimate, past it, not cleaning), and for the
/// whole queue (0: unless every room has one).
int vac_left(const std::string &tile, time_t now);
int vac_total(const std::string &tile, time_t now);
/// The tile's status words with the room's time left ("Cleaning Kitchen ~12m").
std::string vac_status(RoomTiles *rt, const std::string &tile, const std::string &words, time_t now);

/// Its map: the room being cleaned's, else the first queued one's, else the
/// first map with a room it cleans (vacqueue.ts tileMap). None: no map has one.
const MapSpec *queue_map(const PanelModel &model, const RobotSpec &robot, const QueueState &q);

/// The rooms' looks for this queue on map `m`: its rooms tinted (cleanable /
/// not - dimmed toward `dim` -, its own zones dashed), the queue's rooms in
/// their state's colour. `sig`: a hash of the looks (the same = nothing to redraw).
std::shared_ptr<MapStyle> queue_style(RoomTiles *rt, const MapSpec &m, const RobotSpec &robot, const QueueState &q,
                                      uint32_t dim, uint32_t *sig);

}  // namespace esphome::room_tiles
