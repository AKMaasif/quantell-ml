"use client";

import clsx from "clsx";
import { ArrowRight, ChevronRight, Gauge, HeartPulse, RadioTower, ShieldAlert, ShieldCheck, TriangleAlert, Wallet } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { explorerLink } from "@/components/anomalies/anomaly-center";
import { RiskForecastChart } from "@/components/charts/risk-forecast-chart";
import { useAppData } from "@/components/layout/app-data";
import { buttonClass, Card, CardHeader, EmptyState, ErrorState, EstimateNote, Skeleton } from "@/components/ui/primitives";
import { StatTile } from "@/components/ui/stat";
import { RiskBadge, SeverityBadge, TechBadge } from "@/components/ui/status";
import { fmtDateTime, fmtMoney, fmtNum, fmtWindow } from "@/lib/format";
import { useAsync } from "@/lib/hooks";
import type { Dashboard } from "@/lib/types";
import { getDashboard } from "@/services/insights";

const th = "px-4 py-3 text-left text-[11px] font-medium uppercase tracking-[0.08em] text-ink-3";
const td = "px-4 py-3.5 text-sm text-ink-2";

function AttentionTable({ rows }: { rows: Dashboard["attention"] }) {
  const router = useRouter();
  if (!rows.length) {
    return (
      <EmptyState
        icon={<ShieldCheck className="size-5 text-ok" aria-hidden />}
        title="No cells require attention"
        description="Every forecast stays within its configured thresholds for the next 7 days."
      />
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1040px] border-collapse">
        <thead>
          <tr className="border-b border-line">
            <th className={th}>Priority</th>
            <th className={th}>Cell</th>
            <th className={th}>Technology</th>
            <th className={th}>KPI</th>
            <th className={`${th} text-right`}>Current / expected</th>
            <th className={`${th} text-right`}>Forecast</th>
            <th className={th}>Predicted risk window</th>
            <th className={th}>Severity</th>
            <th className={th}>Action</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const href = explorerLink(row);
            return (
              <tr
                key={row.id}
                tabIndex={0}
                role="link"
                aria-label={`Open ${row.kpi} forecast for ${row.cell_id}`}
                onClick={() => router.push(href)}
                onKeyDown={(e) => e.key === "Enter" && router.push(href)}
                className="group cursor-pointer border-b border-line/70 transition-colors last:border-0 hover:bg-surface-2/60"
              >
                <td className={td}>
                  <span
                    className={clsx(
                      "inline-flex h-6 min-w-9 items-center justify-center rounded-md px-1.5 font-mono text-xs font-semibold",
                      row.severity === "critical" ? "bg-crit/15 text-crit" : "bg-warn/12 text-warn",
                    )}
                  >
                    P{row.priority}
                  </span>
                </td>
                <td className={`${td} font-medium text-ink`}>{row.cell_id}</td>
                <td className={td}>
                  <TechBadge technology={row.technology} />
                </td>
                <td className={`${td} text-ink`}>{row.kpi}</td>
                <td className={`${td} text-right tabular-nums`}>
                  <span className="font-medium text-ink">{fmtNum(row.latest_actual, row.unit)}</span>
                  <span className="text-ink-3"> / {fmtNum(row.latest_expected, row.unit)}</span>
                </td>
                <td className={`${td} text-right tabular-nums`}>
                  <span className="font-semibold text-ink">{fmtNum(row.worst_value, row.unit)}</span>
                  <p className="text-xs text-ink-3">{row.direction === "below" ? "7-day low" : "7-day high"}</p>
                </td>
                <td className={td}>
                  {fmtWindow(row.start, row.end)}
                  {row.window_count > 1 && <p className="text-xs text-ink-3">+{row.window_count - 1} more this week</p>}
                </td>
                <td className={td}>
                  <RiskBadge level={row.severity} />
                </td>
                <td className={td}>
                  <span className="flex items-center justify-between gap-2">
                    {row.action}
                    <ChevronRight className="size-4 shrink-0 text-ink-3 transition-transform group-hover:translate-x-0.5 group-hover:text-ink" aria-hidden />
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function TechnologyHealth({ rows }: { rows: Dashboard["health_by_technology"] }) {
  return (
    <ul className="space-y-5 p-5">
      {rows.map((row) => (
        <li key={row.technology}>
          <div className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2 text-sm font-medium text-ink">
              <TechBadge technology={row.technology} />
              {row.cells} cell{row.cells === 1 ? "" : "s"}
            </span>
            <span className="text-lg font-semibold tabular-nums text-ink">
              {row.health_pct === null ? "—" : `${row.health_pct}%`}
            </span>
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-3" role="img" aria-label={`${row.technology} health ${row.health_pct ?? "unknown"} percent`}>
            <div className="h-full rounded-full bg-data" style={{ width: `${row.health_pct ?? 0}%` }} />
          </div>
          <p className="mt-2 text-xs text-ink-3">
            {row.cells_at_risk} at risk · {row.anomalies_latest_day} active anomal{row.anomalies_latest_day === 1 ? "y" : "ies"}
            {row.health_pct === null && " · no thresholds configured"}
          </p>
        </li>
      ))}
    </ul>
  );
}

export function Overview() {
  const { refresh } = useAppData();
  const { data, error, loading, reload } = useAsync(getDashboard, "dashboard");

  if (error) {
    return (
      <Card>
        <ErrorState
          error={error}
          onRetry={() => {
            reload();
            refresh();
          }}
        />
      </Card>
    );
  }
  if (data && data.summary.cells_monitored === 0) {
    return (
      <Card>
        <EmptyState
          icon={<RadioTower className="size-5" aria-hidden />}
          title="No trained cells yet"
          description="Train at least one cell on its KPI history and the NOC overview will fill with its forecast."
          action={
            <Link href="/data" className={buttonClass("primary", "sm")}>
              Open Data &amp; Model
            </Link>
          }
        />
      </Card>
    );
  }

  const s = data?.summary;
  const savings = s?.potential_savings;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-5">
        <StatTile
          label="Network health"
          loading={loading}
          icon={<HeartPulse className="size-4" aria-hidden />}
          accent={s && s.cells_at_risk === 0 ? "ok" : "data"}
          value={s?.network_health_pct === null || s?.network_health_pct === undefined ? "—" : `${s.network_health_pct}%`}
          sub="of forecast KPI-hours within thresholds"
        />
        <StatTile
          label="Cells monitored"
          loading={loading}
          icon={<RadioTower className="size-4" aria-hidden />}
          value={s?.cells_monitored ?? 0}
          sub={data ? data.health_by_technology.map((t) => `${t.cells} × ${t.technology}`).join(" · ") : undefined}
        />
        <StatTile
          label="Cells at risk"
          loading={loading}
          icon={<ShieldAlert className="size-4" aria-hidden />}
          accent={s && s.cells_at_risk > 0 ? "crit" : "ok"}
          value={s?.cells_at_risk ?? 0}
          sub={`${s?.risk_windows ?? 0} predicted risk windows, next 7 days`}
        />
        <StatTile
          label="Active anomalies"
          loading={loading}
          icon={<TriangleAlert className="size-4" aria-hidden />}
          accent={s && s.active_anomalies > 0 ? "warn" : "ok"}
          value={s?.active_anomalies ?? 0}
          sub={`latest ingested day · ${s?.anomalies_last_7_days ?? 0} in the last 7 days`}
        />
        <div className="col-span-2 lg:col-span-2 xl:col-span-1">
          <StatTile
            label="Potential savings"
            loading={loading}
            icon={<Wallet className="size-4" aria-hidden />}
            accent="brand"
            value={
              <span className="flex flex-wrap items-baseline gap-x-2">
                {fmtMoney(savings?.value, savings?.currency ?? "", true)}
                <span className="self-center rounded border border-warn/40 bg-warn/10 px-1.5 py-1 text-[10px] font-semibold uppercase leading-none tracking-wider text-warn">
                  Estimated
                </span>
              </span>
            }
            sub={`across ${s?.risk_events ?? 0} predicted risk events`}
            footer={<EstimateNote>{savings?.disclaimer}</EstimateNote>}
          />
        </div>
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader
            title="Network Risk Forecast"
            subtitle="Forecast KPI-hours outside their thresholds, per day, across all monitored cells."
            icon={<Gauge className="size-[18px]" aria-hidden />}
          />
          <div className="p-4 sm:p-5">
            {loading || !data ? (
              <Skeleton className="h-[280px] w-full" />
            ) : data.risk_forecast.every((d) => d.warning_hours + d.critical_hours === 0) ? (
              <EmptyState
                icon={<ShieldCheck className="size-5 text-ok" aria-hidden />}
                title="No risk forecast for the next 7 days"
                description="No forecast hour crosses a configured threshold."
              />
            ) : (
              <div className="animate-rise">
                <RiskForecastChart days={data.risk_forecast} />
              </div>
            )}
            {s && s.kpis_without_threshold > 0 && (
              <p className="mt-3 text-xs text-ink-3">
                {s.kpis_without_threshold} KPI forecast{s.kpis_without_threshold === 1 ? " has" : "s have"} no threshold configured and{" "}
                {s.kpis_without_threshold === 1 ? "is" : "are"} not counted here.
              </p>
            )}
          </div>
        </Card>

        <Card>
          <CardHeader title="Network Health by Technology" subtitle="Share of forecast KPI-hours within thresholds." />
          {loading || !data ? (
            <div className="space-y-4 p-5">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
          ) : (
            <TechnologyHealth rows={data.health_by_technology} />
          )}
        </Card>
      </div>

      <Card>
        <CardHeader
          title="Cells Requiring Attention"
          subtitle="Ranked by predicted severity, then by how soon the first risk window starts. Select a row to open its forecast."
          icon={<ShieldAlert className="size-[18px]" aria-hidden />}
        />
        {loading || !data ? (
          <div className="space-y-2 p-5">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : (
          <AttentionTable rows={data.attention} />
        )}
      </Card>

      <Card>
        <CardHeader
          title="Recent Anomalies"
          subtitle="Latest hours where real values fell far outside the range the model expected."
          icon={<TriangleAlert className="size-[18px]" aria-hidden />}
          action={
            <Link href="/anomalies" className={buttonClass("ghost", "sm")}>
              Anomaly Center <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          }
        />
        {loading || !data ? (
          <div className="space-y-2 p-5">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : data.recent_anomalies.length === 0 ? (
          <EmptyState
            icon={<ShieldCheck className="size-5 text-ok" aria-hidden />}
            title="No abnormal KPI behaviour detected for this period."
          />
        ) : (
          <ul className="grid gap-px bg-line/60 md:grid-cols-2">
            {data.recent_anomalies.map((a) => (
              <li key={a.id} className="bg-surface">
                <Link href={explorerLink(a)} className="flex items-center gap-3 px-5 py-3 transition-colors hover:bg-surface-2/60">
                  <SeverityBadge severity={a.severity} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-ink">
                      {a.cell_id} · {a.kpi}
                    </span>
                    <span className="block truncate text-xs text-ink-3">
                      {fmtDateTime(a.datetime)} · actual {fmtNum(a.actual, a.unit)} vs expected {fmtNum(a.expected, a.unit)}
                    </span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-ink-3" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
