// A house kept in the user's Google Drive (porting plan G4, implementation 2:
// one Google account on every Room Tiles device). The house file and each
// photo's picture are files the app made in a folder of its own - the narrow
// drive.file permission covers them for that account on every device; nothing
// is shared by link, so they're as private as the rest of the user's Drive.
// LocalHouse (local-shared.ts) keeps its own file as the copy shown offline
// and syncs it through this (HouseRemote).
//
// Files are found by their appProperties (rtHome: the home's tag - homeTag;
// rtKind: folder / house / picture), never by name, so renaming or moving
// them in Drive changes nothing.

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

type Meta = { id: string; name?: string; version?: string; trashed?: boolean; createdTime?: string };

/** Drive's answer as a refusal the dashboard knows (offline / not_allowed / failed). */
function failure(status: number, what: string): SharedDataError {
  if (status === 401 || status === 403) return new SharedDataError("not_allowed", `Drive ${what}: ${status}`);
  return new SharedDataError("failed", `Drive ${what}: ${status}`);
}

/** The house's files in Drive. */
export class DriveHouse implements HouseRemote {
  private token = "";
  private folder?: string;
  private file?: string;
  /** the house file's version last read or written here */
  private seen?: string;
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
    if (!res.ok) throw failure(res.status, what);
    return (await res.json()) as T;
  }

  private q(kind: string): string {
    const tag = this.opts.home.replace(/[^0-9a-f]/g, ""); // (a hex tag: nothing to escape)
    return `appProperties has { key='rtHome' and value='${tag}' } and appProperties has { key='rtKind' and value='${kind}' } and trashed = false`;
  }

  private async find(kind: string, fields = "id,name,version,createdTime"): Promise<Meta[]> {
    const out: Meta[] = [];
    let page = "";
    do {
      const url = `${API}?spaces=drive&pageSize=1000&orderBy=createdTime&q=${encodeURIComponent(this.q(kind))}&fields=${encodeURIComponent(`nextPageToken,files(${fields})`)}${page ? `&pageToken=${encodeURIComponent(page)}` : ""}`;
      const got = await this.json<{ files?: Meta[]; nextPageToken?: string }>(url, {}, "list");
      out.push(...(got.files ?? []));
      page = got.nextPageToken ?? "";
    } while (page);
    return out;
  }

  /** The house file in Drive (the first one made, should there be two). */
  private async houseFile(): Promise<Meta | undefined> {
    return (await this.find("house"))[0];
  }

  /** Drive has this home's house already (turning sync on: use it, or replace it?). */
  async exists(): Promise<boolean> {
    const f = await this.houseFile();
    this.file = f?.id;
    return !!f;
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
    return this.json<Meta>(`${UPLOAD}/${encodeURIComponent(id)}?uploadType=media&fields=id,version`, { method: "PATCH", headers: { "Content-Type": mime }, body }, "upload");
  }

  async pull(): Promise<string | null> {
    if (!this.file) {
      const f = await this.houseFile();
      if (!f) return null; // (none yet: the next save makes it)
      this.file = f.id;
    }
    const res = await this.call(`${API}/${encodeURIComponent(this.file)}?fields=version,trashed`, {}, "check");
    if (res.status === 404) {
      this.file = this.seen = undefined; // (deleted in Drive: looked for again, else made again)
      return this.pull();
    }
    if (!res.ok) throw failure(res.status, "check");
    const meta = (await res.json()) as Meta;
    if (meta.trashed) {
      this.file = this.seen = undefined;
      return null;
    }
    if (meta.version && meta.version === this.seen) return null;
    const got = await this.call(`${API}/${encodeURIComponent(this.file)}?alt=media`, {}, "read");
    if (!got.ok) throw failure(got.status, "read");
    const text = await got.text();
    this.seen = meta.version;
    return text;
  }

  async push(text: string): Promise<void> {
    this.file ??= (await this.houseFile())?.id ?? (await this.create("Room Tiles house.json", "house", "application/json"));
    const done = await this.upload(this.file, text, "application/json");
    this.seen = done.version;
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
    if (!res.ok) throw failure(res.status, "picture");
    return res.blob();
  }

  async dropPicture(name: string): Promise<void> {
    const f = this.pics?.get(name);
    if (!f) return;
    const res = await this.call(`${API}/${encodeURIComponent(f.id)}`, { method: "DELETE" }, "delete");
    if (!res.ok && res.status !== 404) throw failure(res.status, "delete");
    this.pics!.delete(name);
  }
}
