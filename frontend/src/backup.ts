// <rt-backup>: Back up and restore (settings menu). Save a copy of the whole
// shared setup, its photos with it, or load one to replace the setup - the
// same file in Home Assistant and in the apps (data/shared-data.ts
// exportFile / importFile), so a setup also moves from one to the other.
// Loading asks first. Shown where the house allows either (SharedStatus
// canExport / canImport: Home Assistant's admins).

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { DialogPin } from "./dialog-pin";
import { dialogStyles, noSelectStyles } from "./ui";
import { host } from "./host/host";
import { shared } from "./data/current";
import { SharedDataError } from "./data/shared-data";
import { t } from "./i18n";

type Step = "start" | "confirm" | "busy" | "done";

/** The copy's file name: the day it was made (copies side by side sort by it). */
export function copyName(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `room-tiles-${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}.zip`;
}

/** What went wrong, for the screen (the importFile / exportFile refusal). */
export function backupError(e: unknown): string {
  if (!(e instanceof SharedDataError)) return t("backup.err_failed");
  if (e.code === "not_allowed") return t("backup.err_admin");
  if (e.code === "offline") return t("backup.err_offline");
  if (e.code !== "invalid") return t("backup.err_failed");
  if (e.message === "newer") return t("backup.err_newer");
  if (e.message === "too_big") return t("backup.err_too_big");
  return t("backup.err_format"); // (not a copy, or its data isn't right)
}

/** The browser's download (no host of its own: a page in HA or a browser). */
function download(name: string, file: Blob): Promise<void> {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return Promise.resolve();
}

export class RtBackup extends LitElement {
  readonly dialogPin = new DialogPin(this);
  static properties = {
    _step: { state: true },
    _file: { state: true },
    _error: { state: true },
    _saving: { state: true },
  };
  private _step: Step = "start";
  private _file?: File;
  private _error?: string;
  private _saving = false;

  private _close = () => {
    if (this._step === "busy") return; // (the setup is being replaced: stays until it's done)
    this.dispatchEvent(new CustomEvent("close", { bubbles: true, composed: true }));
  };

  private async _save(): Promise<void> {
    this._error = undefined;
    this._saving = true;
    try {
      const file = await shared().exportFile();
      await (host().saveFile ?? download)(copyName(), file);
    } catch (e) {
      console.warn("Room Tiles: the copy wasn't saved", (e as SharedDataError)?.code, (e as Error)?.message ?? e);
      this._error = backupError(e);
    } finally {
      this._saving = false;
    }
  }

  private _choose(e: Event): void {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = ""; // (the same file again: chosen again)
    if (!file) return;
    this._error = undefined;
    this._file = file;
    this._step = "confirm";
  }

  private async _load(): Promise<void> {
    this._step = "busy";
    try {
      await shared().importFile(this._file!);
      this._step = "done";
    } catch (e) {
      console.warn("Room Tiles: the copy wasn't loaded", (e as SharedDataError)?.code, (e as Error)?.message ?? e);
      this._error = backupError(e);
      this._step = "start";
    }
  }

  render(): TemplateResult {
    const title = t("backup.title");
    return html`
      <div class="scrim" @click=${this._close}></div>
      <div class="dialog" role="dialog" aria-label=${title}>
        <div class="head">
          <div class="title">${this._step === "confirm" ? t("backup.confirm_title") : title}</div>
          <button class="x" aria-label=${t("common.close")} title=${t("common.close")} @click=${this._close}><ha-icon icon="mdi:close"></ha-icon></button>
        </div>
        ${this._body()}
      </div>
    `;
  }

  private _body(): TemplateResult {
    if (this._step === "confirm") {
      return html`
        <div class="intro">${t("backup.confirm", { file: this._file?.name ?? "" })}</div>
        <div class="footer">
          <button @click=${() => ((this._step = "start"), (this._file = undefined))}>${t("common.cancel")}</button>
          <button class="primary" @click=${() => void this._load()}>${t("backup.replace")}</button>
        </div>
      `;
    }
    if (this._step === "busy") return html`<div class="intro">${t("backup.loading")}</div>`;
    if (this._step === "done") {
      return html`
        <div class="intro">${t("backup.done")}</div>
        <div class="footer"><button class="primary" @click=${this._close}>${t("common.done")}</button></div>
      `;
    }
    const status = shared().status();
    return html`
      <div class="intro">${t("backup.intro")}</div>
      ${this._error ? html`<div class="warn" role="alert">${this._error}</div>` : nothing}
      <div class="actions">
        ${status.canExport
          ? html`<button class="row" ?disabled=${this._saving} @click=${() => void this._save()}>
              <ha-icon icon="mdi:content-save-outline"></ha-icon>${this._saving ? t("backup.saving") : t("backup.save")}
            </button>`
          : nothing}
        ${status.canImport
          ? html`<label class="row">
              <ha-icon icon="mdi:folder-open-outline"></ha-icon>${t("backup.load")}
              <input type="file" accept=".zip,.json,application/zip,application/json" @change=${(e: Event) => this._choose(e)} />
            </label>`
          : nothing}
      </div>
    `;
  }

  static styles = [
    noSelectStyles,
    dialogStyles,
    css`
      :host {
        --dialog-w: 420px;
      }
      .actions {
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding: 4px 0 8px;
      }
      .row {
        display: flex;
        align-items: center;
        gap: 12px;
        min-height: 48px;
        padding: 0 14px;
        border-radius: 10px;
        border: 1px solid var(--rt-tile-border);
        background: none;
        color: var(--rt-text);
        font: inherit;
        cursor: pointer;
        box-sizing: border-box;
      }
      .row[disabled] {
        opacity: 0.6;
        cursor: default;
      }
      .row input {
        display: none;
      }
    `,
  ];
}

if (!customElements.get("rt-backup")) customElements.define("rt-backup", RtBackup);
