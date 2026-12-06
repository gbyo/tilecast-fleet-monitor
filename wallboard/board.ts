/**
 * The Fleet Monitor wallboard.
 *
 * The headline says how many screens play, with the screens that need someone
 * below it. Beside it is the last 24 hours on one time axis: the number of
 * screens playing, then a lane for each screen, drawn while it played.
 *
 * Status is never color alone. Type, color and spacing come from widget-kit,
 * so the board follows the Tilecast display theme.
 */
import { css, html, nothing, svg, type TemplateResult } from "lit";
import { keyed } from "lit/directives/keyed.js";
import {
  ClockController,
  emptyState,
  formatTime,
  GeometryController,
  localDayKey,
  TilecastWidgetElement,
} from "@tilecast/widget-kit";
import {
  HOUR_MS,
  HOURS,
  STALE_AFTER_MS,
  headline,
  runs,
  hourStart,
  type BoardConfig,
  type BoardData,
  type BoardScreen,
} from "./model.ts";

/** How long one page of a large fleet stays up. */
const PAGE_MS = 12_000;

const MARKS = {
  offline: svg`<rect x="1" y="1" width="8" height="8" rx="1" fill="currentColor" />`,
  impaired: svg`<path d="M5 1 9.2 8.8H.8Z" fill="currentColor" />`,
} as const;

function mark(state: "offline" | "impaired"): TemplateResult {
  return html`<svg class="mark" data-state=${state} viewBox="0 0 10 10" aria-hidden="true">
    ${MARKS[state]}
  </svg>`;
}

type Needy = BoardScreen & { state: "offline" | "impaired" };

function needsSomeone(screen: BoardScreen): screen is Needy {
  return screen.state === "offline" || screen.state === "impaired";
}

/** A mark and its gap, in characters. */
const MARK_WIDTH = 3;

function label(screen: BoardScreen): string {
  return screen.state === "healthy" ? screen.playing || "Playing" : screen.status;
}

/** Where an instant falls on the time axis, in percent. */
function position(checkedAt: number, at: number): number {
  return ((at - hourStart(checkedAt, 0)) / (HOURS * HOUR_MS)) * 100;
}

export class FleetBoardElement extends TilecastWidgetElement<BoardConfig, BoardData> {
  private readonly clock = new ClockController(this, {
    granularity: () => (this.paged ? "second" : "minute"),
  });
  private readonly geometry = new GeometryController(this);

  static override styles = [
    ...(TilecastWidgetElement.styles as never[]),
    css`
      .board {
        position: absolute;
        inset: 0;
        display: grid;
        --column: 27cqw;
        grid-template-columns: var(--column) minmax(0, 1fr);
        column-gap: 3.4cqw;
        padding: var(--tc-gutter);
      }
      .lede {
        display: flex;
        flex-direction: column;
        min-height: 0;
        min-width: 0;
      }
      .lead {
        --fit: calc(var(--column) / (var(--characters) * 0.46));
        font-size: clamp(24px, min(8.6cqw, 17cqh, var(--fit)), 340px);
        font-weight: 600;
        line-height: 0.95;
        letter-spacing: -0.03em;
        margin-left: -0.05em;
        white-space: nowrap;
      }
      .rest {
        margin-top: 0.3em;
        font-size: clamp(14px, min(2.6cqw, 5cqh), 96px);
        font-weight: 500;
        line-height: 1.15;
        letter-spacing: -0.015em;
      }
      .attention {
        list-style: none;
        margin: 6cqh 0 0;
        padding: 0;
        min-height: 0;
        overflow: hidden;
      }
      .attention li {
        display: grid;
        grid-template-columns: 1.1em minmax(0, 1fr);
        column-gap: 0.5em;
        font-size: clamp(12px, min(1.75cqw, 3.3cqh), 64px);
        line-height: 1.3;
      }
      .attention li + li {
        margin-top: 2.6cqh;
      }
      .attention .name {
        font-weight: 600;
        overflow-wrap: anywhere;
      }
      .attention .why,
      .more {
        grid-column: 2;
        color: var(--tc-color-fg-muted);
        font-size: 0.86em;
      }
      .mark {
        width: 0.62em;
        height: 0.62em;
        margin-top: 0.36em;
        justify-self: center;
        flex: none;
      }
      .mark[data-state="offline"] {
        color: var(--tc-color-critical);
      }
      .mark[data-state="impaired"] {
        color: var(--tc-color-warning);
      }
      .updated {
        margin: auto 0 0;
        padding-top: 2cqh;
        font-size: clamp(11px, min(1.3cqw, 2.4cqh), 44px);
        color: var(--tc-color-fg-subtle);
      }
      .updated[data-stale] {
        color: var(--tc-color-warning);
        font-weight: 600;
      }

      .day {
        --name: clamp(7cqw, var(--names) * 0.56em, 17cqw);
        --now: clamp(7cqw, var(--labels) * 0.56em, 15cqw);
        --graph: 20cqh;
        position: relative;
        display: grid;
        grid-template-columns: var(--name) minmax(0, 1fr) var(--now);
        grid-template-rows: var(--graph) minmax(0, 1fr) auto;
        column-gap: 1.1cqw;
        min-width: 0;
        min-height: 0;
        font-size: clamp(10px, min(1.3cqw, 2.4cqh), 44px);
        line-height: 1.2;
      }
      .day > * {
        position: relative;
      }
      .ticks {
        position: absolute;
        grid-area: 1 / 2 / 3 / 3;
        inset: 0;
      }
      .ticks i {
        position: absolute;
        inset-block: 0;
        width: 0;
        border-left: max(1px, 0.06cqw) solid var(--tc-color-surface-raised);
      }
      .ticks i[data-now] {
        border-color: var(--tc-color-fg-subtle);
      }
      .graph-title {
        grid-area: 1 / 1;
        align-self: end;
        color: var(--tc-color-fg-muted);
      }
      .graph {
        grid-area: 1 / 2;
        width: 100%;
        height: 100%;
        overflow: visible;
      }
      .graph .area {
        fill: var(--tc-color-accent);
        opacity: 0.2;
      }
      .graph .line {
        fill: none;
        stroke: var(--tc-color-accent);
        stroke-width: max(2px, 0.18cqw);
        stroke-linejoin: round;
        vector-effect: non-scaling-stroke;
      }
      .graph .top {
        stroke: var(--tc-color-separator);
        stroke-width: max(1px, 0.06cqw);
        vector-effect: non-scaling-stroke;
      }
      .graph-scale {
        grid-area: 1 / 3;
        margin-top: -0.6em;
        color: var(--tc-color-fg-subtle);
      }
      .rows {
        grid-area: 2 / 1 / 3 / -1;
        display: grid;
        grid-auto-rows: minmax(0, var(--row));
        align-content: start;
        padding-top: 4cqh;
        min-height: 0;
      }
      .rows[data-paged] .row {
        animation: page 400ms ease-out;
      }
      @keyframes page {
        from {
          opacity: 0;
        }
      }
      .row {
        display: grid;
        grid-template-columns: var(--name) minmax(0, 1fr) var(--now);
        grid-template-rows: minmax(0, 1fr);
        column-gap: 1.1cqw;
        align-items: center;
        min-height: 0;
      }
      .row .name,
      .row .now {
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
        /* Not on the row: its columns share the graph's em. */
        font-size: min(1em, calc(var(--row) * 0.72));
      }
      .row .name {
        font-weight: 500;
      }
      .row .now {
        color: var(--tc-color-fg-muted);
      }
      .row .now .mark {
        margin: 0 0.5em 0 0;
      }
      .row[data-state="idle"] .name,
      .row[data-state="idle"] .now {
        color: var(--tc-color-fg-subtle);
      }
      .row[data-state="offline"] .now,
      .row[data-state="impaired"] .now {
        color: var(--tc-color-fg);
      }
      .lane {
        position: relative;
        height: 42%;
      }
      .lane i {
        position: absolute;
        inset-block: 0;
        border-radius: max(1px, 0.14cqw);
        background: var(--tc-color-accent);
      }
      .lane i[data-down] {
        background: var(--tc-color-critical);
      }
      .axis {
        grid-area: 3 / 2;
        margin-top: 1.4cqh;
        height: 1.2em;
        color: var(--tc-color-fg-subtle);
      }
      .axis span {
        position: absolute;
        white-space: nowrap;
        transform: translateX(-50%);
      }
      .axis span[data-now] {
        color: var(--tc-color-fg);
      }
      .range {
        grid-area: 3 / 1;
        margin-top: 1.4cqh;
        color: var(--tc-color-fg-subtle);
      }
      .board[data-solo] {
        --column: 85cqw;
        grid-template-columns: minmax(0, 1fr);
      }

      @container tc-widget (max-aspect-ratio: 1/1) {
        .board {
          --column: 85cqw;
          grid-template-columns: minmax(0, 1fr);
          grid-template-rows: auto minmax(0, 1fr);
          row-gap: 5cqh;
        }
        .lead {
          font-size: clamp(24px, min(17cqw, var(--fit)), 340px);
        }
        .rest {
          font-size: clamp(14px, 5.6cqw, 96px);
        }
        .attention {
          margin-top: 2.4cqh;
        }
        .attention li {
          font-size: clamp(12px, 3.3cqw, 64px);
        }
        .attention {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 1.6cqh 3cqw;
        }
        .attention li + li {
          margin-top: 0;
        }
        .updated {
          margin-top: 1.5cqh;
          font-size: clamp(11px, 2.4cqw, 44px);
        }
        .day {
          --name: clamp(12cqw, var(--names) * 0.56em, 30cqw);
          --now: clamp(12cqw, var(--labels) * 0.56em, 24cqw);
          --graph: 11cqh;
          font-size: clamp(10px, 2.3cqw, 44px);
        }
        .rows {
          padding-top: 2cqh;
        }
      }

      /* A Layout zone keeps the sentence and who needs help. */
      @container tc-widget (max-width: 900px) {
        .board {
          --column: 85cqw;
          grid-template-columns: minmax(0, 1fr);
        }
        .day {
          display: none;
        }
        .lead {
          font-size: clamp(24px, min(20cqw, 26cqh, var(--fit)), 160px);
        }
        .rest {
          font-size: clamp(13px, min(7cqw, 9cqh), 60px);
        }
        .attention {
          display: block;
        }
        .attention li {
          font-size: clamp(11px, min(5cqw, 6.5cqh), 40px);
        }
        .attention li + li {
          margin-top: 2cqh;
        }
      }
    `,
  ];

  protected override renderEmpty(): TemplateResult {
    return emptyState({ title: "Waiting for the first fleet update" });
  }

  private get portrait(): boolean {
    const { width, height } = this.geometry.size;
    return width > 0 && height >= width;
  }

  protected override renderContent(data: BoardData | null): TemplateResult {
    if (!data) return html``;
    const detailed = data.available && data.screens.length > 0;
    return html`<div class="board" ?data-solo=${!detailed}>
      ${this.lede(data)} ${detailed ? this.day(data) : nothing}
    </div>`;
  }

  private lede(data: BoardData): TemplateResult {
    const { lead, rest } = headline(data);
    const needHelp = data.screens.filter(needsSomeone);
    const listed = needHelp.slice(0, 4);
    const unlisted = data.counts.offline + data.counts.impaired - listed.length;
    return html`<section class="lede">
      <div class="lead" style=${`--characters:${lead.length}`}>${lead}</div>
      <div class="rest">${rest}</div>
      ${
        listed.length > 0 && data.available
          ? html`<ul class="attention">
              ${listed.map(
                (screen) =>
                  html`<li>
                    ${mark(screen.state)}
                    <span class="name">${screen.name}</span>
                    <span class="why">${this.why(screen)}</span>
                  </li>`,
              )}
              ${unlisted > 0 ? html`<li><span class="more">and ${unlisted} more</span></li>` : nothing}
            </ul>`
          : nothing
      }
      ${this.stamp(data)}
    </section>`;
  }

  private why(screen: BoardScreen): string {
    if (screen.state !== "offline" || screen.lastContact === null) return screen.status;
    return `Offline since ${this.when(screen.lastContact)}`;
  }

  /** A time today, a day and time this week, or a date. */
  private when(at: number): string {
    const { locale, timeZone, hourCycle } = this.context;
    const now = this.clock.now;
    if (localDayKey(at, timeZone) === localDayKey(now, timeZone)) {
      return formatTime(at, { locale, timeZone, hourCycle });
    }
    const style: Intl.DateTimeFormatOptions =
      now - at < 6 * HOURS * HOUR_MS
        ? { weekday: "short", hour: "numeric", minute: "2-digit", ...(hourCycle === "locale" ? {} : { hourCycle }) }
        : { month: "short", day: "numeric" };
    return new Intl.DateTimeFormat(locale, { ...style, timeZone }).format(at);
  }

  private stamp(data: BoardData): TemplateResult {
    const age = this.clock.now - data.checkedAt;
    const stale = age > STALE_AFTER_MS;
    const verb = stale ? "Out of date. Last updated" : data.available ? "Updated" : "Checked";
    return html`<p class="updated" ?data-stale=${stale}>
      ${verb} ${this.when(data.checkedAt)}${
        data.complete ? nothing : ". Some screens aren’t included"
      }
    </p>`;
  }

  /** How many lanes stay legible in this box. */
  private get capacity(): number {
    const { height } = this.geometry.size;
    const [share, most] = this.portrait ? [0.42, 26] : [0.56, 20];
    return Math.max(6, Math.min(most, Math.floor((height * share) / 22)));
  }

  private get paged(): boolean {
    return (this.data?.screens.length ?? 0) > this.capacity;
  }

  private day(data: BoardData): TemplateResult {
    const pages = Math.ceil(data.screens.length / this.capacity);
    const size = Math.ceil(data.screens.length / pages);
    const page = Math.floor(this.clock.now / PAGE_MS) % pages;
    // A screen keeps its place while every screen fits. Otherwise the ones
    // that need someone come first, as the guest sends them.
    const order =
      pages === 1
        ? [...data.screens].sort((a, b) => a.name.localeCompare(b.name, this.context.locale, { numeric: true }))
        : data.screens;
    const first = page * size;
    const shown = order.slice(first, first + size);
    const range = shown.length < data.total ? `${first + 1}–${first + shown.length} of ${data.total}` : "";
    // Every page has the same row height, so the last one does not jump.
    const row = Math.min(this.portrait ? 3 : 6, (this.portrait ? 44 : 58) / size);
    const now = position(data.checkedAt, data.checkedAt);
    const ticks = this.ticks(data);
    const graph = data.playing.length > 0 ? "" : ";--graph:0px";
    // The columns are as wide as their longest text, so pages line up.
    const names = Math.max(...data.screens.map((screen) => screen.name.length));
    const labels = Math.max(
      ...data.screens.map((screen) => label(screen).length + (needsSomeone(screen) ? MARK_WIDTH : 0)),
    );
    const columns = `--names:${names};--labels:${labels}`;
    return html`<section class="day" style=${`--row:${row.toFixed(2)}cqh;${columns}${graph}`}>
      <div class="ticks">
        ${ticks.map((tick) => html`<i style=${`left:${tick.at}%`}></i>`)}
        <i data-now style=${`left:${now}%`}></i>
      </div>
      ${this.graph(data)}
      ${keyed(
        page,
        html`<div class="rows" ?data-paged=${pages > 1 && !this.context.motion.reduced}>
          ${shown.map((screen) => this.row(screen, data))}
        </div>`,
      )}
      ${range ? html`<div class="range tc-numeric">${range}</div>` : nothing}
      <div class="axis">
        ${ticks.map((tick) => (now - tick.at > 9 ? html`<span style=${`left:${tick.at}%`}>${tick.label}</span>` : nothing))}
        <span data-now style=${`left:${now}%`}
          >${this.clock.now - data.checkedAt > STALE_AFTER_MS ? this.when(data.checkedAt) : "Now"}</span
        >
      </div>
    </section>`;
  }

  private graph(data: BoardData): TemplateResult {
    if (data.playing.length === 0) return html``;
    const top = Math.max(data.total, 1);
    const end = (position(data.checkedAt, data.checkedAt) / 100) * HOURS;
    let path = "";
    data.playing.forEach((value, hour) => {
      const y = (1 - Math.min(1, value / top)) * 100;
      const right = hour === HOURS - 1 ? end : hour + 1;
      path += `${path ? "L" : "M"}${hour} ${y.toFixed(2)}L${right.toFixed(3)} ${y.toFixed(2)}`;
    });
    return html`<div class="graph-title">Last 24 hours</div>
      <svg class="graph" viewBox="0 0 ${HOURS} 100" preserveAspectRatio="none" aria-hidden="true">
        <line class="top" x1="0" x2=${end.toFixed(3)} y1="0" y2="0" />
        <line class="top" x1="0" x2=${end.toFixed(3)} y1="100" y2="100" />
        <path class="area" d=${`${path}L${end.toFixed(3)} 100L0 100Z`} />
        <path class="line" d=${path} />
      </svg>
      <div class="graph-scale">${data.total} ${data.total === 1 ? "screen" : "screens"}</div>`;
  }

  private row(screen: BoardScreen, data: BoardData): TemplateResult {
    const now = position(data.checkedAt, data.checkedAt);
    const down =
      screen.state === "offline" && screen.lastContact !== null
        ? Math.max(0, position(data.checkedAt, screen.lastContact))
        : null;
    return html`<div class="row" data-state=${screen.state}>
      <span class="name">${screen.name}</span>
      <span class="lane">
        ${runs(screen.hours, (now / 100) * HOURS).map(([from, to]) => {
          const start = (from / HOURS) * 100;
          const end = Math.min((to / HOURS) * 100, down ?? 100);
          return end > start ? html`<i style=${`left:${start.toFixed(2)}%;width:${(end - start).toFixed(2)}%`}></i>` : nothing;
        })}
        ${down === null ? nothing : html`<i data-down style=${`left:${down.toFixed(2)}%;width:${(now - down).toFixed(2)}%`}></i>`}
      </span>
      <span class="now"
        >${needsSomeone(screen) ? mark(screen.state) : nothing}${label(screen)}</span
      >
    </div>`;
  }

  /** Local 12 AM, 6 AM, 12 PM and 6 PM. */
  private ticks(data: BoardData): { at: number; label: string }[] {
    const { locale, timeZone, hourCycle } = this.context;
    const format = new Intl.DateTimeFormat(locale, {
      hour: "numeric",
      timeZone,
      ...(hourCycle === "locale" ? {} : { hourCycle }),
    });
    const local = new Intl.DateTimeFormat("en-US", {
      hour: "numeric",
      minute: "numeric",
      hourCycle: "h23",
      timeZone,
    });
    const ticks = [];
    // Local hours start on a quarter hour everywhere.
    for (let quarter = 0; quarter < HOURS * 4; quarter += 1) {
      const start = hourStart(data.checkedAt, 0) + (quarter * HOUR_MS) / 4;
      const [hour, minute] = local.format(start).split(":").map(Number);
      if (minute !== 0 || hour! % 6 !== 0) continue;
      ticks.push({ at: (quarter / (HOURS * 4)) * 100, label: format.format(start) });
    }
    return ticks;
  }
}
