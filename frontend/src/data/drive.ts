// A house kept in the user's Google Drive (porting plan G4, implementation 2:
// one Google account on every Room Tiles device). The house file and each
// photo's picture are files the app made in a folder of its own - the narrow
// drive.file permission covers them for that account on every device; nothing
// is shared by link, so they're as private as the rest of the user's Drive.
// LocalHouse (local-shared.ts) keeps its own file as the copy shown offline
// and syncs it through this (HouseRemote).
//
// Files are found by their appProperties (rtHome: the home's tag - homeTag;
// rtKind: folder / version / picture), never by name, so renaming or moving
// them in Drive changes nothing.
//
// The house is a chain of versions, each saved as a new file - never one file
// written over. Each names the id the next one must have (rtNext: an id Drive
// handed out ahead - files.generateIds); Drive makes a file with a given id
// only once (another try: 409 fileIdInUse), so of two devices saving at the
// same moment exactly one gets the next version; the other reads it and makes
// its change again on top (LocalHouse). Reading: is there a file with the
// next id - one small request. Older versions are deleted as new ones come;
// the first (rtSeq 1) stays: should two devices start a chain at once, the
// one begun first is the house (rtRoot: each version's first).

import { SharedDataError } from "./shared-data";
import type { HouseRemote, RemotePicture } from "./local-shared";

const API = "https://www.googleapis.com/drive/v3/files";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
const FOLDER = "application/vnd.google-apps.folder";

/** Who to ask for a Drive token (the app's native sign-in): `interactive`
 *  may show Google's screens; else it fails rather than ask. */
export type DriveToken = (interactive: boolean) => Promise<string>;

export interface DriveOptions {
  token: DriveToken;
  /** the home's tag (homeTag) - which files are this home's */
  home: string;
  /** the folder's name the first time it's made (the home's name) */
  folderName: string;
  /** (tests) */
  fetch?: typeof fetch;
}

type Meta = { id: string; name?: string; trashed?: boolean; createdTime?: string; appProperties?: Record<string, string> };

/** A version of the house: its file, its number, the next one's id, its chain's first. */
interface Version {
  id: string;
  seq: number;
  next: string;
  root: string;
}

const versionOf = (m: Meta): Version => {
  const p = m.appProperties ?? {};
  return { id: m.id, seq: Number(p.rtSeq) || 0, next: p.rtNext ?? "", root: p.rtRoot || m.id };
};

/** Versions kept before the newest (a device further behind finds the newest by listing). */
const KEEP = 20;
/** How often the versions are listed anyway (a chain begun twice; a next id Drive won't take). */
const LIST_MS = 10 * 60_000;
/** A chain begun at the same time as the house's: deleted when this old. */
const STRAY_MS = 60 * 60_000;

/** Drive's 403 reasons that aren't about access: the Drive is full, or too many requests. */
const FULL = new Set(["storageQuotaExceeded"]);
const BUSY = new Set(["userRateLimitExceeded", "rateLimitExceeded", "dailyLimitExceeded", "quotaExceeded"]);

/** Drive's answer as a refusal the dashboard knows (not_allowed / full / failed). */
async function failure(res: Response, what: string): Promise<SharedDataError> {
  let reason = "";
  if (res.status === 403) {
    try {
      const body = (await res.json()) as { error?: { errors?: { reason?: string }[] } };
      reason = body.error?.errors?.[0]?.reason ?? "";
    } catch {
      /* no reason given: about access */
    }
  }
  const why = `Drive ${what}: ${res.status}${reason ? ` ${reason}` : ""}`;
  if (FULL.has(reason)) return new SharedDataError("full", why);
  if (res.status === 401 || (res.status === 403 && !BUSY.has(reason))) return new SharedDataError("not_allowed", why);
  return new SharedDataError("failed", why);
}

/** The house's files in Drive. */
export class DriveHouse implements HouseRemote {
  private token = "";
  private folder?: string;
  /** the newest version read or saved here */
  private head?: Version;
  /** when the versions were last listed (0: never) */
  private listed = 0;
  /** another device saved the version this one tried: list before trusting the chain */
  private stale = false;
  /** ids Drive handed out, not used yet */
  private ids: string[] = [];
  private readonly http: typeof fetch;

  constructor(private readonly opts: DriveOptions) {
    // (the WebView's own fetch: Drive answers it - CORS - and keeps binary
    // bodies as they are; the app's patched one turns them into text)
    const web = (globalThis as { CapacitorWebFetch?: typeof fetch }).CapacitorWebFetch;
    this.http = opts.fetch ?? (web ? web.bind(globalThis) : fetch.bind(globalThis));
  }

  /** Asks for the token now, showing Google's screens if needed (turning sync on). */
  async signIn(): Promise<void> {
    this.token = await this.opts.token(true);
  }

  private async call(url: string, init: RequestInit = {}, what = "request"): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      if (!this.token || attempt) {
        try {
          this.token = await this.opts.token(false);
        } catch (e) {
          throw new SharedDataError("not_allowed", `Drive sign-in: ${String((e as Error)?.message ?? e)}`);
        }
      }
      let res: Response;
      try {
        res = await this.http(url, { ...init, headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${this.token}` } });
      } catch (e) {
        throw new SharedDataError("offline", `Drive ${what}: ${String(e)}`);
      }
      if (res.status === 401 && attempt === 0) continue; // (the token ran out: a new one, once)
      return res;
    }
  }

  private async json<T>(url: string, init: RequestInit = {}, what = "request"): Promise<T> {
    const res = await this.call(url, init, what);
    if (!res.ok) throw await failure(res, what);
    return (await res.json()) as T;
  }

  private q(kind: string, props: Record<string, string> = {}): string {
    const tag = this.opts.home.replace(/[^0-9a-f]/g, ""); // (a hex tag: nothing to escape)
    // (Drive's own ids and numbers: nothing to escape)
    const more = Object.entries(props).map(([k, v]) => ` and appProperties has { key='${k}' and value='${v.replace(/[^\w-]/g, "")}' }`);
    return `appProperties has { key='rtHome' and value='${tag}' } and appProperties has { key='rtKind' and value='${kind}' }${more.join("")} and trashed = false`;
  }

  private async find(kind: string, fields = "id,name,createdTime", props: Record<string, string> = {}, order = "createdTime", size = 1000): Promise<Meta[]> {
    const out: Meta[] = [];
    let page = "";
    do {
      const url = `${API}?spaces=drive&pageSize=${size}&orderBy=${encodeURIComponent(order)}&q=${encodeURIComponent(this.q(kind, props))}&fields=${encodeURIComponent(`nextPageToken,files(${fields})`)}${page ? `&pageToken=${encodeURIComponent(page)}` : ""}`;
      const got = await this.json<{ files?: Meta[]; nextPageToken?: string }>(url, {}, "list");
      out.push(...(got.files ?? []));
      page = size < 1000 ? "" : (got.nextPageToken ?? "");
    } while (page);
    return out;
  }

  /** The newest version as Drive lists it (the listing may be a moment
   *  behind: the chain is followed on from it), of the chain begun first. */
  private async newest(): Promise<Version | undefined> {
    this.listed = Date.now();
    const first = (await this.find("version", "id,appProperties", { rtSeq: "1" }, "createdTime", 1))[0];
    if (!first) return undefined;
    const root = versionOf(first).root;
    const top = (await this.find("version", "id,appProperties", { rtRoot: root }, "createdTime desc", 1))[0];
    const v = versionOf(top ?? first);
    return v.seq >= versionOf(first).seq ? v : versionOf(first);
  }

  /** Drive has this home's house already (turning sync on: use it, or replace it?). */
  async exists(): Promise<boolean> {
    return !!(await this.newest());
  }

  private async folderId(): Promise<string> {
    if (this.folder) return this.folder;
    const found = (await this.find("folder", "id"))[0];
    if (found) return (this.folder = found.id);
    const made = await this.json<Meta>(
      `${API}?fields=id`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: this.opts.folderName, mimeType: FOLDER, appProperties: { rtHome: this.opts.home, rtKind: "folder" } }),
      },
      "folder",
    );
    return (this.folder = made.id);
  }

  /** A new file's metadata (its contents next: upload). */
  private async create(name: string, kind: string, mime: string): Promise<string> {
    const parent = await this.folderId();
    const made = await this.json<Meta>(
      `${API}?fields=id`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, mimeType: mime, parents: [parent], appProperties: { rtHome: this.opts.home, rtKind: kind } }),
      },
      "create",
    );
    return made.id;
  }

  private async upload(id: string, body: Blob | string, mime: string): Promise<Meta> {
    return this.json<Meta>(`${UPLOAD}/${encodeURIComponent(id)}?uploadType=media&fields=id`, { method: "PATCH", headers: { "Content-Type": mime }, body }, "upload");
  }

  /** An id Drive handed out for a file to come. */
  private async newId(): Promise<string> {
    if (!this.ids.length) this.ids = (await this.json<{ ids?: string[] }>(`${API}/generateIds?count=10&space=drive&type=files`, {}, "ids")).ids ?? [];
    const id = this.ids.shift();
    if (!id) throw new SharedDataError("failed", "Drive ids: none");
    return id;
  }

  /** A version's file by id (null: there's none - not saved yet, or deleted). */
  private async version(id: string): Promise<Version | null> {
    const res = await this.call(`${API}/${encodeURIComponent(id)}?fields=id,appProperties`, {}, "check");
    if (res.status === 404) return null;
    if (!res.ok) throw await failure(res, "check");
    return versionOf((await res.json()) as Meta);
  }

  async pull(): Promise<string | null> {
    let at = this.head;
    let moved = false;
    if (!at || this.stale || Date.now() - this.listed > LIST_MS) {
      this.stale = false;
      const top = await this.newest();
      // (further on - or another chain: the one begun first is the house)
      if (top && (!at || top.root !== at.root || top.seq > at.seq)) (at = top), (moved = true);
    }
    // the versions after it: each names the next one's id
    for (let n = 0; at?.next && n < 10_000; n++) {
      const v = await this.version(at.next);
      if (!v || v.id === at.id) break;
      at = v;
      moved = true;
    }
    if (!moved || !at) return null;
    const got = await this.call(`${API}/${encodeURIComponent(at.id)}?alt=media`, {}, "read");
    if (!got.ok) throw await failure(got, "read");
    const text = await got.text();
    this.head = at;
    return text;
  }

  /** Saves the next version - Drive takes a file with that id only once.
   *  false: another device saved it first (pull, then try again). */
  async commit(text: string): Promise<boolean> {
    if (!this.head && !this.listed) {
      const top = await this.newest(); // (never read here: replacing the newest)
      if (top) this.head = top;
    }
    const was = this.head;
    const id = was?.next || (await this.newId());
    const next = await this.newId();
    const seq = (was?.seq ?? 0) + 1;
    const root = was?.root ?? id;
    const res = await this.put(id, seq, next, root, text);
    if (res.status === 409) {
      this.ids.unshift(next); // (not used: kept for the next try)
      this.stale = true;
      return false;
    }
    if (res.status === 400 && was) {
      // Drive won't take the id the newest version named (ids handed out
      // ahead may not last): unless there's a newer version, this one is
      // saved under a new id - found by listing
      const top = await this.newest();
      if (top && (top.root !== was.root || top.seq > was.seq)) {
        this.ids.unshift(next); // (not used: kept for the next try)
        this.stale = true;
        return false;
      }
      const other = await this.newId();
      const again = await this.put(other, seq, next, root, text);
      if (!again.ok) throw await failure(again, "save");
      this.head = { id: other, seq, next, root };
      return true;
    }
    if (!res.ok) throw await failure(res, "save");
    this.head = { id, seq, next, root };
    if (seq === 1) this.listed = 0; // (a chain begun here: listed again soon - another device may have begun one too)
    if (seq % KEEP === 0) await this.tidy().catch(() => {});
    return true;
  }

  /** One version's file, made whole in one request (contents and all). */
  private async put(id: string, seq: number, next: string, root: string, text: string): Promise<Response> {
    const parent = await this.folderId();
    const meta = {
      id,
      name: `Room Tiles house ${seq}.json`,
      mimeType: "application/json",
      parents: [parent],
      appProperties: { rtHome: this.opts.home, rtKind: "version", rtSeq: String(seq), rtNext: next, rtRoot: root },
    };
    const b = `rt-${crypto.randomUUID()}`;
    const body = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: application/json\r\n\r\n${text}\r\n--${b}--`;
    return this.call(`${UPLOAD}?uploadType=multipart&fields=id`, { method: "POST", headers: { "Content-Type": `multipart/related; boundary=${b}` }, body }, "save");
  }

  /** Older versions go (the chain's first stays: how the house is found),
   *  and a chain begun at the same time as this one, once old. */
  private async tidy(): Promise<void> {
    const head = this.head;
    if (!head) return;
    const now = Date.now();
    for (const m of await this.find("version", "id,createdTime,appProperties")) {
      const v = versionOf(m);
      const stray = v.root !== head.root && now - Date.parse(m.createdTime ?? "") > STRAY_MS;
      const old = v.root === head.root && v.seq !== 1 && v.seq <= head.seq - KEEP;
      if (!stray && !old) continue;
      const res = await this.call(`${API}/${encodeURIComponent(v.id)}`, { method: "DELETE" }, "delete");
      if (!res.ok && res.status !== 404) throw await failure(res, "delete");
    }
  }

  /** name -> its file id (the pictures in Drive) */
  private pics?: Map<string, Meta>;

  async pictures(): Promise<RemotePicture[]> {
    const files = await this.find("picture");
    this.pics = new Map(files.map((f) => [f.name ?? "", f]));
    const now = Date.now();
    return files.map((f) => ({ name: f.name ?? "", age: f.createdTime ? now - Date.parse(f.createdTime) : 0 }));
  }

  async putPicture(name: string, data: Blob): Promise<void> {
    if (!this.pics) await this.pictures();
    if (this.pics!.has(name)) return; // (named by its content: the same picture)
    const id = await this.create(name, "picture", "image/jpeg");
    await this.upload(id, data, "image/jpeg");
    this.pics!.set(name, { id, name });
  }

  async getPicture(name: string): Promise<Blob | null> {
    if (!this.pics?.has(name)) await this.pictures();
    const f = this.pics!.get(name);
    if (!f) return null;
    const res = await this.call(`${API}/${encodeURIComponent(f.id)}?alt=media`, {}, "picture");
    if (res.status === 404) return null;
    if (!res.ok) throw await failure(res, "picture");
    return res.blob();
  }

  async dropPicture(name: string): Promise<void> {
    const f = this.pics?.get(name);
    if (!f) return;
    const res = await this.call(`${API}/${encodeURIComponent(f.id)}`, { method: "DELETE" }, "delete");
    if (!res.ok && res.status !== 404) throw await failure(res, "delete");
    this.pics!.delete(name);
  }
}
