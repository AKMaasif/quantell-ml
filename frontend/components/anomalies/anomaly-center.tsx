"use client";

import { ChevronRight, ShieldCheck } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Button, Card, CardHeader, EmptyState, ErrorState, Select, Skeleton } from "@/components/ui/primitives";
import { StatTile } from "@/components/ui/stat";
import { SeverityBadge, TechBadge } from "@/components/ui/status";
import { CHART } from "@/lib/chart";
import { fmtDateTime, fmtNum, fmtSigned } from "@/lib/format";
import { useAsync } from "@/lib/hooks";
import type { Anomaly, AnomalyQuery, Severity } from "@/lib/types";
import { getAnomalies } from "@/services/insights";

const th = "whitespace-nowrap px-3 py-3 text-left text-[11px] font-medium uppercase tracking-[0.08em] text-ink-3";
const td = "px-3 py-3 text-sm tabular-nums text-ink-2";
const num = `${td} whitespace-nowrap text-right`;

export const explorerLink = (a: Pick<Anomaly, "cell_id" | "kpi">) =>
  `/predictions?cell=${encodeURIComponent(a.cell_id)}&kpi=${encodeURIComponent(a.kpi)}`;

/** Where the actual value landed relative to the range the model expected. */
export function DeviationGauge({ anomaly: a }: { anomaly: Anomaly }) {
  if (a.actual === null || a.low === null || a.high === null || a.expected === null) return null;
  const lo = Math.min(a.low, a.actual, a.expected);
  const hi = Math.max(a.high, a.actual, a.expected);
  const span = hi - lo || 1;
  const x = (v: number) => 6 + ((v - lo) / span) * 88;
  return (
    <svg width="100" height="18" role="img" aria-label={`Actual ${fmtNum(a.actual)} against expected range ${fmtNum(a.low)} to ${fmtNum(a.high)}`}>
      <line x1="6" x2="94" y1="9" y2="9" stroke={CHART.grid} strokeWidth="2" strokeLinecap="round" />
      <rect x={x(a.low)} y="5" width={Math.max(x(a.high) - x(a.low), 3)} height="8" rx="2" fill={CHART.pastBand} opacity="0.55" />
      <line x1={x(a.expected)} x2={x(a.expected)} y1="3" y2="15" stroke={CHART.now} strokeWidth="1.5" opacity="0.8" />
      <circle cx={x(a.actual)} cy="9" r="4.5" fill={CHART.crit} stroke="#0c1320" strokeWidth="2" />
    </svg>
  );
}

export function AnomalyCenter() {
  const router = useRouter();
  const params = useSearchParams();
  const [query, setQuery] = useState<AnomalyQuery>(() => ({
    cell: params.get("cell") ?? "",
    kpi: params.get("kpi") ?? "",
    technology: "",
    severity: "",
    date_from: "",
    date_to: "",
  }));
  const { data, error, loading, refreshing, reload } = useAsync(() => getAnomalies(query), `anomalies|${JSON.stringify(query)}`);
  // Filter options come from an unfiltered request so the dropdowns do not shrink as you filter.
  const options = useAsync(() => getAnomalies({}), "anomaly-options");
  const filters = options.data?.filters;

  const set = (changes: Partial<AnomalyQuery>) => setQuery((q) => ({ ...q, ...changes }));
  const filtered = Object.values(query).some(Boolean);
  const rows = data?.anomalies ?? [];
  const count = (severity: Severity) => rows.filter((a) => a.severity === severity).length;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Abnormal KPI hours" loading={loading} value={data?.total ?? 0} sub={filtered ? "matching the current filters" : "flagged by the model"} accent="data" />
        <StatTile label="Critical" loading={loading} value={count("critical")} accent="crit" sub="far outside the expected range" />
        <StatTile label="High" loading={loading} value={count("high")} accent="brand" sub="well outside the expected range" />
        <StatTile label="Medium" loading={loading} value={count("medium")} accent="warn" sub="outside the expected range" />
      </div>

      <Card className="p-4 sm:p-5">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-[repeat(4,minmax(0,1fr))_150px_150px_auto] xl:items-end">
          <Select label="Cell" value={query.cell} onChange={(e) => set({ cell: e.target.value })}>
            <option value="">All cells</option>
            {filters?.cells.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
          <Select label="Technology" value={query.technology} onChange={(e) => set({ technology: e.target.value })}>
            <option value="">All technologies</option>
            {filters?.technologies.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </Select>
          <Select label="KPI" value={query.kpi} onChange={(e) => set({ kpi: e.target.value })}>
            <option value="">All KPIs</option>
            {filters?.kpis.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </Select>
          <Select label="Severity" value={query.severity} onChange={(e) => set({ severity: e.target.value as Severity | "" })}>
            <option value="">All severities</option>
            {filters?.severities.map((s) => (
              <option key={s} value={s}>
                {s[0].toUpperCase() + s.slice(1)}
              </option>
            ))}
          </Select>
          {(["date_from", "date_to"] as const).map((key) => (
            <label key={key} className="flex min-w-0 flex-col gap-1.5">
              <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-ink-3">{key === "date_from" ? "From" : "To"}</span>
              <input
                type="date"
                value={query[key]}
                min={filters?.first_date ?? undefined}
                max={filters?.last_date ?? undefined}
                onChange={(e) => set({ [key]: e.target.value })}
                className="h-10 w-full rounded-lg border border-line-strong bg-surface-2 px-3 text-sm text-ink"
              />
            </label>
          ))}
          <Button
            variant="ghost"
            disabled={!filtered}
            onClick={() => setQuery({ cell: "", kpi: "", technology: "", severity: "", date_from: "", date_to: "" })}
          >
            Clear filters
          </Button>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Abnormal KPI Behaviour"
          subtitle="Hours where the real value fell far outside the range the model expected. Severity is an application rule based on how far outside."
          action={refreshing ? <span className="text-xs text-ink-3">Updating…</span> : undefined}
        />
        {error ? (
          <ErrorState error={error} onRetry={reload} />
        ) : loading ? (
          <div className="space-y-2 p-5">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="h-11 w-full" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<ShieldCheck className="size-5 text-ok" aria-hidden />}
            title="No abnormal KPI behaviour detected for this period."
            description={filtered ? "Try widening the filters." : "Anomalies appear here after the model compares a day's real values with its forecast."}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1060px] border-collapse">
              <thead>
                <tr className="border-b border-line">
                  <th className={th}>Severity</th>
                  <th className={th}>Cell</th>
                  <th className={th}>KPI</th>
                  <th className={th}>Date / time</th>
                  <th className={`${th} text-right`}>Actual</th>
                  <th className={`${th} text-right`}>Expected</th>
                  <th className={`${th} text-right`}>Low</th>
                  <th className={`${th} text-right`}>High</th>
                  <th className={`${th} text-right`}>Deviation</th>
                  <th className={th}>Actual vs range</th>
                  <th className={th} aria-label="Open" />
                </tr>
              </thead>
              <tbody>
                {rows.map((a) => (
                  <tr
                    key={a.id}
                    tabIndex={0}
                    role="link"
                    aria-label={`Open ${a.kpi} forecast for ${a.cell_id}`}
                    onClick={() => router.push(explorerLink(a))}
                    onKeyDown={(e) => e.key === "Enter" && router.push(explorerLink(a))}
                    className="group cursor-pointer border-b border-line/70 transition-colors last:border-0 hover:bg-surface-2/60"
                  >
                    <td className={td}>
                      <SeverityBadge severity={a.severity} />
                    </td>
                    <td className={td}>
                      <span className="flex items-center gap-2 font-medium text-ink">
                        {a.cell_id} <TechBadge technology={a.technology} />
                      </span>
                    </td>
                    <td className={`${td} text-ink`}>{a.kpi}</td>
                    <td className={`${td} whitespace-nowrap`}>{fmtDateTime(a.datetime)}</td>
                    <td className={`${num} font-semibold text-ink`}>{fmtNum(a.actual, a.unit)}</td>
                    <td className={num}>{fmtNum(a.expected, a.unit)}</td>
                    <td className={num}>{fmtNum(a.low)}</td>
                    <td className={num}>{fmtNum(a.high)}</td>
                    <td className={num}>
                      <span className="font-medium text-ink">{fmtSigned(a.deviation)}</span>
                      {a.deviation_pct !== null && Math.abs(a.deviation_pct) < 1000 && (
                        <span className="block text-xs text-ink-3">{fmtSigned(a.deviation_pct)}%</span>
                      )}
                    </td>
                    <td className={td}>
                      <DeviationGauge anomaly={a} />
                    </td>
                    <td className={`${td} pr-4 text-right`}>
                      <ChevronRight className="inline size-4 text-ink-3 transition-transform group-hover:translate-x-0.5 group-hover:text-ink" aria-hidden />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data && data.total > rows.length && (
              <p className="border-t border-line px-5 py-3 text-xs text-ink-3">
                Showing the latest {rows.length} of {data.total}. Narrow the filters to see older entries.
              </p>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}
