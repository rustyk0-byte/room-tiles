#include "signing.h"

#include <array>
#include <atomic>
#include <cctype>
#include <mutex>
#include <cstdio>
#include <cstring>
#include <ctime>

#include <esp_random.h>
#include <mbedtls/gcm.h>
#include <mbedtls/md.h>
#include <mbedtls/sha256.h>

#include "esphome/components/api/api_server.h"
#include "esphome/core/application.h"

namespace esphome::room_tiles {

// the clock counts as set (from HA's time) after this (2023-11-14)
static const time_t TIME_VALID = 1700000000;

static void hex(const uint8_t *in, size_t n, char *out) {
  for (size_t i = 0; i < n; i++)
    snprintf(out + i * 2, 3, "%02x", in[i]);
}

// the panel's own key (set on the loop, read by the download / action tasks)
static std::mutex key_lock;
static std::array<uint8_t, 32> the_key{};
static bool key_set = false;

void set_key(const uint8_t key[32]) {
  std::lock_guard<std::mutex> g(key_lock);
  std::copy(key, key + 32, the_key.begin());
  key_set = true;
}

bool has_key() {
  std::lock_guard<std::mutex> g(key_lock);
  return key_set;
}

static bool get_key(std::array<uint8_t, 32> &out) {
  std::lock_guard<std::mutex> g(key_lock);
  out = the_key;
  return key_set;
}

std::string hello_query() {
  return "?name=" + App.get_name().str() + "&schema=" + std::to_string(PANEL_SCHEMA) + "&hello=1";
}

bool answer_ok(const std::string &request_sig, int status, const uint8_t *body, size_t size, const char *answer_sig) {
  if (answer_sig == nullptr || strlen(answer_sig) != 64)
    return false;
  std::array<uint8_t, 32> key;
  if (!get_key(key))
    return false;
  uint8_t digest[32];
  char digest_hex[65];
  mbedtls_sha256(body, size, digest, 0);
  hex(digest, 32, digest_hex);
  const std::string msg = "RT2-ANSWER\n" + request_sig + "\n" + std::to_string(status) + "\n" + digest_hex;
  uint8_t mac[32];
  if (mbedtls_md_hmac(mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), key.data(), key.size(),
                      reinterpret_cast<const unsigned char *>(msg.data()), msg.size(), mac) != 0)
    return false;
  char want[65];
  hex(mac, 32, want);
  // (every byte compared: how much matched never shows in the time taken)
  uint8_t diff = 0;
  for (int i = 0; i < 64; i++)
    diff |= (uint8_t) (want[i] ^ (char) tolower((unsigned char) answer_sig[i]));
  return diff == 0;
}

#ifdef USE_ROOM_TILES_REMOTE
// (the HMAC of `msg`, hex, against `mac` - every byte compared: how much
// matched never shows in the time taken)
static bool mac_matches(const std::string &msg, const char *mac) {
  if (mac == nullptr || strlen(mac) != 64)
    return false;
  std::array<uint8_t, 32> key;
  if (!get_key(key))
    return false;
  uint8_t out[32];
  if (mbedtls_md_hmac(mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), key.data(), key.size(),
                      reinterpret_cast<const unsigned char *>(msg.data()), msg.size(), out) != 0)
    return false;
  char want[65];
  hex(out, 32, want);
  uint8_t diff = 0;
  for (int i = 0; i < 64; i++)
    diff |= (uint8_t) (want[i] ^ (char) tolower((unsigned char) mac[i]));
  return diff == 0;
}

bool remote_line_ok(const std::string &request_sig, const std::string &text, const char *mac) {
  return mac_matches("RT2-REMOTE\n" + request_sig + "\n" + text, mac);
}
#endif  // USE_ROOM_TILES_REMOTE

bool seal_code(const std::string &service, const std::string &entity, const std::string &code, std::string &out) {
  std::array<uint8_t, 32> key;
  if (!get_key(key))
    return false;
  static const char LABEL[] = "RT2-CODE-KEY";
  uint8_t code_key[32];
  if (mbedtls_md_hmac(mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), key.data(), key.size(),
                      reinterpret_cast<const unsigned char *>(LABEL), sizeof(LABEL) - 1, code_key) != 0)
    return false;
  const std::string aad = "RT2-CODE\n" + service + "\n" + entity;
  uint8_t nonce[12];
  esp_fill_random(nonce, sizeof(nonce));
  std::string sealed(code.size(), '\0');
  uint8_t tag[16];
  mbedtls_gcm_context gcm;
  mbedtls_gcm_init(&gcm);
  bool ok = mbedtls_gcm_setkey(&gcm, MBEDTLS_CIPHER_ID_AES, code_key, 256) == 0 &&
            mbedtls_gcm_crypt_and_tag(&gcm, MBEDTLS_GCM_ENCRYPT, code.size(), nonce, sizeof(nonce),
                                      reinterpret_cast<const unsigned char *>(aad.data()), aad.size(),
                                      reinterpret_cast<const unsigned char *>(code.data()),
                                      reinterpret_cast<unsigned char *>(&sealed[0]), sizeof(tag), tag) == 0;
  mbedtls_gcm_free(&gcm);
  memset(code_key, 0, sizeof(code_key));
  if (!ok)
    return false;
  std::string hex_out((sizeof(nonce) + sealed.size() + sizeof(tag)) * 2 + 1, '\0');
  hex(nonce, sizeof(nonce), &hex_out[0]);
  hex(reinterpret_cast<const uint8_t *>(sealed.data()), sealed.size(), &hex_out[sizeof(nonce) * 2]);
  hex(tag, sizeof(tag), &hex_out[(sizeof(nonce) + sealed.size()) * 2]);
  hex_out.pop_back();  // (hex()'s last terminator)
  out = std::move(hex_out);
  return true;
}

bool has_api_key() {
#ifdef USE_API_NOISE
  if (api::global_api_server == nullptr)
    return false;
  noise::psk_t key;
  api::global_api_server->get_noise_ctx().load_psk(key);
  return !noise::NoiseContext::is_all_zeros(key);
#else
  return false;
#endif
}

SignResult sign_request(const char *method, const char *path, const std::string &params, const uint8_t *body,
                        size_t size, std::string &query) {
  const time_t now = ::time(nullptr);
  if (now < TIME_VALID)
    return SignResult::NO_TIME;
  std::array<uint8_t, 32> key;
  if (!get_key(key))
    return SignResult::NO_KEY;
  const std::string node = App.get_name().str();
  // (n: a count - two requests in one second never share a signature, so
  // a quick second tap is never taken for the first sent again)
  static std::atomic<uint32_t> count{0};
  const std::string unsigned_query = "name=" + node + "&ts=" + std::to_string((long long) now) +
                                     "&n=" + std::to_string(count.fetch_add(1)) + "&schema=" + std::to_string(PANEL_SCHEMA) +
                                     params;
  std::string msg = std::string("RT2\n") + method + "\n" + path + "\n" + unsigned_query + "\n";
  if (body != nullptr) {
    uint8_t digest[32];
    char digest_hex[65];
    mbedtls_sha256(body, size, digest, 0);
    hex(digest, 32, digest_hex);
    msg += digest_hex;
  }
  uint8_t mac[32];
  if (mbedtls_md_hmac(mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), key.data(), key.size(),
                      reinterpret_cast<const unsigned char *>(msg.data()), msg.size(), mac) != 0)
    return SignResult::NO_KEY;
  char sig[65];
  hex(mac, 32, sig);
  query = "?" + unsigned_query + "&sig=" + sig;
  return SignResult::OK;
}

}  // namespace esphome::room_tiles
