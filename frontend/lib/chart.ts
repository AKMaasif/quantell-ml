// Chart data transformations and the shared chart palette.
import type { ForecastSeries, RiskLevel } from "./types";
import { toMs } from "./format";

// Series colours (identity) and status colours (state) are kept apart on purpose:
// a status colour never stands in for a data series.
export const CHART = {
  actual: "#38bdf8",
  forecast: "#ff7a1a",
  band: "#ff7a1a",
  pastBand: "#7d8db0",
  grid: "#1c2740",
  axis: "#6e7d98",
  now: "#e9eef7",
  ok: "#2fbf71",
  warn: "#f5b017",
  crit: "#f0524f",
} as const;

export const HORIZONS = [
  { hours: 24, label: "24 Hours" },
  { hours: 72, label: "3 Days" },
  { hours: 168, label: "7 Days" },
] as const;

export interface ChartPoint {
  ts: number;
  actual?: number | null;
  expected?: number | null;
  pastBand?: [number, number];
  forecast?: number | null;
  low?: number | null;
  high?: number | null;
  band?: [number, number];
  status?: RiskLevel;
  anomaly?: boolean;
}

/** History shown beside a forecast: at least two days of context, never more than the horizon needs. */
export const historyHoursFor = (horizon: number) => Math.min(168, Math.max(48, horizon));

/** One row per hour: actuals (and what the model expected) before NOW, forecast and range after. */
export function buildChartData(series: ForecastSeries, horizonHours: number): ChartPoint[] {
  const past = series.history.slice(-historyHoursFor(horizonHours)).map<ChartPoint>((p) => ({
    ts: toMs(p.t),
    actual: p.actual,
    expected: p.expected,
    pastBand: p.low !== null && p.high !== null ? [p.low, p.high] : undefined,
    anomaly: p.anomaly,
  }));
  const future = series.forecast.slice(0, horizonHours).map<ChartPoint>((p) => ({
    ts: toMs(p.t),
    forecast: p.forecast,
    low: p.low,
    high: p.high,
    band: p.low !== null && p.high !== null ? [p.low, p.high] : undefined,
    status: p.status,
  }));
  return [...past, ...future];
}

function niceStep(span: number, target = 5): number {
  const raw = span / target;
  const power = 10 ** Math.floor(Math.log10(raw));
  const unit = raw / power;
  return (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 2.5 ? 2.5 : unit <= 5 ? 5 : 10) * power;
}

/**
 * Y axis with round tick values that fits every plotted value, plus the thresholds that are
 * close enough to matter. Percentage KPIs are kept inside 0..100.
 */
export function yAxis(points: ChartPoint[], thresholds: number[] = [], percent = false): { domain: [number, number]; ticks: number[] } {
  const values: number[] = [];
  for (const p of points) {
    for (const v of [p.actual, p.forecast, p.low, p.high]) {
      if (typeof v === "number") values.push(v);
    }
    if (p.pastBand) values.push(...p.pastBand);
  }
  if (!values.length) return { domain: [0, 1], ticks: [0, 1] };
  let min = Math.min(...values);
  let max = Math.max(...values);
  const span = max - min || Math.abs(max) * 0.1 || 1;
  for (const t of thresholds) {
    if (t > min - span * 0.6 && t < max + span * 0.6) {
      min = Math.min(min, t);
      max = Math.max(max, t);
    }
  }
  const padding = (max - min || 1) * 0.06;
  const step = niceStep(max - min + 2 * padding || 1);
  let lo = Math.floor((min - padding) / step) * step;
  let hi = Math.ceil((max + padding) / step) * step;
  if (percent) {
    lo = Math.max(lo, 0);
    hi = Math.min(hi, 100);
  }
  const ticks: number[] = [];
  for (let t = lo; t <= hi + step * 1e-6; t += step) ticks.push(Number(t.toPrecision(12)));
  return { domain: [lo, hi], ticks };
}

/** One tick per midnight between two timestamps (for charts whose points are not hourly). */
export function dayTicks(first: number, last: number): number[] {
  const start = new Date(first);
  start.setHours(24, 0, 0, 0);
  const ticks: number[] = [];
  for (let t = start.getTime(); t <= last; t += 24 * 3600_000) ticks.push(t);
  return ticks;
}

/** Midnight ticks for the time axis (hourly ticks when the span is short). */
export function timeTicks(points: ChartPoint[]): number[] {
  if (!points.length) return [];
  const first = points[0].ts;
  const last = points[points.length - 1].ts;
  const days = (last - first) / (24 * 3600_000);
  const stepHours = days <= 4 ? 12 : days <= 10 ? 24 : 48;
  const start = new Date(first);
  start.setHours(Math.ceil(start.getHours() / stepHours) * stepHours, 0, 0, 0);
  const ticks: number[] = [];
  for (let t = start.getTime(); t <= last; t += stepHours * 3600_000) ticks.push(t);
  return ticks;
}
