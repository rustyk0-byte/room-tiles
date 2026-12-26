import type { HassEntity } from "./types";

// MIRRORED: firmware/components/room_tiles/board_music.cpp music_playing - a change here must be made there too.
/** Playing - also while it loads the next part. */
export function musicPlaying(st?: HassEntity): boolean {
  return st?.state === "playing" || st?.state === "buffering";
}
