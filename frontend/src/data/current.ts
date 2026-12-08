// The house's shared data this dashboard uses now (shared-data.ts SharedData):
// set by the page that runs the dashboard (room-tiles-panel.ts, from its
// home), read by every part that shows or edits the shared setup - as host()
// is for the host.

import { SharedDataError, type SharedData, type SharedStatus } from "./shared-data";

const NONE_STATUS: SharedStatus = { mode: "view", why: "offline", sync: "offline", canExport: false, canImport: false };
const offline = () => Promise.reject(new SharedDataError("offline"));

/** None yet (the home isn't open): nothing to show, every edit refused. */
const NONE: SharedData = {
  subscribe: (l) => (l.status?.(NONE_STATUS), () => {}),
  status: () => NONE_STATUS,
  edit: offline,
  batch: offline,
  query: offline,
  addPhoto: offline,
  photoUrl: offline,
  exportFile: offline,
  importFile: offline,
  close: () => {},
};

let current: SharedData = NONE;

export function shared(): SharedData {
  return current;
}

/** The page's home opened (its shared data) or closed (undefined). */
export function setShared(s: SharedData | undefined): void {
  current = s ?? NONE;
}
