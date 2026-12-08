// Tests only: a SharedData whose edits go to an element's (fake) hass as the
// integration's actions - callService("room_tiles", name, data), the answer
// from its { response } - so a test reads them where it records hass's calls.

import { SharedDataError, type SharedData, type SharedStatus } from "./shared-data";

type CallsHass = { callService(domain: string, service: string, data?: Record<string, unknown>): Promise<unknown> };

const EDITING: SharedStatus = { mode: "edit", sync: "ok", canExport: false, canImport: false };

export function editsVia(el: { hass?: unknown }): SharedData {
  const call = async (name: string, data: Record<string, unknown>) => {
    const hass = el.hass as CallsHass | undefined;
    if (!hass) throw new SharedDataError("offline");
    const res = (await hass.callService("room_tiles", name, data)) as { response?: Record<string, unknown> } | undefined;
    return res?.response;
  };
  return {
    subscribe: (l) => (l.status?.(EDITING), () => {}),
    status: () => EDITING,
    edit: call,
    batch: (run) => run(call),
    query: call,
    addPhoto: () => Promise.reject(new SharedDataError("unsupported")),
    photoUrl: () => Promise.reject(new SharedDataError("unsupported")),
    exportFile: () => Promise.reject(new SharedDataError("unsupported")),
    importFile: () => Promise.reject(new SharedDataError("unsupported")),
    close: () => {},
  };
}
