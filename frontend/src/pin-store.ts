// Lock PINs this device remembers (the PIN dialog's "Remember on this
// device"), by lock entity - never in the clear:
//  - in the app: sealed with a key in the phone's secure hardware
//    (Host.sealer - Android Keystore; the key can't be copied out);
//  - in a browser: AES-GCM with a key the browser won't export (kept in
//    IndexedDB), so a copy of the page's storage alone can't be read.
// A PIN that can't be opened any more (the key gone: the app reinstalled,
// the browser's data cleared) is forgotten - the dialog asks again.

import { homeKey, host, type Sealer } from "./host/host";

const PINS = "room-tiles-lock-pins";

function read(): Record<string, string> {
  try {
    const v = JSON.parse(localStorage.getItem(homeKey(PINS)) ?? "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

function write(all: Record<string, string>): void {
  try {
    if (Object.keys(all).length) localStorage.setItem(homeKey(PINS), JSON.stringify(all));
    else localStorage.removeItem(homeKey(PINS));
  } catch {
    /* private mode etc.: just not remembered */
  }
}

/** Some PIN is remembered here (the settings menu's Saved lock PINs row),
 *  or this lock's when given. */
export function hasSavedPins(entity?: string): boolean {
  const all = read();
  return entity ? entity in all : Object.keys(all).length > 0;
}

/** PINs can be kept here: the app's secure hardware, or a browser's WebCrypto -
 *  which browsers give secure (https) pages only: a dashboard opened over plain
 *  http gets no Remember. */
export function canSavePins(): boolean {
  return !!host().sealer || (globalThis.isSecureContext !== false && !!globalThis.crypto?.subtle);
}

/** The PIN remembered for this lock, else null. */
export async function loadPin(entity: string): Promise<string | null> {
  const sealed = read()[entity];
  if (!sealed) return null;
  try {
    return await sealer().open(sealed);
  } catch {
    await savePin(entity, null);
    return null;
  }
}

/** Remember this lock's PIN (null: forget it). */
export async function savePin(entity: string, pin: string | null): Promise<void> {
  const sealed = pin ? await sealer().seal(pin) : null;
  const { [entity]: _old, ...rest } = read();
  write(sealed ? { ...rest, [entity]: sealed } : rest);
}

/** Forget the open home's remembered PINs - or, given `homes` (a home key's
 *  start: "google:"), every such home's (each home keeps its own: Google's
 *  lock ids are made from names, two homes can have the same). */
export function forgetPins(homes?: string): void {
  if (homes === undefined) return write({});
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(`${PINS}@${homes}`)) localStorage.removeItem(key);
  } catch {
    /* private mode: nothing kept */
  }
}

const sealer = (): Sealer => host().sealer ?? browserSealer();

// ---- a browser's own: WebCrypto ------------------------------------------------

/** Where the browser keeps its key (IndexedDB; tests: a stand-in). */
export interface KeyBox {
  get(): Promise<CryptoKey | undefined>;
  put(key: CryptoKey): Promise<void>;
}

const DB = "room-tiles";
const STORE = "keys";
const KEY = "lock-pins";

function idb<T>(run: (store: IDBObjectStore) => IDBRequest<T>, mode: IDBTransactionMode): Promise<T> {
  return new Promise((ok, fail) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => fail(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const req = run(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => (ok(req.result), db.close());
      req.onerror = () => (fail(req.error), db.close());
    };
  });
}

const indexedKeyBox: KeyBox = {
  get: () => idb((s) => s.get(KEY) as IDBRequest<CryptoKey | undefined>, "readonly"),
  put: (key) => idb((s) => s.put(key, KEY), "readwrite").then(() => undefined),
};

let box: KeyBox = indexedKeyBox;
/** (tests) where the browser's key is kept */
export function setKeyBox(b: KeyBox): void {
  box = b;
}

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const unb64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

async function browserKey(): Promise<CryptoKey> {
  const have = await box.get();
  if (have) return have;
  // not extractable: the page can use it, never read it out
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  await box.put(key);
  return key;
}

/** A browser's sealer: AES-GCM, a fresh 12-byte IV each time (IV + sealed, base64). */
export function browserSealer(): Sealer {
  return {
    async seal(text) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await browserKey(), new TextEncoder().encode(text)));
      const out = new Uint8Array(iv.length + sealed.length);
      out.set(iv);
      out.set(sealed, iv.length);
      return b64(out);
    },
    async open(sealed) {
      const all = unb64(sealed);
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: all.slice(0, 12) }, await browserKey(), all.slice(12));
      return new TextDecoder().decode(plain);
    },
  };
}
