// Room Tiles panel: signing requests to the integration with the panel's own
// key - Room Tiles makes it and hands it over through the panel's ESPHome
// action room_tiles_key (panels.py has the other side).
#pragma once

#include <cstddef>
#include <cstdint>
#include <string>

#include "esphome/core/defines.h"

namespace esphome::room_tiles {

// MIRRORED: custom_components/room_tiles/panels.py PANEL_SCHEMA - a change here must be made there too.
// The panels' format (payload, packs, taps, screenshots): bump both on any
// change the other side can't read. Every request says it (&schema=); HA
// answers another number with 426 and its own number as the body.
static constexpr int PANEL_SCHEMA = 6;  // (5: the panel's own Room Tiles key - set_key; 6: a lock's code sealed - seal_code)

enum class SignResult { OK, NO_TIME, NO_KEY };

// MIRRORED: custom_components/room_tiles/panels.py request_signature - a change here must be made there too.
/// A request's query, signed whole: "?name=<node>&ts=<unix time>&n=<count>&schema=<PANEL_SCHEMA><params>&sig=<hex>"
/// - `params`: its own values, each "&key=value" (URL-safe), or "". sig = HMAC-SHA256(the panel's key,
/// "RT2\n<method>\n<path>\n<the query without '?' and &sig>\n<sha256 of the body, hex - "" for a GET>"):
/// nothing of it can be changed and sent again. `body` nullptr: a GET. Any thread.
SignResult sign_request(const char *method, const char *path, const std::string &params, const uint8_t *body,
                        size_t size, std::string &query);
inline SignResult sign_request(const char *method, const char *path, const std::string &params,
                               const std::string *body, std::string &query) {
  return sign_request(method, path, params, body != nullptr ? reinterpret_cast<const uint8_t *>(body->data()) : nullptr,
                      body != nullptr ? body->size() : 0, query);
}

// MIRRORED: custom_components/room_tiles/panels.py answer_signature - a change here must be made there too.
/// HA's answer is from HA: `answer_sig` (its X-RT-Sig header, hex) = HMAC-SHA256(the panel's key,
/// "RT2-ANSWER\n<the request's sig>\n<status>\n<sha256 of the body, hex>"). Nothing HA
/// answers (data, an update offer, a pack, an image) is taken without it.
bool answer_ok(const std::string &request_sig, int status, const uint8_t *body, size_t size, const char *answer_sig);

// MIRRORED: custom_components/room_tiles/remote.py remote_line_signature - a change here must be made there too.
/// One line of remote control's input stream (a developer build's only -
/// remote_link.h): `text` "<n> <ev> <x> <y>", `mac` (hex) = HMAC-SHA256(the
/// panel's key, "RT2-REMOTE\n<the stream request's sig>\n<text>").
#ifdef USE_ROOM_TILES_REMOTE
bool remote_line_ok(const std::string &request_sig, const std::string &text, const char *mac);
#endif

// MIRRORED: custom_components/room_tiles/panels.py open_code - a change here must be made there too.
/// A lock's code (the number pad's PIN), sealed for Room Tiles: AES-256-GCM with a key made from the
/// panel's own key (HMAC-SHA256(key, "RT2-CODE-KEY")), a random 12-byte nonce, and the call it goes
/// with as associated data ("RT2-CODE\n<service>\n<entity>") - `out`: hex of nonce + ciphertext + tag.
/// The code never crosses the network readable. false: no key yet. Any thread.
bool seal_code(const std::string &service, const std::string &entity, const std::string &code, std::string &out);

/// The panel has its API key (HA sets it when it adds the panel).
bool has_api_key();

/// The panel's own key (32 bytes, from Room Tiles - RoomTiles::set_key keeps
/// it). Any thread.
void set_key(const uint8_t key[32]);
bool has_key();
/// No key yet: "?name=<node>&schema=<PANEL_SCHEMA>&hello=1" - unsigned (it
/// carries nothing); Room Tiles answers 401 and hands the key over.
std::string hello_query();

}  // namespace esphome::room_tiles
