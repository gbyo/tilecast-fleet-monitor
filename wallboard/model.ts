/**
 * The wallboard's data: what the guest publishes, decoded and bounded.
 *
 * The guest writes one `fleet` record and one `screen` record for each screen
 * on the board. `history` holds one value for each of the last 24 clock hours,
 * oldest first; the last hour is the one the snapshot was taken in.
 */
import {
  empty,
  failure,
  firstRecordsDataset,
  ready,
  type ConfigResult,
  type WidgetRecord,
  type WidgetResolution,
  type WidgetResources,
} from "@tilecast/widget-sdk";

export const HOURS = 24;
export const HOUR_MS = 3_600_000;

export const SCREEN_STATES = ["offline", "impaired", "healthy", "idle"] as const;
export type ScreenState = (typeof SCREEN_STATES)[number];

export interface BoardConfig {
  readonly dataSourceId: string;
}

export interface BoardScreen {
  readonly name: string;
  readonly state: ScreenState;
  /** What to tell an operator: "Offline", "Playback error", "Idle". */
  readonly status: string;
  readonly playing: string;
  readonly lastContact: number | null;
  /** Share of each hour with confirmed playback, 0 to 1. */
  readonly hours: readonly number[];
}

export interface BoardData {
  readonly available: boolean;
  /** False when the fleet is larger than one refresh could read. */
  readonly complete: boolean;
  readonly checkedAt: number;
  readonly counts: Readonly<Record<ScreenState, number>>;
  /** Screens playing now. A screen that is low on storage still plays. */
  readonly nowPlaying: number;
  readonly total: number;
  /** Average number of screens playing in each hour; empty without history. */
  readonly playing: readonly number[];
  readonly screens: readonly BoardScreen[];
}

function text(record: WidgetRecord, key: string): string {
  const value = record.values[key];
  return value && typeof value.text === "string" ? value.text : "";
}

function instant(value: string): number | null {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** "0159…": one digit for each hour, 0 to 9 ninths of the hour. */
export function decodeHours(value: string): number[] {
  if (!/^[0-9]{24}$/.test(value)) return [];
  return [...value].map((digit) => Number(digit) / 9);
}

/** Space-separated numbers, one for each hour. */
export function decodeSeries(value: string): number[] {
  const numbers = value.split(" ").map(Number);
  return numbers.length === HOURS && numbers.every((n) => Number.isFinite(n) && n >= 0)
    ? numbers
    : [];
}

function decodeCounts(value: string): Record<ScreenState | "playing", number> {
  const numbers = value.split(" ").map(Number);
  const at = (index: number) =>
    Number.isInteger(numbers[index]) && numbers[index]! >= 0 ? numbers[index]! : 0;
  return { offline: at(0), impaired: at(1), healthy: at(2), idle: at(3), playing: at(4) };
}

function decodeScreen(record: WidgetRecord): BoardScreen {
  const state = text(record, "state") as ScreenState;
  return {
    name: text(record, "screen") || "Unnamed screen",
    state: SCREEN_STATES.includes(state) ? state : "idle",
    status: text(record, "health"),
    playing: text(record, "presentation"),
    lastContact: instant(text(record, "contact")),
    hours: decodeHours(text(record, "history")),
  };
}

export function parseBoardConfig(value: unknown): ConfigResult<BoardConfig> {
  const source = (value as { dataSourceId?: unknown } | null)?.dataSourceId;
  return typeof source === "string" && source !== "" && source.length <= 200
    ? { ok: true, config: { dataSourceId: source } }
    : { ok: false, problem: "dataSourceId must be a Data Source id" };
}

export function resolveBoardData(
  config: BoardConfig,
  resources: WidgetResources,
): WidgetResolution<BoardData> {
  const document = resources.dataDocument(config.dataSourceId);
  if (!document) return empty("no_source");
  const dataset = firstRecordsDataset(document);
  if (!dataset) return failure("incompatible_source");
  const records = dataset.records ?? [];
  const fleet = records.find((record) => text(record, "kind") === "fleet");
  const checkedAt = fleet ? instant(text(fleet, "contact")) : null;
  // A snapshot of an earlier release has no fleet record. The next refresh
  // replaces it.
  if (!fleet || checkedAt === null) return empty("no_records");
  const state = text(fleet, "state");
  const counts = decodeCounts(text(fleet, "counts"));
  return ready({
    available: state !== "unavailable",
    complete: state !== "partial",
    checkedAt,
    counts,
    nowPlaying: counts.playing,
    total: counts.offline + counts.impaired + counts.healthy + counts.idle,
    playing: decodeSeries(text(fleet, "history")),
    screens: records
      .filter((record) => text(record, "kind") === "screen")
      .map(decodeScreen),
  });
}

/** When the hour at `index` began, for a snapshot taken at `checkedAt`. */
export function hourStart(checkedAt: number, index: number): number {
  return (Math.floor(checkedAt / HOUR_MS) - (HOURS - 1) + index) * HOUR_MS;
}

const WHOLE = 0.85;

/**
 * The stretches a screen played, in hours from the start of the axis.
 *
 * History says how much of an hour played, not which part. A part hour joins
 * the neighbor that played more, and an hour between two whole ones shows its
 * gap in the middle. Nothing is drawn after `end`, the moment of the snapshot.
 */
export function runs(hours: readonly number[], end: number): [number, number][] {
  const parts: [number, number][] = [];
  hours.forEach((share, hour) => {
    if (share <= 0) return;
    const length = Math.min(1, end - hour);
    const before = hours[hour - 1] ?? 0;
    const after = hours[hour + 1] ?? 0;
    // Changing items costs a moment of every hour.
    if (share >= WHOLE * length) parts.push([hour, hour + length]);
    else if (before >= WHOLE && after >= WHOLE) parts.push([hour, hour + share / 2], [hour + 1 - share / 2, hour + 1]);
    else if (after > before) parts.push([hour + 1 - share, hour + 1]);
    else parts.push([hour, hour + share]);
  });
  const joined: [number, number][] = [];
  for (const [from, to] of parts) {
    const last = joined[joined.length - 1];
    if (last && from - last[1] < 0.02) last[1] = to;
    else joined.push([from, to]);
  }
  return joined;
}

/** A snapshot this old no longer says what the fleet does now. */
export const STALE_AFTER_MS = 15 * 60_000;

export function headline(data: BoardData): { lead: string; rest: string } {
  const { total } = data;
  if (!data.available) return { lead: "No data", rest: "Tilecast couldn’t read the fleet" };
  if (total === 0) return { lead: "No screens", rest: "Pair a screen to see it here" };
  const noun = total === 1 ? "screen" : "screens";
  if (total > 1 && data.nowPlaying === total) return { lead: `All ${total}`, rest: "screens playing" };
  // A screen that has not reported is in the same state, but is not known idle.
  const idle = data.screens.length === total && data.screens.every((screen) => screen.status === "Idle");
  if (total > 1 && idle) return { lead: `All ${total}`, rest: "screens idle" };
  return { lead: `${data.nowPlaying} of ${total}`, rest: `${noun} playing` };
}
