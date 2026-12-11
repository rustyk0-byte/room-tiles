// <rt-robot-editor>: a robot vacuum's settings (Add and the pencil on the
// Appliances page) - its name, and what it can do: alerts (Matter robots) and
// room cleaning (needs HA's clean_area and its rooms linked to HA areas; the tile opens its room queue),
// and for such a vacuum: NFC tags (vacuum-links.ts - HA's blueprint import).
// A draft: nothing is stored until Add / Save changes.

import { LitElement, css, html, nothing } from "lit";
import { DialogPin } from "./dialog-pin";
import type { HomeAssistant, RobotProfile, RoomTilesDoc } from "./types";
import { dialogStyles, noSelectStyles, rowStyles, groupStyles, setUpDevice, ScrollFades, saveError } from "./ui";
import "./unsaved";
import { t } from "./i18n";
import { host } from "./host/host";
import { BLUEPRINT_NAMES, BLUEPRINTS_PATH, hasBlueprint, importPath, type VacuumBlueprint } from "./vacuum-links";
import { shared } from "./data/current";
import { feature } from "./host/host";
import type { MapData } from "./map";
import { roomsOf } from "./vacqueue";

const CLEAN_AREA = 16384; // VacuumEntityFeature.CLEAN_AREA

export class RtRobotEditor extends LitElement {
  /** fades where a scrolling area has more (ui.ts ScrollFades) */
  protected readonly _scrollFades = new ScrollFades(this, ".list");

  /** the dialog's top edge stays put while its content changes (dialog-pin.ts) */
  readonly dialogPin = new DialogPin(this);
  static properties = {
    hass: { attribute: false },
    doc: { attribute: false },
    profile: { attribute: false },
    adding: { type: Boolean },
    _draft: { state: true },
    _ask: { state: true },
    _confirmRemove: { state: true },
    _tagReady: { state: true },
    _busy: { state: true },
    _error: { state: true },
  };

  hass?: HomeAssistant;
  doc?: RoomTilesDoc;
  profile?: RobotProfile;
  adding = false;
  private _draft?: RobotProfile;
  private _ask = false;
  private _confirmRemove = false;
  private _busy = false;
  private _error = "";
  /** the tag blueprint is in HA already: "Add a tag" (HA's blueprint list),
   *  else "Set up" (HA's import); asked once when the group shows */
  private _tagReady = false;
  private _tagAsked = false;

  private _askTagReady(): void {
    const hass = this.hass;
    const ask = hass?.connection?.sendMessagePromise;
    if (this._tagAsked || !hass || !ask) return;
    this._tagAsked = true;
    void hasBlueprint((msg) => ask.call(hass.connection, msg), "vacuum_tag").then((ready) => (this._tagReady = ready));
  }

  private _setUp(bp: VacuumBlueprint): void {
    this._close();
    host().openHaPage?.(importPath(bp));
  }

  private _addTag(): void {
    this._close();
    host().openHaPage?.(BLUEPRINTS_PATH);
  }

  private _tags() {
    this._askTagReady();
    return html`<div class="group">
      <div class="group-head"><ha-icon icon="mdi:nfc-variant"></ha-icon>${t("robot.links_title")}</div>
      <div class="info">${t("robot.links_info")}</div>
      <div class="setting">
        <span class="label">${t("robot.tag_automation")}</span>
        ${this._tagReady
          ? html`<button class="btn" @click=${this._addTag}>${t("robot.add_tag")}</button>`
          : html`<button class="btn" @click=${() => this._setUp("vacuum_tag")}>${t("robot.set_up")}</button>`}
      </div>
      ${this._tagReady ? html`<div class="info">${t("robot.add_tag_how", { name: BLUEPRINT_NAMES.vacuum_tag })}</div>` : nothing}
    </div>`;
  }

  private get _view(): RobotProfile {
    return this._draft ?? this.profile!;
  }

  private get _dirty(): boolean {
    return this.adding || (this._draft !== undefined && JSON.stringify(this._draft) !== JSON.stringify(this.profile));
  }

  private _close(): void {
    this.dispatchEvent(new CustomEvent("close", { bubbles: true, composed: true }));
  }

  private _tryClose(): void {
    if (this._dirty && !this.adding) this._ask = true;
    else this._close();
  }

  private async _run(fn: () => Promise<unknown>): Promise<void> {
    this._busy = true;
    this._error = "";
    try {
      await fn();
      this._close();
    } catch (err) {
      this._error = saveError(err);
    } finally {
      this._busy = false;
    }
  }

  private _save(): Promise<void> {
    return this._run(() => this._store());
  }

  private _store(): Promise<unknown> {
    const p = this._view;
    const robot = {
      id: p.id,
      name: p.name.trim() || this.profile!.name,
      vacuum: p.vacuum,
      error: p.error,
      preset: p.preset,
      // (rooms matched here - Google homes; HA matches them itself)
      ...(p.rooms ? { rooms: p.rooms } : {}),
    };
    return setUpDevice(this, "set_robot", { robot }, robot.name);
  }

  private _remove(): void {
    if (!this._confirmRemove) {
      this._confirmRemove = true;
      return;
    }
    void this._run(() =>
      shared().edit("ignore_device", { kind: "robot", device: this.profile!, set_up_id: this.profile!.id }),
    );
  }

  /** The vacuum's areas drawn on the maps (Google homes): choices too. */
  private get _drawnAreas(): { id: string; name: string }[] {
    return this.doc?.vacuums?.[this._view.vacuum]?.zones ?? [];
  }

  /** A vacuum room's choice in the draft: a room id, one of the vacuum
   *  areas on the maps, or "none" (not picked, or what was picked is gone:
   *  what it's matched to now - the room with its name, else "none"). */
  private _choice(room: { id: string; to: string }): string {
    const chosen = this._view.rooms?.[room.id];
    if (chosen === "none" || (chosen && (this.hass?.areas?.[chosen] || this._drawnAreas.some((z) => z.id === chosen)))) return chosen;
    return room.to;
  }

  /** A vacuum room that needs a look (in the draft - the dot): not matched
   *  and not set to None on purpose, or matched to a room that isn't on any
   *  map (vacqueue.ts roomsOf) - the queue can't clean it. */
  private _waiting(room: { id: string; to: string }): boolean {
    const c = this._choice(room);
    if (c === "none") return !this._view.rooms?.[room.id];
    if (this._drawnAreas.some((z) => z.id === c)) return false;
    const vacuum = this._view.vacuum;
    return !((this.doc?.maps ?? []) as MapData[]).some((m) => roomsOf(m, c, vacuum).length);
  }

  /** Save, then the map editor in this vacuum's view (to draw its vacuum
   *  areas): nothing to save - straight there. */
  private async _draw(): Promise<void> {
    const go = () => this.dispatchEvent(new CustomEvent("draw-vacuum-areas", { bubbles: true, composed: true, detail: { vacuum: this._view.vacuum } }));
    if (!this._dirty) {
      go();
      this._close();
      return;
    }
    this._busy = true;
    this._error = "";
    try {
      await this._store();
      go();
      this._close();
    } catch (err) {
      this._error = saveError(err);
    } finally {
      this._busy = false;
    }
  }

  /** The vacuum's rooms: where Room Tiles matches them (Google homes), each
   *  matched to a room or kept as a vacuum area (Home Assistant maps them in
   *  its own settings) - and drawing the vacuum areas on the map. */
  private _rooms() {
    const vac = this.doc?.vacuums?.[this._view.vacuum];
    if (!this._cleanArea || !(vac?.rooms?.length || vac?.areas.length)) return nothing;
    const homeRooms = Object.values(this.hass?.areas ?? {}).sort((a, b) => a.name.localeCompare(b.name));
    const set = (id: string, to: string) => {
      const p = this._view;
      this._draft = { ...p, rooms: { ...(p.rooms ?? {}), [id]: to } };
    };
    return html`<div class="group">
      <div class="group-head"><ha-icon icon="mdi:floor-plan"></ha-icon>${t("robot.rooms_title")}</div>
      ${vac.rooms?.length
        ? html`<div class="info">${t("robot.rooms_info")}</div>
            ${vac.rooms.map((r) => {
              const v = this._choice(r);
              return html`<div class="setting">
                <span class="label">${this._waiting(r) ? html`<span class="dot" aria-label=${t("common.needs_attention")}></span>` : nothing}${r.name}</span>
                <select aria-label=${r.name} @change=${(e: Event) => set(r.id, (e.target as HTMLSelectElement).value)}>
                  <option value="none" ?selected=${v === "none"}>${t("common.none")}</option>
                  ${homeRooms.map((a) => html`<option value=${a.area_id} ?selected=${v === a.area_id}>${a.name}</option>`)}
                  ${this._drawnAreas.map((z) => html`<option value=${z.id} ?selected=${v === z.id}>${z.name}</option>`)}
                </select>
              </div>`;
            })}`
        : nothing}
      <div class="setting">
        <span class="label">${t("robot.draw_info")}</span>
        <button class="btn draw" ?disabled=${this._busy} @click=${this._draw}>${t("menu.map_editor")}</button>
      </div>
    </div>`;
  }

  private get _cleanArea(): boolean {
    const st = this.hass?.states[this._view.vacuum];
    return !!(Number(st?.attributes.supported_features ?? 0) & CLEAN_AREA);
  }

  render() {
    const p = this._view;
    const name = (e: string | null) => (e && (this.hass?.states[e]?.attributes.friendly_name as string | undefined)) || e || "";
    return html`
      <div class="scrim" style="--z:30"></div>
      <div class="dialog" style="--z:30" role="dialog" aria-label=${t("common.settings_of", { name: p.name })}>
        <div class="head">
          <div class="title">${this.adding ? t("common.add_name", { name: this.profile!.name }) : this.profile!.name}</div>
          <button class="x" aria-label=${t("common.close")} title=${t("common.close")} @click=${this._tryClose}><ha-icon icon="mdi:close"></ha-icon></button>
        </div>
        <div class="list">
          <div class="group">
          <div class="group-head"><ha-icon icon="mdi:robot-vacuum"></ha-icon>${t("robot.title")}</div>
          <div class="setting">
            <span class="label">${t("common.name")}</span>
            <input
              .value=${p.name}
              aria-label=${t("common.name")}
              @input=${(e: Event) => (this._draft = { ...p, name: (e.target as HTMLInputElement).value })}
            />
          </div>
          </div>
          <div class="group">
          <div class="group-head"><ha-icon icon="mdi:format-list-checks"></ha-icon>${t("robot.can_do")}</div>
          <div class="info">${t("robot.tile_shows", { name: name(p.vacuum) })}</div>
          <div class="info">
            ${p.error ? t("robot.alerts_needs_you") : t("robot.alerts_faults")}
          </div>
          ${(() => {
            const vac = this.doc?.vacuums?.[p.vacuum];
            if (!this._cleanArea) return html`<div class="info">${t("robot.rooms_not_supported")}</div>`;
            // Room Tiles matches them (the list below): its own words, as the draft has them
            if (vac?.rooms) return vac.rooms.some((r) => this._waiting(r)) ? html`<div class="info warn">${t("robot.rooms_not_matched")}</div>` : html`<div class="info">${t("robot.rooms_supported")}</div>`;
            // none mapped, or a room it reports isn't: one message, no list
            return !(vac?.areas ?? []).length || vac?.unmapped
              ? html`<div class="info warn">${t("robot.rooms_not_set_up")}</div>`
              : html`<div class="info">${t("robot.rooms_supported")}</div>`;
          })()}
          </div>
          ${this._rooms()}
          ${(() => {
            const vac = this.doc?.vacuums?.[p.vacuum];
            const rooms = vac?.areas ?? [];
            // (NFC tags: Home Assistant's automations - not in other smart homes)
            return feature("robots") === "full" && !this.adding && this._cleanArea && rooms.length && !vac?.unmapped ? this._tags() : nothing;
          })()}
          ${!this.adding
            ? html`<div class="group">
                  <div class="group-head"><ha-icon icon="mdi:eye-off-outline"></ha-icon>${t("common.ignore")}</div>
                  <div class="setting">
                  <span class="label">${t("common.ignore_info")}</span>
                  <button class="danger" ?disabled=${this._busy} @click=${this._remove}>
                    ${this._confirmRemove ? t("common.ignore_again") : t("common.ignore")}
                  </button>
                </div>
                </div>`
            : nothing}
        </div>
        ${this._error ? html`<div class="warn">${this._error}</div>` : nothing}
        <div class="footer">
          <button ?disabled=${this._busy} @click=${this._close}>${t("common.cancel")}</button>
          <button class="primary" ?disabled=${this._busy || !this._dirty} @click=${() => this._save()}>
            ${this.adding ? t("common.add") : t("common.save_changes")}
          </button>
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

  static styles = [
    noSelectStyles,
    groupStyles,
    dialogStyles,
    rowStyles,
    css`
      :host {
        --dialog-w: 480px;
      }
      .info {
        font-size: 0.85rem;
        color: var(--rt-text-secondary);
        padding: 2px 4px 6px;
      }
      .info.warn {
        color: var(--rt-light);
      }
      input:not([type]) {
        width: 11em;
      }
      select {
        max-width: 12em;
        min-height: 48px;
      }
      .dot {
        display: inline-block;
        width: 10px;
        height: 10px;
        border-radius: 50%;
        background: var(--rt-light);
        margin-right: 8px;
        vertical-align: middle;
      }
      .btn {
        min-height: 48px;
        min-width: 5em;
        border: 1px solid var(--rt-tile-border);
        background: var(--rt-button);
        border-radius: 10px;
        padding: 8px 12px;
      }
      .danger {
        border: 1px solid var(--rt-tile-border);
        background: var(--rt-button);
        border-radius: 10px;
        padding: 8px 12px;
        color: var(--rt-light);
      }
    `,
  ];
}

if (!customElements.get("rt-robot-editor")) customElements.define("rt-robot-editor", RtRobotEditor);
