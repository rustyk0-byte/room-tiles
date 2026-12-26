// <rt-tile-editor>: edit one slot of an area's grid (dashboard edit mode).
//
// - what the slot will show: the entity's full name, area and short name
//   (read-only; "Change short name" opens the Short names dialog on it -
//   THE place short names change)
// - the picker: Map tile, empty, and entities - full names first, the short
//   name if it has one, its area; this area's entities by default, "All
//   areas" and a search box. An entity not in the catalog yet is added
//   (room_tiles.catalog_add: kind from HA, short name suggested).
// Everything is a DRAFT until "Save changes": picking an entity / Map / Empty
// and editing names only changes the draft; Save applies it all (through the
// room_tiles actions); Cancel discards it; the X / backdrop ask first if it changed.

import "./unsaved";
import { dialogStyles, noSelectStyles, groupStyles, ScrollFades, saveError, typingStyles, TYPING_LINGER_MS } from "./ui";
import { ALL_AREAS, areaFilter, areaName, areaOf, candidatesIn, fullName, sameNamed, telling, type Candidate } from "./picker";
import { LitElement, css, html, nothing } from "lit";
import { DialogPin } from "./dialog-pin";
import type { Area, HomeAssistant, Layout, PhotoData, RoomTilesDoc, Tile, TileKind } from "./types";
import { t } from "./i18n";
import "./photos"; // (<rt-photo-img>: the Photo tile's pictures)
import type { EditName } from "./data/shared-data";
import { shared } from "./data/current";
import { CALENDAR_COLORS } from "./calendar";
import { MAX_TILE_CALENDARS } from "./core/house";
import { host } from "./host/host";



/** What the slot will hold: a tile kind with its entity, a Photo tile's
 *  photo, or a Calendar tile's calendars (in order: their dots' colors). */
type Target = { kind: TileKind; entity?: string; photo?: string; calendars?: string[]; showNames?: boolean };

export class RtTileEditor extends LitElement {
  /** fades where a scrolling area has more (ui.ts ScrollFades) */
  protected readonly _scrollFades = new ScrollFades(this, ".list");

  /** the dialog's top edge stays put while its content changes (dialog-pin.ts) */
  readonly dialogPin = new DialogPin(this);
  static properties = {
    _ask: { state: true },
    hass: { attribute: false },
    doc: { attribute: false },
    area: { attribute: false },
    layout: { type: String },
    slotIndex: { type: Number },
    _query: { state: true },
    _filter: { state: true },
    _typing: { state: true },
    _busy: { state: true },
    _error: { state: true },
    _draft: { state: true },
    _calAccess: { state: true },
  };

  hass?: HomeAssistant;
  doc?: RoomTilesDoc;
  area?: Area;
  layout: Layout = "5x2";
  slotIndex = 0;
  private _query = "";
  private _filter?: string; // the area filter, once changed (starts at the tile's area)
  private _typing = false; // the search has the keyboard (typingStyles)
  private _busy = false;
  private _error = "";
  /** what the slot will hold once saved (undefined = unchanged); a Photo
   *  tile: its photo (none yet: one to pick) */
  private _draft?: Target;
  /** calendar tiles show the device's own calendars (Host.calendarAccess):
   *  allowed, not yet, or said no; undefined: not asked yet / not such a home */
  private _calAccess?: "yes" | "no" | "denied";

  private get _tile(): Tile | null {
    return this.area?.tiles[this.layout]?.[this.slotIndex] ?? null;
  }


  /** "Save your changes?" showing (X / backdrop with unsaved changes) */
  private _ask = false;

  /** X / backdrop: with unsaved changes ask (Save changes / Discard / Keep
   *  editing - docs/UI.md), else just close. Cancel discards without asking. */
  private _tryClose(): void {
    if (this._tileChanged) this._ask = true;
    else this._close();
  }

  private _close(): void {
    this.dispatchEvent(new CustomEvent("close", { bubbles: true, composed: true }));
  }

  /** The backdrop ignores the tap that opened the editor (touch screens send
   *  its click after the finger lifts, onto whatever is there by then). */

  private async _run(fn: () => Promise<unknown>): Promise<void> {
    this._busy = true;
    this._error = "";
    try {
      await fn();
    } catch (err) {
      this._error = saveError(err);
    } finally {
      this._busy = false;
    }
  }

  private _call(service: EditName, data: Record<string, unknown>): Promise<unknown> {
    return shared().edit(service, data);
  }

  private _where(): Record<string, unknown> {
    return { area: this.area!.id, layout: this.layout, slot: this.slotIndex };
  }

  // ---- candidates (shared with the map editor: picker.ts) ---------------------------

  private _areaOf(entity: string): string | undefined {
    return areaOf(this.hass, entity);
  }

  private _candidates(): Candidate[] {
    return candidatesIn(this.hass, this.doc, this._areaFilter, this._query);
  }

  private get _areaFilter(): string {
    return this._filter ?? (this.area?.id || ALL_AREAS);
  }

  private _areaName(id?: string): string {
    return areaName(this.hass, this.doc, id);
  }

  // ---- the draft -------------------------------------------------------------------

  /** The tile as it will be after saving. */
  private get _target(): Target {
    if (this._draft) return this._draft;
    const t = this._tile;
    return t ? { kind: t.kind, entity: t.entity, photo: t.photo, calendars: t.calendars, showNames: t.show_names !== false } : { kind: "blank" };
  }

  private get _tileChanged(): boolean {
    const t = this._tile;
    const d = this._draft;
    if (!d) return false;
    if (d.kind === "calendar" && t?.kind === "calendar")
      return (t.calendars ?? []).join() !== (d.calendars ?? []).join() || (t.show_names !== false) !== (d.showNames !== false);
    return (t?.kind ?? "blank") !== d.kind || (t?.entity ?? undefined) !== d.entity || (t?.photo ?? undefined) !== d.photo;
  }

  /** The Photo tile's choice: the photos in the area filter's area (all:
   *  every photo), matching the search. */
  private _photos(): PhotoData[] {
    const q = this._query.trim().toLowerCase();
    const area = this._areaFilter;
    return (this.doc?.photos ?? []).filter((p) => (area === ALL_AREAS || p.area === area) && (!q || p.name.toLowerCase().includes(q)));
  }

  /** Entity-wide settings (short name...) live in their own editor. */
  /** The Short names dialog, on this entity, ready to edit (THE place
   *  short names change). */
  private _editShortName(entity: string): void {
    this.dispatchEvent(new CustomEvent("edit-short-name", { detail: { entity }, bubbles: true, composed: true }));
  }


  // MIRRORED: firmware/components/room_tiles/board_edit.cpp (the Calendar tile's picks) - a change here must be made there too.
  /** A new Calendar tile starts with the home's calendars (Weather and
   *  calendars - the idle page's); one already there keeps its own. */
  private _choose(kind: TileKind, entity?: string, photo?: string): void {
    const tile = this._tile;
    const home = this.doc?.settings?.idle_calendars ?? [];
    this._draft =
      kind === "calendar"
        ? { kind, calendars: tile?.kind === "calendar" ? (tile.calendars ?? []) : [...home], showNames: tile?.kind === "calendar" ? tile.show_names !== false : true }
        : { kind, entity, photo };
    this._error = "";
  }

  /** The calendars HA has: [entity, name] by name. The device's own (a
   *  Google home in the app): also the tile's ones this device hasn't got
   *  (another account's), to untick. */
  private _calendarChoices(ticked: string[] = []): [string, string][] {
    const q = this._query.trim().toLowerCase();
    const states = this.hass?.states ?? {};
    const elsewhere = host().calendarAccess ? ticked.filter((e) => !states[e]) : [];
    const away = (e: string) => {
      const words = e.slice("calendar.".length).replace(/_[0-9a-f]{8}$/, "").replace(/_/g, " ");
      return `${words.charAt(0).toUpperCase()}${words.slice(1)} - ${t("tile_editor.calendar_elsewhere")}`;
    };
    return [
      ...Object.keys(states)
        .filter((e) => e.startsWith("calendar.") && !this.hass?.entities?.[e]?.hidden)
        .map((e): [string, string] => [e, fullName(this.hass, e)]),
      ...elsewhere.map((e): [string, string] => [e, away(e)]),
    ]
      .filter(([e, n]) => !q || n.toLowerCase().includes(q) || e.includes(q))
      .sort((a, b) => a[1].localeCompare(b[1]));
  }

  /** Whether this device's calendars may be read (asked the first time the Calendar tile shows). */
  private _checkCalendarAccess(): void {
    const access = host().calendarAccess;
    if (!access) return;
    void access.granted().then((ok) => {
      if (ok) this._calAccess = "yes";
      else if (this._calAccess !== "denied") this._calAccess = "no";
    });
  }

  private async _askCalendarAccess(): Promise<void> {
    const ok = await host().calendarAccess?.ask().catch(() => false);
    this._calAccess = ok ? "yes" : "denied";
  }

  private readonly _onShow = () => document.visibilityState === "visible" && this._calAccess && this._calAccess !== "yes" && this._checkCalendarAccess();

  connectedCallback(): void {
    super.connectedCallback();
    document.addEventListener("visibilitychange", this._onShow); // (back from the device's settings)
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    document.removeEventListener("visibilitychange", this._onShow);
  }

  /** In a home that shows the device's calendars: the user allows it here first. */
  private _renderCalendarAccess() {
    const access = host().calendarAccess;
    if (!access || this._calAccess === "yes") return nothing;
    if (this._calAccess === undefined) {
      this._checkCalendarAccess();
      return nothing;
    }
    const denied = this._calAccess === "denied";
    return html`<div class="cal-access">
      <div class="hint">${t(denied ? "tile_editor.calendars_off" : "tile_editor.device_calendars")}</div>
      ${denied
        ? access.settings
          ? html`<button @click=${() => void access.settings!()}><ha-icon icon="mdi:cog-outline"></ha-icon> ${t("tile_editor.open_settings")}</button>`
          : nothing
        : html`<button @click=${() => void this._askCalendarAccess()}><ha-icon icon="mdi:calendar-lock-open-outline"></ha-icon> ${t("tile_editor.allow_calendars")}</button>`}
    </div>`;
  }

  private _tickCalendar(entity: string, on: boolean): void {
    const d = this._target;
    const list = (d.calendars ?? []).filter((c) => c !== entity);
    if (on && list.length < MAX_TILE_CALENDARS) list.push(entity);
    this._draft = { ...d, calendars: list };
  }

  // MIRRORED: firmware/components/room_tiles/board_calendar.cpp open_calendar_pick_ - a change here must be made there too.
  /** The Calendar tile's choice: HA's calendars (ticked ones show their
   *  dot's color) and whether event names show. */
  private _renderCalendars(target: Target) {
    const ticked = target.calendars ?? [];
    const choices = this._calendarChoices(ticked);
    return html`<label class="check names">
        <input
          type="checkbox"
          .checked=${target.showNames !== false}
          ?disabled=${this._busy}
          @change=${(e: Event) => (this._draft = { ...target, showNames: (e.target as HTMLInputElement).checked })}
        />
        ${t("tile_editor.show_event_names")}
      </label>
      ${this._renderCalendarAccess()}
      ${choices.length
        ? choices.map(([e, name]) => {
            const i = ticked.indexOf(e);
            return html`<label class="check cal">
              <input
                type="checkbox"
                .checked=${i >= 0}
                ?disabled=${this._busy || (i < 0 && ticked.length >= MAX_TILE_CALENDARS)}
                @change=${(ev: Event) => this._tickCalendar(e, (ev.target as HTMLInputElement).checked)}
              />
              <span class="dot" style=${i >= 0 ? `background:${CALENDAR_COLORS[i % CALENDAR_COLORS.length]}` : ""}></span>
              <span class="full">${name}</span>
            </label>`;
          })
        : html`<div class="hint">${t(this._query.trim() ? "tile_editor.no_matching_calendars" : "tile_editor.no_calendars")}</div>`}`;
  }

  private _save(): void {
    const target = this._target;
    const changed = this._tileChanged;
    void this._run(async () => {
      if (target.kind === "calendar") {
        if (changed) await this._call("set_tile", { ...this._where(), kind: "calendar", calendars: target.calendars ?? [], show_names: target.showNames !== false });
      } else if (target.kind === "blank" || target.kind === "map") {
        if (changed) {
          if (target.kind === "blank") await this._call("clear_tile", this._where());
          else await this._call("set_tile", { ...this._where(), kind: "map" });
        }
      } else if (target.kind === "photo") {
        if (changed && target.photo) await this._call("set_tile", { ...this._where(), kind: "photo", photo: target.photo });
      } else if (target.entity) {
        const inCatalog = this.doc?.catalog.entries.some((e) => e.entity === target.entity);
        // a new entity: kind worked out by HA, short name suggested
        if (!inCatalog) await this._call("catalog_add", { entity: target.entity });
        if (changed) await this._call("set_tile", { ...this._where(), entity: target.entity });
      }
      this._close(); // saved
    });
  }

  // ---- rendering -------------------------------------------------------------------

  /** The Photo tile's photos to pick from: its picture, name and area. */
  private _renderPhotos(chosen?: string) {
    const photos = this._photos();
    if (!photos.length)
      return html`<div class="hint">
        ${this._query.trim() ? t("common.nothing_in_area") : t("tile_editor.no_photos_in_area")}
        ${this._areaFilter === ALL_AREAS ? nothing : html`<button class="link" @click=${() => (this._filter = ALL_AREAS)}>${t("tile_editor.all_photos")}</button>`}
      </div>`;
    return photos.map(
      (p) => html`<button class="cand photo ${chosen === p.id ? "on" : ""}" ?disabled=${this._busy} @click=${() => this._choose("photo", undefined, p.id)}>
        <rt-photo-img .hass=${this.hass} .file=${p.file} .crop=${p.crop} size="thumb"></rt-photo-img>
        <span class="pname">
          <span class="full">${p.name}</span>
          <span class="meta">${this._areaName(p.area)}</span>
        </span>
      </button>`,
    );
  }

  render() {
    const target = this._target;
    const entry = target.entity ? this.doc?.catalog.entries.find((e) => e.entity === target.entity) : undefined;
    const photoMode = target.kind === "photo";
    const calMode = target.kind === "calendar";
    const dirty = this._tileChanged && (!photoMode || !!target.photo);
    const list = photoMode || calMode ? [] : this._candidates();
    const dupes = sameNamed(list);
    const photo = photoMode ? this.doc?.photos?.find((p) => p.id === target.photo) : undefined;
    const label =
      target.kind === "blank"
        ? t("tile_editor.empty_tile")
        : target.kind === "map"
          ? t("tile_editor.map_tile")
          : calMode
            ? t("tile_editor.calendar_tile")
          : photoMode
            ? photo
              ? t("tile_editor.photo_tile", { name: photo.name })
              : t("tile_editor.pick_photo")
            : target.entity
              ? fullName(this.hass, target.entity)
              : "";
    return html`
      <div class="scrim"></div>
      <div class="dialog ${this._typing ? "typing" : ""}" role="dialog" aria-label=${t("tile_editor.dialog")}>
        <div class="head">
          <div class="title">${t("tile_editor.title", { area: this.area?.short_name ?? "", n: this.slotIndex + 1 })}</div>
          <button class="x" aria-label=${t("common.close")} title=${t("common.close")} @click=${this._tryClose}><ha-icon icon="mdi:close"></ha-icon></button>
        </div>

        <section class="group current ${this._tileChanged ? "changed" : ""}">
          <div class="group-head"><ha-icon icon="mdi:view-grid-outline"></ha-icon>${t("tile_editor.this_tile")}</div>
          <div class="row">
            <span class="k">${t("tile_editor.shows")}</span>
            <span class="full big">${label}</span>
            ${this._tileChanged ? html`<span class="tag">${t("tile_editor.changed")}</span>` : html`<span></span>`}
          </div>
          ${target.entity
            ? html`
                <div class="row">
                  <span class="k">${t("common.area")}</span><span class="full">${this._areaName(this._areaOf(target.entity))}</span><span></span>
                </div>
                <div class="row">
                  <span class="k">${t("tile_editor.short_name")}</span>
                  <span class="full">${entry?.short_name ?? html`<i>${t("tile_editor.suggested")}</i>`}</span>
                  ${entry
                    ? html`<button class="link" @click=${() => this._editShortName(target.entity!)}>${t("tile_editor.change_short")}</button>`
                    : html`<span></span>`}
                </div>
              `
            : nothing}
        </section>

        <section class="group picker">
          <div class="group-head"><ha-icon icon="mdi:magnify"></ha-icon>${photoMode ? t("tile_editor.pick_photo") : calMode ? t("tile_editor.pick_calendars") : t("tile_editor.change_entity")}</div>
          <div class="search">
            <input
              type="search"
              placeholder=${photoMode ? t("tile_editor.search_photos") : calMode ? t("tile_editor.search_calendars") : t("common.search_entities")}
              .value=${this._query}
              @input=${(e: Event) => (this._query = (e.target as HTMLInputElement).value)}
              @focus=${() => (this._typing = true)}
              @blur=${() => setTimeout(() => (this._typing = false), TYPING_LINGER_MS)}
            />
            ${calMode ? nothing : areaFilter(this.hass, this.doc, this._areaFilter, (v) => (this._filter = v))}
          </div>
          <div class="specials">
            <button class=${target.kind === "map" ? "on" : ""} ?disabled=${this._busy} @click=${() => this._choose("map")}>
              <ha-icon icon="mdi:floor-plan"></ha-icon> ${t("tile_editor.map")}
            </button>
            <button class=${calMode ? "on" : ""} ?disabled=${this._busy} @click=${() => this._choose("calendar")}>
              <ha-icon icon="mdi:calendar-month-outline"></ha-icon> ${t("tile_editor.calendar")}
            </button>
            ${this.doc?.photos?.length
              ? html`<button class=${photoMode ? "on" : ""} ?disabled=${this._busy} @click=${() => this._choose("photo", undefined, this._tile?.photo)}>
                  <ha-icon icon="mdi:image-outline"></ha-icon> ${t("tile_editor.photo")}
                </button>`
              : nothing}
            <button class=${target.kind === "blank" ? "on" : ""} ?disabled=${this._busy} @click=${() => this._choose("blank")}>
              <ha-icon icon="mdi:checkbox-blank-outline"></ha-icon> ${t("tile_editor.empty")}
            </button>
          </div>
          <div class="list">
            ${photoMode
              ? this._renderPhotos(target.photo)
              : calMode
              ? this._renderCalendars(target)
              : list.length
              ? list.map(
                  (c) => html`<button
                    class="cand ${target.entity === c.entity ? "on" : ""}"
                    ?disabled=${this._busy}
                    @click=${() => this._choose(this._kindFor(c.entity), c.entity)}
                  >
                    <span class="full">${c.full}</span>
                    <span class="meta">${c.short ? html`<b>${c.short}</b> · ` : ""}${this._areaName(c.area)}</span>
                    ${dupes.has(c.entity) ? html`<span class="meta id">${telling(this.hass, c.entity)}</span>` : nothing}
                  </button>`,
                )
              : this._areaFilter === ALL_AREAS
              ? html`<div class="hint">${t("common.no_matching_entities")}</div>`
              : html`<div class="hint">
                  ${this._query.trim() ? t("common.nothing_in_area") : t("common.no_entities_in_area")}
                  <button class="link" @click=${() => (this._filter = ALL_AREAS)}>${t("common.search_all_areas")}</button>
                </div>`}
          </div>
        </section>

        ${this._error ? html`<div class="hint warn">${this._error}</div>` : nothing}
        <div class="footer">
          <button class="secondary" ?disabled=${this._busy} @click=${this._close}>${t("common.cancel")}</button>
          <button class="primary" ?disabled=${this._busy || !dirty} @click=${() => this._save()}>${t("common.save_changes")}</button>
        </div>
      </div>
      ${this._ask
        ? html`<rt-unsaved
            @keep=${() => (this._ask = false)}
            @discard=${() => this._close()}
            @save=${() => {
              this._ask = false;
              void this._save();
            }}
          ></rt-unsaved>`
        : nothing}
    `;
  }

  /** The kind a picked entity's tile gets: the catalog's, else worked out from
   *  HA when saved (shown as the entity's domain kind meanwhile). */
  private _kindFor(entity: string): TileKind {
    const entry = this.doc?.catalog.entries.find((e) => e.entity === entity);
    if (entry) return entry.kind;
    const domain = entity.split(".")[0];
    return ({ light: "dimmable_light", fan: "fan", cover: "cover", lock: "lock", climate: "climate", vacuum: "vacuum", sensor: "appliance", scene: "scene", script: "script", weather: "weather", media_player: "music" } as Record<string, TileKind>)[domain] ?? "switch";
  }

  static styles = [noSelectStyles, groupStyles, 
    dialogStyles,
    typingStyles(".group.current, .specials"),
    css`
      :host {
        --dialog-w: 520px;
      }
    section {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .group.picker {
      gap: 8px;
    }
    .row {
      display: grid;
      grid-template-columns: 7.5em 1fr auto;
      gap: 8px;
      align-items: center;
    }
    .k {
      color: var(--rt-text-secondary);
      font-size: 0.9rem;
    }
    .full {
      overflow-wrap: anywhere;
    }
    .count {
      font-size: 0.8rem;
      color: var(--rt-text-secondary);
    }
    .hint.warn {
      color: var(--rt-light);
    }
    .current.changed {
      outline: 2px solid var(--rt-accent);
    }
    .big {
      font-weight: 700;
    }
    .tag {
      font-size: 0.75rem;
      padding: 2px 8px;
      border-radius: 8px;
      background: var(--rt-accent);
      color: var(--rt-on-accent);
    }
    .pick-title {
      font-weight: 700;
    }
    .check.names {
      padding: 4px 0 8px;
      border-bottom: 1px solid var(--rt-tile-border);
      margin-bottom: 4px;
    }
    .check.cal {
      min-height: 44px;
    }
    .cal-access {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 8px;
      padding: 4px 0 8px;
    }
    .cal-access button {
      min-height: 48px;
      display: flex;
      align-items: center;
      gap: 6px;
      border-radius: 10px;
      padding: 7px 14px;
      border: 1px solid var(--rt-tile-border);
      background: var(--rt-button);
      --mdc-icon-size: 18px;
    }
    .check .dot {
      flex: none;
      width: 12px;
      height: 12px;
      border-radius: 50%;
      border: 1px solid var(--rt-tile-border);
    }
    .specials button.on {
      border-color: var(--rt-accent);
      background: var(--rt-accent);
      color: var(--rt-on-accent);
    }
    .actions button,
    .specials button {
      border-radius: 10px;
      padding: 7px 12px;
      border: 1px solid var(--rt-tile-border);
      background: var(--rt-button);
    }
    .actions .primary {
      background: var(--rt-accent);
      color: var(--rt-on-accent);
      border-color: var(--rt-accent);
    }
    .picker {
      min-height: 0;
      flex: 1;
    }
    .search {
      display: flex;
      gap: 10px;
      align-items: center;
    }
    .search input[type="search"] {
      flex: 1;
    }
    .area-filter {
      max-width: 45%;
    }
    /* (a narrow screen: onto a second row, each row filled) */
    .specials {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    .specials button {
      flex: 1 1 auto;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      white-space: nowrap;
      --mdc-icon-size: 18px;
    }
    .cand {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 2px;
      text-align: left;
      padding: 8px 10px;
      border-radius: 10px;
      border: 1px solid transparent;
      background: var(--rt-button);
    }
    .cand.on {
      border-color: var(--rt-accent);
    }
    .cand.photo {
      flex-direction: row;
      align-items: center;
      gap: 10px;
    }
    .cand.photo rt-photo-img {
      flex: none;
      width: 96px;
    }
    .pname {
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 0;
    }
    .cand .meta {
      font-size: 0.8rem;
      color: var(--rt-text-secondary);
    }
    .meta.id {
      overflow-wrap: anywhere;
      opacity: 0.85;
    }
    `,
  ];
}

if (!customElements.get("rt-tile-editor")) customElements.define("rt-tile-editor", RtTileEditor);
