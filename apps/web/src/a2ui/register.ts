import { LitElement, css, html, nothing, svg, type PropertyValues } from "lit";

/* ══════════════════════════════════════════════════════════════════════════
 * A2UI web components (Lit). Rendered inside assistant messages via the tag
 * bridge in ./tag-renderers. Styling reads the --a2-* tokens from globals.css
 * (custom properties pierce shadow DOM), is always dark, avoids backdrop
 * filters (slow on mobile Safari) and never shifts layout on hover.
 * ════════════════════════════════════════════════════════════════════════ */

/**
 * Tolerant JSON extraction from LLM output: decodes HTML entities, strips zero-width
 * characters and trailing prose, and returns the first valid JSON value found.
 */
function safeParseJSON(text: string): any {
  if (!text) return null;
  let unescaped = text;
  try {
    unescaped = new DOMParser().parseFromString(text, "text/html").documentElement.textContent || text;
  } catch {
    /* keep raw text */
  }
  const cleaned = unescaped.replace(/[\u200b-\u200d\ufeff]/g, "").trim();
  const firstBrace = cleaned.indexOf("{");
  const firstBracket = cleaned.indexOf("[");
  const start = firstBrace !== -1 && (firstBracket === -1 || firstBrace < firstBracket) ? firstBrace : firstBracket;
  if (start === -1) {
    try {
      return JSON.parse(cleaned);
    } catch {
      return null;
    }
  }
  const end = Math.max(cleaned.lastIndexOf("}"), cleaned.lastIndexOf("]"));
  for (let i = end; i > start; i--) {
    if (cleaned[i] === "}" || cleaned[i] === "]") {
      try {
        return JSON.parse(cleaned.substring(start, i + 1));
      } catch {
        /* shrink and retry */
      }
    }
  }
  return null;
}

/**
 * Converts numbers or strings like "1.2B", "45%", "3,400" into a number (0 when unparsable).
 */
function coerceToNumber(value: any): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return 0;
  const raw = value.trim().toLowerCase();
  if (!raw) return 0;
  const unit = raw.match(/^(-?[\d,.]+)\s*([kmbt%])?$/i);
  if (unit) {
    const n = parseFloat(unit[1].replace(/,/g, ""));
    if (!Number.isFinite(n)) return 0;
    const multiplier: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9, t: 1e12 };
    return n * (multiplier[unit[2] ?? ""] ?? 1);
  }
  const parsed = parseFloat(raw.replace(/[^\d.-]/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

let compactFormatter: Intl.NumberFormat | null = null;

/**
 * Formats numbers compactly (1.2K, 3.4B) so values never overflow narrow charts.
 */
function formatCompact(value: number): string {
  try {
    compactFormatter ??= new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
    return compactFormatter.format(value);
  } catch {
    return String(Math.round(value * 10) / 10);
  }
}

/**
 * Picks the first array found under the given keys (or the value itself when it is one).
 */
function pickArray(parsed: any, keys: string[]): any[] {
  if (Array.isArray(parsed)) return parsed;
  for (const key of keys) if (Array.isArray(parsed?.[key])) return parsed[key];
  return [];
}

/**
 * Reads a component's JSON payload from its `data` attribute or text content.
 */
function payloadOf(el: HTMLElement & { data?: string }): any {
  return safeParseJSON((el.data || el.textContent || "").trim());
}

const PALETTE = ["#818cf8", "#22d3ee", "#a78bfa", "#f472b6", "#fbbf24", "#34d399", "#60a5fa", "#a3e635", "#fb7185", "#c084fc"];

/* ─── Shared styles ────────────────────────────────────────────────────── */

const base = css`
  :host {
    display: block;
    box-sizing: border-box;
    color: var(--a2-text-main, #e2e8f0);
    font-family: inherit;
    -webkit-font-smoothing: antialiased;
  }
  *, *::before, *::after { box-sizing: border-box; }
  .surface {
    background: var(--a2-card-bg, rgba(255, 255, 255, 0.035));
    border: 1px solid var(--a2-card-border, rgba(255, 255, 255, 0.08));
    border-radius: var(--a2-radius-lg, 20px);
    box-shadow: var(--a2-card-shadow, none);
  }
  .muted { color: var(--a2-text-muted, #94a3b8); }
  .empty { padding: 14px 16px; font-size: 13px; color: var(--a2-text-muted, #94a3b8); }
  .scroll-x {
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
    overscroll-behavior-x: contain;
    scrollbar-width: thin;
    scrollbar-color: var(--a2-track, rgba(255, 255, 255, 0.15)) transparent;
  }
  .scroll-x::-webkit-scrollbar { height: 6px; }
  .scroll-x::-webkit-scrollbar-thumb { background: var(--a2-track, rgba(255, 255, 255, 0.15)); border-radius: 999px; }
`;

/**
 * Base element: re-renders when the light-DOM payload changes (streaming tokens).
 */
class A2uiBase extends LitElement {
  private observer?: MutationObserver;

  connectedCallback() {
    super.connectedCallback();
    this.observer = new MutationObserver(() => this.requestUpdate());
    this.observer.observe(this, { childList: true, characterData: true, subtree: true });
  }

  disconnectedCallback() {
    this.observer?.disconnect();
    super.disconnectedCallback();
  }
}

/* ─── Status (agent reasoning log) ─────────────────────────────────────── */

class A2uiStatus extends A2uiBase {
  static properties = { text: { type: String }, open: { state: true } };
  static styles = [
    base,
    css`
      :host { margin: 0 0 14px; }
      .box { overflow: hidden; border-radius: var(--a2-radius-md, 14px); }
      button.head {
        all: unset;
        box-sizing: border-box;
        width: 100%;
        min-height: 42px;
        padding: 9px 14px;
        display: flex;
        align-items: center;
        gap: 10px;
        cursor: pointer;
        -webkit-user-select: none;
        user-select: none;
      }
      button.head:focus-visible { outline: 2px solid var(--a2-primary, #a5b4fc); outline-offset: -2px; border-radius: var(--a2-radius-md, 14px); }
      .spark {
        flex: none; width: 8px; height: 8px; border-radius: 50%;
        background: var(--a2-primary, #a5b4fc);
        box-shadow: 0 0 0 4px rgba(165, 180, 252, 0.15);
      }
      .title { flex: none; font-size: 12.5px; font-weight: 650; color: var(--a2-text-title, #f8fafc); }
      .count { flex: none; font-size: 12px; color: var(--a2-text-muted, #94a3b8); }
      .preview { flex: 1; min-width: 0; font-size: 12.5px; color: var(--a2-text-muted, #94a3b8); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .chev { flex: none; width: 16px; height: 16px; color: var(--a2-text-muted, #94a3b8); transition: transform 0.25s ease; }
      .open .chev { transform: rotate(180deg); }
      ol { list-style: none; margin: 0; padding: 0 14px 12px 32px; display: none; }
      .open ol { display: block; }
      li { position: relative; padding: 4px 0; font-size: 13px; color: var(--a2-text-main, #e2e8f0); line-height: 1.5; }
      li::before {
        content: ""; position: absolute; left: -17px; top: 11px; width: 6px; height: 6px; border-radius: 50%;
        background: var(--a2-card-border, rgba(255, 255, 255, 0.2)); border: 1px solid var(--a2-primary, #a5b4fc);
      }
      @media (max-width: 480px) { .preview { display: none; } }
    `,
  ];
  declare text: string;
  declare open: boolean;

  constructor() {
    super();
    this.open = false;
  }

  render() {
    const raw = (this.text || this.textContent || "").replace(/\\n/g, "\n");
    const steps = raw.split(/\r?\n+/).map((s) => s.trim()).filter(Boolean);
    if (!steps.length) return nothing;
    return html`
      <div class="surface box ${this.open ? "open" : ""}">
        <button class="head" aria-expanded=${this.open} @click=${() => (this.open = !this.open)}>
          <span class="spark"></span>
          <span class="title">Reasoning</span>
          <span class="count">· ${steps.length} ${steps.length === 1 ? "step" : "steps"}</span>
          <span class="preview">${steps[steps.length - 1]}</span>
          <svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>
        </button>
        <ol>${steps.map((s) => html`<li>${s}</li>`)}</ol>
      </div>
    `;
  }
}

/* ─── Section eyebrow ──────────────────────────────────────────────────── */

class A2uiSection extends A2uiBase {
  static styles = [
    base,
    css`
      :host { margin: 6px 0 12px; }
      .row { display: flex; align-items: center; gap: 10px; }
      .bar { width: 18px; height: 3px; border-radius: 2px; background: linear-gradient(90deg, var(--a2-accent, #6366f1), var(--a2-secondary, #a855f7)); }
      .label { font-size: 12px; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase; color: var(--a2-text-muted, #94a3b8); }
    `,
  ];
  render() {
    return html`<div class="row"><span class="bar"></span><span class="label"><slot></slot></span></div>`;
  }
}

/* ─── Result (main prose answer) ───────────────────────────────────────── */

class A2uiResult extends A2uiBase {
  static styles = [
    base,
    css`
      :host { margin: 0 0 16px; }
      .card { position: relative; overflow: hidden; padding: 18px 20px; }
      .card::before {
        content: ""; position: absolute; top: 0; left: 0; right: 0; height: 2px;
        background: linear-gradient(90deg, var(--a2-accent, #6366f1), var(--a2-secondary, #a855f7), var(--a2-tertiary, #ec4899));
        opacity: 0.85;
      }
      .content { font-size: 15.5px; line-height: 1.75; color: var(--a2-text-main, #e2e8f0); white-space: pre-wrap; overflow-wrap: anywhere; }
      @media (max-width: 640px) { .card { padding: 14px 16px; } .content { font-size: 15px; } }
    `,
  ];
  render() {
    return html`<div class="surface card"><div class="content"><slot></slot></div></div>`;
  }
}

/* ─── Table ────────────────────────────────────────────────────────────── */

class A2uiTable extends A2uiBase {
  static properties = { data: { type: String } };
  static styles = [
    base,
    css`
      :host { margin: 0 0 16px; }
      .wrap { overflow: hidden; }
      table { width: 100%; min-width: max-content; border-collapse: collapse; font-size: 14px; }
      th {
        position: sticky; top: 0;
        background: var(--a2-surface-strong, rgba(255, 255, 255, 0.05));
        color: var(--a2-text-title, #f8fafc);
        font-size: 12px; font-weight: 650; letter-spacing: 0.04em; text-transform: uppercase;
        text-align: left; padding: 12px 16px; white-space: nowrap;
        border-bottom: 1px solid var(--a2-card-border, rgba(255, 255, 255, 0.08));
      }
      td { padding: 11px 16px; color: var(--a2-text-main, #e2e8f0); border-bottom: 1px solid var(--a2-hairline, rgba(255, 255, 255, 0.05)); vertical-align: top; }
      td.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
      tr:last-child td { border-bottom: 0; }
      tbody tr:nth-child(even) td { background: var(--a2-zebra, rgba(255, 255, 255, 0.015)); }
      @media (hover: hover) { tbody tr:hover td { background: var(--a2-hover, rgba(129, 140, 248, 0.07)); } }
      @media (max-width: 640px) { table { font-size: 13px; } th, td { padding: 10px 12px; } }
    `,
  ];
  declare data: string | undefined;

  /**
   * Accepts {columns, rows} or an array of objects (keys become columns).
   */
  private toTable(parsed: any): { columns: string[]; rows: any[][] } | null {
    if (Array.isArray(parsed?.columns) && Array.isArray(parsed?.rows)) return { columns: parsed.columns, rows: parsed.rows };
    const list = pickArray(parsed, ["items", "data", "rows"]);
    if (!list.length || typeof list[0] !== "object") return null;
    const columns = Object.keys(list[0]);
    return { columns, rows: list.map((item: any) => columns.map((k) => item?.[k])) };
  }

  render() {
    const table = this.toTable(payloadOf(this));
    if (!table) return html`<div class="surface empty"><slot></slot></div>`;
    const isNum = (v: any) => typeof v === "number" || (typeof v === "string" && /^[-+]?[\d,.]+\s*[%kmbt]?$/i.test(v.trim()));
    return html`
      <div class="surface wrap">
        <div class="scroll-x">
          <table>
            <thead><tr>${table.columns.map((c) => html`<th>${String(c)}</th>`)}</tr></thead>
            <tbody>
              ${table.rows.map(
                (row) => html`<tr>${(Array.isArray(row) ? row : []).map((cell) => html`<td class=${isNum(cell) ? "num" : ""}>${cell == null ? "" : String(cell)}</td>`)}</tr>`,
              )}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }
}

/* ─── Tabs ─────────────────────────────────────────────────────────────── */

class A2uiTabs extends A2uiBase {
  static properties = { data: { type: String }, active: { state: true } };
  static styles = [
    base,
    css`
      :host { margin: 0 0 16px; }
      .bar { display: flex; gap: 4px; padding: 4px; margin-bottom: 10px; border-radius: var(--a2-radius-md, 14px); }
      .tab {
        all: unset; box-sizing: border-box; flex: 1 0 auto; min-height: 38px; padding: 8px 14px;
        border-radius: calc(var(--a2-radius-md, 14px) - 4px); text-align: center; cursor: pointer;
        font-size: 13px; font-weight: 600; color: var(--a2-text-muted, #94a3b8); white-space: nowrap;
        transition: background 0.2s ease, color 0.2s ease;
      }
      .tab:focus-visible { outline: 2px solid var(--a2-primary, #a5b4fc); outline-offset: -2px; }
      .tab.active { background: rgba(129, 140, 248, 0.16); color: var(--a2-text-title, #f8fafc); box-shadow: inset 0 0 0 1px rgba(129, 140, 248, 0.3); }
      @media (hover: hover) { .tab:not(.active):hover { color: var(--a2-text-title, #f8fafc); background: var(--a2-hover, rgba(255, 255, 255, 0.04)); } }
      .panel { padding: 16px 18px; font-size: 14.5px; line-height: 1.7; white-space: pre-wrap; overflow-wrap: anywhere; }
    `,
  ];
  declare data: string | undefined;
  declare active: number;

  constructor() {
    super();
    this.active = 0;
  }

  /**
   * Accepts {tabItems:[{title, content}]} or [{tabA: "...", tabB: "..."}].
   */
  private items(): { title: string; content: string }[] {
    const parsed = payloadOf(this);
    if (Array.isArray(parsed?.tabItems)) {
      return parsed.tabItems.map((it: any) => ({ title: String(it?.title || "Tab"), content: String(it?.content || it?.child || "") }));
    }
    if (Array.isArray(parsed) && parsed[0] && typeof parsed[0] === "object") {
      return Object.keys(parsed[0]).map((k) => ({ title: k, content: String(parsed[0][k]) }));
    }
    return [];
  }

  render() {
    const items = this.items();
    if (!items.length) return html`<div class="surface panel"><slot></slot></div>`;
    const idx = Math.max(0, Math.min(items.length - 1, this.active));
    return html`
      <div class="surface bar scroll-x" role="tablist">
        ${items.map(
          (it, i) => html`<button class="tab ${i === idx ? "active" : ""}" role="tab" aria-selected=${i === idx} @click=${() => (this.active = i)}>${it.title}</button>`,
        )}
      </div>
      <div class="surface panel" role="tabpanel">${items[idx].content}</div>
    `;
  }
}

/* ─── Code ─────────────────────────────────────────────────────────────── */

class A2uiCode extends A2uiBase {
  static properties = { language: { type: String }, copied: { state: true } };
  static styles = [
    base,
    css`
      :host { margin: 0 0 16px; }
      /* Code stays dark in both themes, so its colors are fixed rather than themed. */
      .wrap { overflow: hidden; background: #0b0b14; border-color: rgba(255, 255, 255, 0.08); }
      .head {
        display: flex; align-items: center; justify-content: space-between; gap: 10px;
        padding: 8px 10px 8px 16px; border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        background: rgba(255, 255, 255, 0.03);
      }
      .lang { font-family: var(--a2-font-mono, ui-monospace, monospace); font-size: 12px; color: #a5b4fc; text-transform: lowercase; }
      button.copy {
        all: unset; box-sizing: border-box; cursor: pointer; display: inline-flex; align-items: center; gap: 6px;
        height: 30px; padding: 0 10px; border-radius: 8px; font-size: 12px; font-weight: 600; color: #94a3b8;
      }
      button.copy:focus-visible { outline: 2px solid var(--a2-primary, #a5b4fc); }
      @media (hover: hover) { button.copy:hover { background: rgba(255, 255, 255, 0.07); color: #f8fafc; } }
      pre {
        margin: 0; padding: 16px 18px; overflow: auto; max-height: 520px;
        font-family: var(--a2-font-mono, ui-monospace, monospace); font-size: 13.5px; line-height: 1.65;
        color: #e2e8f0; tab-size: 2; -webkit-overflow-scrolling: touch;
      }
      @media (max-width: 640px) { pre { font-size: 12.5px; padding: 14px; } }
    `,
  ];
  declare language: string | undefined;
  declare copied: boolean;

  /**
   * Copies the code to the clipboard (falls back to a hidden textarea on older Safari).
   */
  private async copy(code: string) {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = code;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    this.copied = true;
    setTimeout(() => (this.copied = false), 1600);
  }

  render() {
    const code = (this.textContent || "").replace(/\u200b/g, "").replace(/^\n+|\s+$/g, "");
    return html`
      <div class="surface wrap">
        <div class="head">
          <span class="lang">${this.language || "code"}</span>
          <button class="copy" @click=${() => this.copy(code)} aria-label="Copy code">${this.copied ? "Copied ✓" : "Copy"}</button>
        </div>
        <pre><code>${code}</code></pre>
      </div>
    `;
  }
}

/* ─── List ─────────────────────────────────────────────────────────────── */

class A2uiList extends A2uiBase {
  static properties = { items: { type: Array }, data: { type: String } };
  static styles = [
    base,
    css`
      :host { margin: 0 0 16px; }
      ul { list-style: none; margin: 0; padding: 6px; display: flex; flex-direction: column; gap: 2px; }
      li { display: flex; align-items: flex-start; gap: 12px; padding: 10px 12px; border-radius: 12px; font-size: 14.5px; line-height: 1.6; }
      li + li { border-top: 1px solid var(--a2-hairline, rgba(255, 255, 255, 0.04)); }
      .dot { flex: none; width: 7px; height: 7px; margin-top: 9px; border-radius: 50%; background: linear-gradient(135deg, var(--a2-primary, #a5b4fc), var(--a2-secondary, #a855f7)); }
    `,
  ];
  declare items: any[] | undefined;
  declare data: string | undefined;
  render() {
    const items = Array.isArray(this.items) ? this.items : pickArray(payloadOf(this), ["items"]);
    if (!items.length) return html`<ul class="surface"><slot></slot></ul>`;
    return html`<ul class="surface">${items.map((it) => html`<li><span class="dot"></span><span>${typeof it === "object" ? JSON.stringify(it) : String(it)}</span></li>`)}</ul>`;
  }
}

/* ─── Image ────────────────────────────────────────────────────────────── */

class A2uiImage extends A2uiBase {
  static properties = { state: { state: true } };
  static styles = [
    base,
    css`
      :host { margin: 0 0 16px; }
      figure { position: relative; margin: 0; overflow: hidden; min-height: 120px; background: var(--a2-zebra, rgba(255, 255, 255, 0.03)); }
      figure.hero { aspect-ratio: 16 / 9; }
      figure.content { max-height: 440px; }
      figure.thumbnail { max-width: 320px; max-height: 220px; }
      figure.icon { max-width: 96px; min-height: 64px; }
      img { display: block; width: 100%; height: 100%; max-height: inherit; opacity: 0; transition: opacity 0.35s ease; }
      img.loaded { opacity: 1; }
      img.cover { object-fit: cover; }
      img.contain { object-fit: contain; }
      img.fill { object-fit: fill; }
      .skeleton {
        position: absolute; inset: 0;
        background: linear-gradient(90deg, var(--a2-zebra, rgba(255, 255, 255, 0.03)) 0%, var(--a2-track, rgba(255, 255, 255, 0.08)) 50%, var(--a2-zebra, rgba(255, 255, 255, 0.03)) 100%);
        background-size: 200% 100%; animation: sk 1.4s linear infinite;
      }
      .error { position: absolute; inset: 0; display: grid; place-items: center; padding: 16px; font-size: 13px; color: var(--a2-text-muted, #94a3b8); text-align: center; }
      @keyframes sk { from { background-position: 200% 0; } to { background-position: -200% 0; } }
    `,
  ];
  declare state: "loading" | "loaded" | "error";
  private lastUrl = "";

  constructor() {
    super();
    this.state = "loading";
  }

  protected willUpdate(changed: PropertyValues) {
    super.willUpdate(changed);
    const url = this.imageUrl();
    if (url !== this.lastUrl) {
      this.lastUrl = url;
      this.state = "loading";
    }
  }

  /**
   * Image URL from {component:{Image:{url:{literalString}}}} or a plain {url}.
   */
  private imageUrl(): string {
    const parsed = safeParseJSON((this.textContent || "").trim());
    const image = parsed?.component?.Image || parsed?.Image || parsed;
    return String(image?.url?.literalString || image?.url || "");
  }

  render() {
    const parsed = safeParseJSON((this.textContent || "").trim());
    const image = parsed?.component?.Image || parsed?.Image || parsed || {};
    const url = this.imageUrl();
    const fit = ["cover", "contain", "fill"].includes(image.fit) ? image.fit : "cover";
    const hint = ["hero", "content", "thumbnail", "icon"].includes(image.usageHint) ? image.usageHint : "content";
    if (!url) return html`<figure class="surface ${hint}"><div class="error">No image URL provided</div></figure>`;
    return html`
      <figure class="surface ${hint}">
        ${this.state === "loading" ? html`<div class="skeleton"></div>` : nothing}
        ${this.state === "error"
          ? html`<div class="error">This image could not be loaded</div>`
          : html`<img
              src=${url}
              alt=${image.alt || "Image"}
              class="${fit} ${this.state === "loaded" ? "loaded" : ""}"
              loading="lazy"
              decoding="async"
              referrerpolicy="no-referrer"
              @load=${() => (this.state = "loaded")}
              @error=${() => (this.state = "error")}
            />`}
      </figure>
    `;
  }
}

/* ─── Video ────────────────────────────────────────────────────────────── */

class A2uiVideo extends A2uiBase {
  static properties = { data: { type: String } };
  static styles = [
    base,
    css`
      :host { margin: 0 0 16px; }
      .frame { position: relative; overflow: hidden; aspect-ratio: 16 / 9; background: #000; }
      iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; }
    `,
  ];
  declare data: string | undefined;
  render() {
    const parsed = payloadOf(this);
    const url = String(parsed?.component?.Video?.url?.literalString || parsed?.url || "");
    if (!url) return html`<div class="surface empty">No video URL provided</div>`;
    return html`
      <div class="surface frame">
        <iframe
          src=${url}
          title="Embedded video"
          loading="lazy"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          allowfullscreen
        ></iframe>
      </div>
    `;
  }
}

/* ─── Chart ────────────────────────────────────────────────────────────── */

interface ChartPoint {
  label: string;
  value: number;
}

class A2uiChart extends A2uiBase {
  static properties = { data: { type: String } };
  static styles = [
    base,
    css`
      :host { margin: 0 0 16px; }
      .card { padding: 18px 18px 14px; }
      .head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 12px; margin-bottom: 16px; }
      .title { font-size: 15px; font-weight: 650; color: var(--a2-text-title, #f8fafc); letter-spacing: -0.01em; }
      .subtitle { font-size: 12px; color: var(--a2-text-muted, #94a3b8); }

      /* Bar */
      .bars { display: grid; grid-template-columns: repeat(var(--count), minmax(44px, 1fr)); gap: 10px; align-items: end; height: 220px; min-width: calc(var(--count) * 54px); }
      .col { height: 100%; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; gap: 6px; min-width: 0; }
      .bar {
        width: 100%; max-width: 56px; min-height: 3px; border-radius: 8px 8px 4px 4px;
        background: linear-gradient(180deg, var(--c, #818cf8), color-mix(in srgb, var(--c, #818cf8) 55%, transparent));
        transition: filter 0.2s ease;
      }
      @media (hover: hover) { .col:hover .bar { filter: brightness(1.2); } }
      .val { font-size: 11px; font-weight: 650; color: var(--a2-text-title, #f8fafc); font-variant-numeric: tabular-nums; }
      .xl { display: grid; grid-template-columns: repeat(var(--count), minmax(44px, 1fr)); gap: 10px; margin-top: 8px; min-width: calc(var(--count) * 54px); }
      .xl span { font-size: 11px; color: var(--a2-text-muted, #94a3b8); text-align: center; line-height: 1.3; overflow-wrap: anywhere; }

      /* Line / area */
      .plot { position: relative; height: 220px; }
      .plot svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
      .grid line { stroke: rgba(148, 163, 184, 0.14); stroke-width: 1; stroke-dasharray: 3 4; vector-effect: non-scaling-stroke; }
      .line { fill: none; stroke: url(#a2-line); stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; vector-effect: non-scaling-stroke; }
      .area { fill: url(#a2-area); }
      .pt {
        position: absolute; width: 9px; height: 9px; margin: -4.5px 0 0 -4.5px; border-radius: 50%;
        background: #22d3ee; box-shadow: 0 0 0 2px var(--a2-gap, #0b0b14), 0 0 10px rgba(34, 211, 238, 0.6);
      }
      .lx { display: flex; justify-content: space-between; gap: 6px; margin-top: 10px; }
      .lx span { flex: 1; font-size: 11px; color: var(--a2-text-muted, #94a3b8); text-align: center; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .lx span:first-child { text-align: left; }
      .lx span:last-child { text-align: right; }

      /* Pie / donut */
      .pie { display: flex; flex-wrap: wrap; align-items: center; gap: 20px 28px; }
      .pie svg { flex: none; width: 190px; height: 190px; }
      .slice { transition: opacity 0.2s ease; }
      @media (hover: hover) { .pie svg:hover .slice { opacity: 0.55; } .pie svg .slice:hover { opacity: 1; } }
      .center { fill: var(--a2-text-title, #f8fafc); font-size: 24px; font-weight: 700; text-anchor: middle; dominant-baseline: central; }
      .center-sub { fill: var(--a2-text-muted, #94a3b8); font-size: 10px; font-weight: 600; letter-spacing: 0.12em; text-anchor: middle; dominant-baseline: central; }
      .legend { flex: 1; min-width: 180px; display: flex; flex-direction: column; gap: 4px; }
      .li { display: flex; align-items: center; gap: 10px; padding: 6px 8px; border-radius: 8px; font-size: 13px; }
      .sw { flex: none; width: 10px; height: 10px; border-radius: 3px; }
      .ll { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--a2-text-main, #e2e8f0); }
      .lv { flex: none; color: var(--a2-text-muted, #94a3b8); font-variant-numeric: tabular-nums; }

      @media (max-width: 640px) {
        .card { padding: 14px 12px 12px; }
        .bars, .plot { height: 180px; }
        .pie { justify-content: center; }
        .pie svg { width: 170px; height: 170px; }
      }
    `,
  ];
  declare data: string | undefined;

  private renderBar(points: ChartPoint[], max: number) {
    const count = `--count:${points.length}`;
    return html`
      <div class="scroll-x">
        <div class="bars" style=${count}>
          ${points.map(
            (p, i) => html`<div class="col" title="${p.label}: ${p.value}">
              <span class="val">${formatCompact(p.value)}</span>
              <div class="bar" style="height:${Math.max(1.5, (Math.max(p.value, 0) / max) * 100)}%;--c:${PALETTE[i % PALETTE.length]}"></div>
            </div>`,
          )}
        </div>
        <div class="xl" style=${count}>${points.map((p) => html`<span>${p.label}</span>`)}</div>
      </div>
    `;
  }

  /**
   * Line/area chart. The SVG stretches (preserveAspectRatio=none) with non-scaling strokes;
   * points are HTML dots placed in % so they stay round at any width.
   */
  private renderLine(points: ChartPoint[], max: number, min: number, area: boolean) {
    const span = max - min || 1;
    const xy = points.map((p, i) => ({
      x: points.length > 1 ? (i / (points.length - 1)) * 100 : 50,
      y: 6 + (1 - (p.value - min) / span) * 88,
      p,
    }));
    const line = xy.map((d) => `${d.x},${d.y}`).join(" ");
    const areaPath = `M ${xy[0].x},100 L ${xy.map((d) => `${d.x},${d.y}`).join(" L ")} L ${xy[xy.length - 1].x},100 Z`;
    const labelStep = Math.max(1, Math.ceil(points.length / 6));
    return html`
      <div class="plot">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id="a2-line" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stop-color="#818cf8" />
              <stop offset="55%" stop-color="#22d3ee" />
              <stop offset="100%" stop-color="#c084fc" />
            </linearGradient>
            <linearGradient id="a2-area" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#22d3ee" stop-opacity="0.35" />
              <stop offset="100%" stop-color="#6366f1" stop-opacity="0" />
            </linearGradient>
          </defs>
          <g class="grid"><line x1="0" y1="6" x2="100" y2="6"></line><line x1="0" y1="50" x2="100" y2="50"></line><line x1="0" y1="94" x2="100" y2="94"></line></g>
          ${area ? svg`<path class="area" d=${areaPath}></path>` : nothing}
          <polyline class="line" points=${line}></polyline>
        </svg>
        ${xy.map((d) => html`<span class="pt" style="left:${d.x}%;top:${d.y}%" title="${d.p.label}: ${d.p.value}"></span>`)}
      </div>
      <div class="lx">${points.map((p, i) => (i % labelStep === 0 || i === points.length - 1 ? html`<span>${p.label}</span>` : nothing))}</div>
    `;
  }

  private renderPie(points: ChartPoint[], donut: boolean) {
    const total = points.reduce((sum, p) => sum + Math.max(p.value, 0), 0) || 1;
    const cx = 100, cy = 100, r = 92, ir = 58;
    let angle = -Math.PI / 2;
    const slices = points.map((p, i) => {
      const fraction = Math.max(p.value, 0) / total;
      const sweep = Math.min(fraction * Math.PI * 2, Math.PI * 2 - 1e-4);
      const a0 = angle;
      const a1 = angle + sweep;
      angle = a1;
      const large = sweep > Math.PI ? 1 : 0;
      const [x0, y0, x1, y1] = [cx + Math.cos(a0) * r, cy + Math.sin(a0) * r, cx + Math.cos(a1) * r, cy + Math.sin(a1) * r];
      const d = donut
        ? `M ${x0} ${y0} A ${r} ${r} 0 ${large} 1 ${x1} ${y1} L ${cx + Math.cos(a1) * ir} ${cy + Math.sin(a1) * ir} A ${ir} ${ir} 0 ${large} 0 ${cx + Math.cos(a0) * ir} ${cy + Math.sin(a0) * ir} Z`
        : `M ${cx} ${cy} L ${x0} ${y0} A ${r} ${r} 0 ${large} 1 ${x1} ${y1} Z`;
      return { d, color: PALETTE[i % PALETTE.length], p, pct: Math.round(fraction * 100) };
    });
    return html`
      <div class="pie">
        <svg viewBox="0 0 200 200" role="img" aria-label="Pie chart">
          ${slices.map((s) => svg`<path class="slice" d=${s.d} fill=${s.color} stroke="var(--a2-gap, #0d0d17)" stroke-width="2"><title>${s.p.label}: ${s.p.value} (${s.pct}%)</title></path>`)}
          ${donut ? svg`<text class="center" x="100" y="94">${formatCompact(total)}</text><text class="center-sub" x="100" y="118">TOTAL</text>` : nothing}
        </svg>
        <div class="legend">
          ${slices.map(
            (s) => html`<div class="li"><span class="sw" style="background:${s.color}"></span><span class="ll">${s.p.label}</span><span class="lv">${formatCompact(s.p.value)} · ${s.pct}%</span></div>`,
          )}
        </div>
      </div>
    `;
  }

  render() {
    const parsed = payloadOf(this);
    const chart = parsed?.component?.Chart || parsed?.Chart || parsed || {};
    const type = String(chart.type || "bar").toLowerCase();
    const title = chart.title || "Chart";
    const points: ChartPoint[] = (Array.isArray(chart.data) ? chart.data : []).map((p: any) => ({
      label: String(p?.label ?? ""),
      value: coerceToNumber(p?.value),
    }));
    const head = html`<div class="head"><span class="title">${title}</span>${chart.subtitle ? html`<span class="subtitle">${chart.subtitle}</span>` : nothing}</div>`;
    if (!points.length) return html`<div class="surface card">${head}<div class="muted">No chart data available</div></div>`;

    const values = points.map((p) => p.value);
    const max = Math.max(...values, 0) || 1;
    const min = Math.min(...values, 0);
    let body;
    if (type === "pie" || type === "donut") body = this.renderPie(points, type === "donut");
    else if (type === "line" || type === "area" || type === "worm") body = this.renderLine(points, max, min, type !== "line");
    else body = this.renderBar(points, max);
    return html`<div class="surface card">${head}${body}</div>`;
  }
}

/* ─── Progress ─────────────────────────────────────────────────────────── */

class A2uiProgress extends A2uiBase {
  static properties = { value: { type: String }, data: { type: String } };
  static styles = [
    base,
    css`
      :host { margin: 0 0 16px; }
      .card { padding: 14px 16px; }
      .head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 10px; }
      .label { font-size: 14px; font-weight: 600; color: var(--a2-text-title, #f8fafc); }
      .pct { font-size: 12px; font-weight: 700; color: var(--a2-primary, #a5b4fc); font-variant-numeric: tabular-nums; }
      .track { height: 8px; border-radius: 999px; background: var(--a2-track, rgba(255, 255, 255, 0.07)); overflow: hidden; }
      .fill { height: 100%; border-radius: inherit; background: linear-gradient(90deg, var(--a2-accent, #6366f1), var(--a2-secondary, #a855f7), var(--a2-tertiary, #ec4899)); transition: width 0.8s ease; }
    `,
  ];
  declare value: string | undefined;
  declare data: string | undefined;

  /**
   * Normalizes the value to 0..1 (accepts 0–1 fractions, 0–100 percents or "45%").
   */
  private fraction(): number {
    const raw = this.value ?? this.data ?? "";
    const n = parseFloat(String(raw));
    if (!Number.isFinite(n)) return 0;
    const f = n > 1 || String(raw).includes("%") ? n / 100 : n;
    return Math.max(0, Math.min(1, f));
  }

  render() {
    const pct = `${Math.round(this.fraction() * 100)}%`;
    return html`
      <div class="surface card" role="progressbar" aria-valuenow=${parseInt(pct)} aria-valuemin="0" aria-valuemax="100">
        <div class="head"><span class="label"><slot></slot></span><span class="pct">${pct}</span></div>
        <div class="track"><div class="fill" style="width:${pct}"></div></div>
      </div>
    `;
  }
}

/* ─── Stat cards ───────────────────────────────────────────────────────── */

class A2uiStat extends A2uiBase {
  static properties = { data: { type: String } };
  static styles = [
    base,
    css`
      :host { margin: 0 0 16px; }
      .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; }
      .card { position: relative; overflow: hidden; padding: 16px 18px; }
      .card::before { content: ""; position: absolute; inset: 0 0 auto 0; height: 2px; background: linear-gradient(90deg, var(--c1), var(--c2)); }
      .label { display: flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; color: var(--a2-text-muted, #94a3b8); }
      .value { margin-top: 8px; font-size: 28px; font-weight: 700; line-height: 1.1; letter-spacing: -0.02em; color: var(--a2-text-title, #f8fafc); font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
      .row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 8px; }
      .delta { display: inline-flex; align-items: center; gap: 3px; padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 650; }
      .up { --tone: 52, 211, 153; }
      .down { --tone: 251, 113, 133; }
      .flat { --tone: 148, 163, 184; }
      .delta { background: rgba(var(--tone), 0.14); color: color-mix(in srgb, rgb(var(--tone)), #000 var(--a2-tone-shade, 0%)); }
      .sub { font-size: 12px; color: var(--a2-text-muted, #94a3b8); }
      @media (max-width: 640px) { .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } .value { font-size: 22px; } .card { padding: 14px; } }
    `,
  ];
  declare data: string | undefined;
  render() {
    const parsed = payloadOf(this);
    const items = pickArray(parsed, ["items", "stats"]);
    const list = items.length ? items : parsed && typeof parsed === "object" ? [parsed] : [];
    if (!list.length) return html`<div class="surface empty">No data</div>`;
    return html`
      <div class="grid">
        ${list.map((it: any, i: number) => {
          const trend = String(it?.trend || "").toLowerCase();
          const cls = trend === "up" || trend === "positive" ? "up" : trend === "down" || trend === "negative" ? "down" : "flat";
          const arrow = cls === "up" ? "↑" : cls === "down" ? "↓" : "→";
          return html`
            <div class="surface card" style="--c1:${PALETTE[i % PALETTE.length]};--c2:${PALETTE[(i + 2) % PALETTE.length]}">
              <div class="label">${it?.icon ? html`<span>${it.icon}</span>` : nothing}${String(it?.label || "Stat")}</div>
              <div class="value">${String(it?.value ?? "—")}</div>
              ${it?.delta != null || it?.sub
                ? html`<div class="row">
                    ${it?.delta != null ? html`<span class="delta ${cls}">${arrow} ${String(it.delta)}</span>` : nothing}
                    ${it?.sub ? html`<span class="sub">${String(it.sub)}</span>` : nothing}
                  </div>`
                : nothing}
            </div>
          `;
        })}
      </div>
    `;
  }
}

/* ─── Timeline ─────────────────────────────────────────────────────────── */

class A2uiTimeline extends A2uiBase {
  static properties = { data: { type: String } };
  static styles = [
    base,
    css`
      :host { margin: 0 0 16px; }
      .wrap { padding: 18px 18px 6px; }
      .item { position: relative; padding: 0 0 18px 26px; }
      .item::before { content: ""; position: absolute; left: 5px; top: 16px; bottom: -2px; width: 2px; background: rgba(129, 140, 248, 0.2); }
      .item:last-child::before { display: none; }
      .dot { position: absolute; left: 0; top: 5px; width: 12px; height: 12px; border-radius: 50%; background: var(--a2-accent, #6366f1); box-shadow: 0 0 0 4px rgba(99, 102, 241, 0.16); }
      .done .dot { background: #34d399; box-shadow: 0 0 0 4px rgba(52, 211, 153, 0.16); }
      .warn .dot { background: #fbbf24; box-shadow: 0 0 0 4px rgba(251, 191, 36, 0.16); }
      .time { font-size: 11.5px; font-weight: 650; letter-spacing: 0.06em; text-transform: uppercase; color: var(--a2-primary, #a5b4fc); }
      .title { margin-top: 2px; font-size: 15px; font-weight: 600; color: var(--a2-text-title, #f8fafc); }
      .desc { margin-top: 3px; font-size: 13.5px; line-height: 1.6; color: var(--a2-text-muted, #94a3b8); }
    `,
  ];
  declare data: string | undefined;
  render() {
    const items = pickArray(payloadOf(this), ["events", "items"]);
    if (!items.length) return html`<div class="surface empty">No timeline data</div>`;
    return html`
      <div class="surface wrap">
        ${items.map((it: any) => {
          const s = String(it?.status || "").toLowerCase();
          const cls = ["done", "complete", "completed"].includes(s) ? "done" : ["warn", "warning", "error"].includes(s) ? "warn" : "";
          return html`
            <div class="item ${cls}">
              <span class="dot"></span>
              ${it?.time ? html`<div class="time">${String(it.time)}</div>` : nothing}
              <div class="title">${String(it?.title || "")}</div>
              ${it?.desc ? html`<div class="desc">${String(it.desc)}</div>` : nothing}
            </div>
          `;
        })}
      </div>
    `;
  }
}

/* ─── Callout ──────────────────────────────────────────────────────────── */

class A2uiCallout extends A2uiBase {
  static properties = { variant: { type: String, reflect: true }, heading: { type: String } };
  static styles = [
    base,
    css`
      :host { margin: 0 0 16px; --tone: 129, 140, 248; }
      :host([variant="info"]) { --tone: 96, 165, 250; }
      :host([variant="success"]) { --tone: 52, 211, 153; }
      :host([variant="warning"]) { --tone: 251, 191, 36; }
      :host([variant="error"]) { --tone: 251, 113, 133; }
      :host([variant="quote"]) { --tone: 192, 132, 252; }
      .box {
        display: flex; gap: 12px; padding: 14px 16px; border-radius: var(--a2-radius-md, 14px);
        background: rgba(var(--tone), 0.08); border: 1px solid rgba(var(--tone), 0.24);
        font-size: 14.5px; line-height: 1.65;
      }
      .icon {
        flex: none; width: 26px; height: 26px; border-radius: 8px; display: grid; place-items: center;
        font-size: 14px; font-weight: 800; background: rgba(var(--tone), 0.18); color: color-mix(in srgb, rgb(var(--tone)), #000 var(--a2-tone-shade, 0%));
      }
      .body { min-width: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
      .title { margin-bottom: 2px; font-weight: 650; color: var(--a2-text-title, #f8fafc); white-space: normal; }
      :host([variant="quote"]) .box { font-style: italic; border-left-width: 3px; }
      :host([variant="quote"]) .icon { display: none; }
    `,
  ];
  declare variant: string | undefined;
  declare heading: string | undefined;
  render() {
    const v = (this.variant || "info").toLowerCase();
    const icon = v === "success" ? "✓" : v === "warning" ? "!" : v === "error" ? "✕" : "i";
    return html`
      <div class="box" role="note">
        <span class="icon">${icon}</span>
        <div class="body">${this.heading ? html`<div class="title">${this.heading}</div>` : nothing}<slot></slot></div>
      </div>
    `;
  }
}

/* ─── Steps ────────────────────────────────────────────────────────────── */

class A2uiSteps extends A2uiBase {
  static properties = { data: { type: String }, current: { type: Number } };
  static styles = [
    base,
    css`
      :host { margin: 0 0 16px; }
      ol { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
      li { display: grid; grid-template-columns: 32px 1fr; gap: 12px; align-items: start; padding: 12px 14px; }
      .num {
        width: 32px; height: 32px; border-radius: 10px; display: grid; place-items: center; font-size: 13px; font-weight: 700;
        background: rgba(129, 140, 248, 0.12); color: var(--a2-primary, #a5b4fc); border: 1px solid rgba(129, 140, 248, 0.25);
      }
      .done .num { --tone: 52, 211, 153; background: rgba(var(--tone), 0.15); color: color-mix(in srgb, rgb(var(--tone)), #000 var(--a2-tone-shade, 0%)); border-color: rgba(var(--tone), 0.3); }
      .active { border-color: rgba(129, 140, 248, 0.45); box-shadow: 0 0 0 3px rgba(99, 102, 241, 0.1); }
      .active .num { background: linear-gradient(135deg, var(--a2-accent, #6366f1), var(--a2-secondary, #a855f7)); color: #fff; border-color: transparent; }
      .title { font-size: 15px; font-weight: 600; color: var(--a2-text-title, #f8fafc); line-height: 1.4; padding-top: 5px; }
      .desc { margin-top: 3px; font-size: 13.5px; line-height: 1.6; color: var(--a2-text-muted, #94a3b8); }
    `,
  ];
  declare data: string | undefined;
  declare current: number | undefined;
  render() {
    const parsed = payloadOf(this);
    const items = pickArray(parsed, ["steps", "items"]);
    const cur = typeof this.current === "number" ? this.current : Number(parsed?.current ?? -1);
    if (!items.length) return html`<div class="surface empty">No steps</div>`;
    return html`
      <ol>
        ${items.map((it: any, idx: number) => {
          const s = String(it?.status || "").toLowerCase();
          const done = ["done", "complete", "completed"].includes(s) || (cur > -1 && idx < cur);
          const active = s === "active" || s === "current" || idx === cur;
          return html`
            <li class="surface ${done ? "done" : active ? "active" : ""}">
              <span class="num">${done ? "✓" : idx + 1}</span>
              <div>
                <div class="title">${String(it?.title || `Step ${idx + 1}`)}</div>
                ${it?.desc ? html`<div class="desc">${String(it.desc)}</div>` : nothing}
              </div>
            </li>
          `;
        })}
      </ol>
    `;
  }
}

/* ─── Badges ───────────────────────────────────────────────────────────── */

class A2uiBadges extends A2uiBase {
  static properties = { data: { type: String } };
  static styles = [
    base,
    css`
      :host { margin: 0 0 16px; }
      .row { display: flex; flex-wrap: wrap; gap: 8px; }
      .chip {
        --tone: 129, 140, 248;
        display: inline-flex; align-items: center; gap: 6px; padding: 5px 12px; border-radius: 999px;
        font-size: 12.5px; font-weight: 600; background: rgba(var(--tone), 0.12); color: color-mix(in srgb, rgb(var(--tone)), #000 var(--a2-tone-shade, 0%)); border: 1px solid rgba(var(--tone), 0.26);
      }
      .chip.success { --tone: 52, 211, 153; }
      .chip.warning { --tone: 251, 191, 36; }
      .chip.error { --tone: 251, 113, 133; }
      .chip.info { --tone: 96, 165, 250; }
      .chip.muted { --tone: 148, 163, 184; }
      .dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
    `,
  ];
  declare data: string | undefined;
  render() {
    const items = pickArray(payloadOf(this), ["items", "badges"]);
    if (!items.length) return html`<div class="row"><slot></slot></div>`;
    return html`
      <div class="row">
        ${items.map((it: any) => {
          const obj = typeof it === "object" && it !== null;
          const label = obj ? String(it.label || it.text || "") : String(it);
          const variant = obj ? String(it.variant || it.color || "default").toLowerCase() : "default";
          return html`<span class="chip ${variant}"><span class="dot"></span>${label}</span>`;
        })}
      </div>
    `;
  }
}

/* ─── Registration ─────────────────────────────────────────────────────── */

// Each tag needs its own constructor, so legacy aliases get trivial subclasses.
const mapping: Record<string, CustomElementConstructor> = {
  "a2-status": A2uiStatus, "a2ui-status": class extends A2uiStatus {},
  "a2-section": A2uiSection, "a2ui-section": class extends A2uiSection {},
  "a2-result": A2uiResult, "a2ui-result": class extends A2uiResult {},
  "a2-table": A2uiTable, "a2ui-table": class extends A2uiTable {},
  "a2-tabs": A2uiTabs, "a2ui-tabs": class extends A2uiTabs {},
  "a2-code": A2uiCode, "a2ui-code": class extends A2uiCode {},
  "a2-list": A2uiList, "a2ui-list": class extends A2uiList {},
  "a2-progress": A2uiProgress, "a2ui-progress": class extends A2uiProgress {},
  "a2-chart": A2uiChart, "a2ui-chart": class extends A2uiChart {},
  "a2-image": A2uiImage,
  "a2-video": A2uiVideo,
  "a2-stat": A2uiStat,
  "a2-timeline": A2uiTimeline,
  "a2-callout": A2uiCallout,
  "a2-steps": A2uiSteps,
  "a2-badges": A2uiBadges,
};

if (typeof window !== "undefined") {
  for (const [tag, klass] of Object.entries(mapping)) {
    if (!customElements.get(tag)) {
      try {
        customElements.define(tag, klass);
      } catch (e) {
        console.warn(`Failed to register ${tag}:`, e);
      }
    }
  }
}
