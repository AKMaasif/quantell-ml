// Formatting helpers. Timestamps from the API are local wall-clock times with no zone
// ("2026-10-01T14:00:00"), so they are shown exactly as the network reported them.

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const pad = (n: number) => String(n).padStart(2, "0");

export const toMs = (iso: string) => new Date(iso).getTime();

export function fmtDay(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  const d = new Date(value);
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

export function fmtTime(value: string | number): string {
  const d = new Date(value);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fmtDateTime(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return `${fmtDay(value)}, ${fmtTime(value)}`;
}

/** "Thu 1 Oct, 18:00–23:00" or "Thu 1 Oct 22:00 – Fri 2 Oct 03:00" when the window crosses midnight. */
export function fmtWindow(start: string, end: string): string {
  const s = new Date(start);
  const e = new Date(end);
  const endsAtMidnight = e.getHours() === 0 && e.getTime() - s.getTime() <= 24 * 3600_000;
  if (s.toDateString() === e.toDateString() || endsAtMidnight) {
    return `${fmtDay(start)}, ${fmtTime(start)}–${endsAtMidnight ? "24:00" : fmtTime(end)}`;
  }
  return `${fmtDay(start)} ${fmtTime(start)} – ${fmtDay(end)} ${fmtTime(end)}`;
}

/** "3 min ago" style label for the model's last update (a real UTC timestamp). */
export function fmtAgo(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "—";
  const minutes = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

export function fmtNum(value: number | null | undefined, unit = ""): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  const abs = Math.abs(value);
  const digits = abs !== 0 && abs < 1 ? 3 : 2;
  const text = value.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: digits });
  if (!unit) return text;
  return unit === "%" ? `${text}%` : `${text} ${unit}`;
}

export function fmtSigned(value: number | null | undefined, unit = ""): string {
  if (value === null || value === undefined) return "—";
  return `${value > 0 ? "+" : ""}${fmtNum(value, unit)}`;
}

export function fmtInt(value: number | null | undefined): string {
  return value === null || value === undefined ? "—" : Math.round(value).toLocaleString("en-US");
}

export function fmtMoney(value: number | null | undefined, currency: string, compact = false): string {
  if (value === null || value === undefined) return "—";
  const text = new Intl.NumberFormat("en-US", {
    maximumFractionDigits: compact ? 1 : 0,
    notation: compact ? "compact" : "standard",
  }).format(value);
  return `${currency} ${text}`;
}

/** KPI names carry their unit as "(%)"; drop it where the unit is shown separately. */
export const shortKpi = (kpi: string) => kpi.replace(/\s*\(%\)\s*$/, "");
