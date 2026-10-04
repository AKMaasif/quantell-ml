"use client";

import clsx from "clsx";
import { CalendarClock, CircleDashed, Download, ShieldCheck, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo } from "react";
import { ForecastChart, ForecastLegend } from "@/components/charts/forecast-chart";
import { useAppData } from "@/components/layout/app-data";
import { buttonClass, Card, CardHeader, EmptyState, ErrorState, Segmented, Select, Skeleton } from "@/components/ui/primitives";
import { StatTile } from "@/components/ui/stat";
import { RiskBadge, riskTextClass, TechBadge } from "@/components/ui/status";
import { DEMO_MODE, fileUrl } from "@/lib/api";
import { HORIZONS } from "@/lib/chart";
import { fmtDateTime, fmtNum, fmtWindow } from "@/lib/format";
import { useAsync } from "@/lib/hooks";
import type { ForecastSeries, RiskWindow } from "@/lib/types";
import { getCellDetail } from "@/services/cells";
import { getForecast } from "@/services/predictions";

const RISK_COPY = {
  normal: "No threshold breach forecast",
  warning: "Warning threshold breach forecast",
  critical: "Critical threshold breach forecast",
  unconfigured: "Forecast available — threshold not configured",
} as const;

function RiskWindowCard({ window: w }: { window: RiskWindow }) {
  const critical = w.severity === "critical";
  const extreme = w.direction === "below" ? "Forecast minimum" : "Forecast maximum";
  return (
    <article
      className={clsx(
        "relative overflow-hidden rounded-xl border bg-surface-2/60 p-4",
        critical ? "border-crit/40" : "border-warn/35",
      )}
    >
      <span className={clsx("absolute inset-y-0 left-0 w-1", critical ? "bg-crit" : "bg-warn")} />
      <div className="flex items-center justify-between gap-3 pl-2">
        <RiskBadge level={w.severity} label={critical ? "High risk" : "Elevated risk"} />
        <span className="text-xs text-ink-3">{w.duration_hours} h</span>
      </div>
      <div className="pl-2">
        <h3 className="mt-3 text-[15px] font-semibold text-ink">{w.label} predicted</h3>
        <p className="mt-1 flex items-center gap-1.5 text-sm text-ink-2">
          <CalendarClock className="size-4 text-ink-3" aria-hidden />
          {fmtWindow(w.start, w.end)}
        </p>
        <dl className="mt-3 space-y-1.5 text-[13px]">
          <div className="flex justify-between gap-4">
            <dt className="text-ink-3">{extreme}</dt>
            <dd className="font-medium tabular-nums text-ink">{fmtNum(w.worst_value, w.unit)}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-ink-3">Expected range</dt>
            <dd className="font-medium tabular-nums text-ink">
              {fmtNum(w.range_low)} – {fmtNum(w.range_high, w.unit)}
            </dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-ink-3">Rule breached</dt>
            <dd className="font-medium tabular-nums text-ink">
              {w.direction === "below" ? "below" : "above"} {fmtNum(w.threshold, w.unit)}
            </dd>
          </div>
        </dl>
        <p className="mt-3 border-t border-line pt-3 text-[13px] font-medium text-ink-2">{w.recommendation}</p>
      </div>
    </article>
  );
}

function Stats({ series, loading }: { series: ForecastSeries | null; loading: boolean }) {
  const s = series?.stats;
  const unit = series?.unit ?? "";
  const level = s?.risk_level ?? "normal";
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
      <StatTile
        label="Latest actual"
        loading={loading}
        accent="data"
        value={fmtNum(s?.latest_actual, unit)}
        sub={s?.latest_actual_time ? fmtDateTime(s.latest_actual_time) : "No actual values yet"}
      />
      <StatTile
        label="Forecast minimum"
        loading={loading}
        value={fmtNum(s?.forecast_min, unit)}
        sub={s?.forecast_min_time ? fmtDateTime(s.forecast_min_time) : undefined}
      />
      <StatTile
        label="Forecast maximum"
        loading={loading}
        value={fmtNum(s?.forecast_max, unit)}
        sub={s?.forecast_max_time ? fmtDateTime(s.forecast_max_time) : undefined}
      />
      <StatTile label="7-day average" loading={loading} value={fmtNum(s?.forecast_avg, unit)} sub="Mean of the 168 forecast hours" />
      <StatTile
        label="Risk level"
        loading={loading}
        accent={level === "critical" ? "crit" : level === "warning" ? "warn" : level === "normal" ? "ok" : "none"}
        valueClassName={clsx("!text-[22px]", riskTextClass[level])}
        value={<RiskBadge level={level} className="!px-3 !py-1 !text-sm" />}
        sub={RISK_COPY[level]}
      />
    </div>
  );
}

export function PredictionExplorer() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const { cells, cellsError, loading: cellsLoading, refresh } = useAppData();

  const setParams = useCallback(
    (changes: Record<string, string | null>) => {
      const next = new URLSearchParams(params.toString());
      for (const [key, value] of Object.entries(changes)) {
        if (value === null) next.delete(key);
        else next.set(key, value);
      }
      router.replace(`${pathname}?${next.toString()}`, { scroll: false });
    },
    [params, pathname, router],
  );

  // Selection lives in the URL so the Overview and Anomaly Center can deep-link into this page.
  const technologies = useMemo(() => [...new Set((cells ?? []).map((c) => c.technology))].sort(), [cells]);
  const requestedCell = cells?.find((c) => c.cell_id === params.get("cell"));
  const techParam = params.get("tech");
  const technology = requestedCell?.technology ?? (techParam && technologies.includes(techParam) ? techParam : "all");
  const visibleCells = useMemo(
    () => (cells ?? []).filter((c) => technology === "all" || c.technology === technology),
    [cells, technology],
  );
  const cell =
    requestedCell ?? visibleCells.find((c) => c.risk_level === "critical") ?? visibleCells.find((c) => c.risk_window_count > 0) ?? visibleCells[0];
  const cellId = cell?.cell_id ?? null;

  const detail = useAsync(() => getCellDetail(cellId!), cellId);
  const kpis = detail.data?.kpi_details;
  const kpiParam = params.get("kpi");
  const kpi = kpis
    ? (kpis.find((k) => k.name === kpiParam) ?? kpis.find((k) => k.risk_window_count > 0) ?? kpis[0])?.name ?? null
    : null;

  const horizonParam = Number(params.get("horizon"));
  const horizon = HORIZONS.some((h) => h.hours === horizonParam) ? horizonParam : 168;

  const series = useAsync(() => getForecast(cellId!, kpi!), cellId && kpi ? `${cellId}|${kpi}|${cell?.last_update}` : null);
  const data = series.data;
  const horizonEnd = data ? data.forecast[Math.min(horizon, data.forecast.length) - 1]?.t : null;
  const windowsInView = data?.risk_windows.filter((w) => !horizonEnd || w.start <= horizonEnd) ?? [];
  const hiddenWindows = (data?.risk_windows.length ?? 0) - windowsInView.length;

  if (cellsError) {
    return (
      <Card>
        <ErrorState error={cellsError} onRetry={refresh} />
      </Card>
    );
  }
  if (cells && cells.length === 0) {
    return (
      <Card>
        <EmptyState
          title="No trained cells yet"
          description="Train a cell with setup_cell (see Data & Model) and its forecast will appear here."
          action={
            <Link href="/data" className={buttonClass("primary", "sm")}>
              Open Data &amp; Model
            </Link>
          }
        />
      </Card>
    );
  }

  const loadingSeries = cellsLoading || detail.loading || series.loading || (!data && !series.error && !detail.error);
  const error = detail.error ?? series.error;

  return (
    <div className="space-y-5">
      <Card className="p-4 sm:p-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-[160px_minmax(0,1fr)_minmax(0,1.2fr)_auto]">
          <Select
            label="Technology"
            value={technology}
            disabled={!cells}
            onChange={(e) => setParams({ tech: e.target.value === "all" ? null : e.target.value, cell: null, kpi: null })}
          >
            <option value="all">All technologies</option>
            {technologies.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </Select>
          <Select
            label="Cell / Sector"
            value={cellId ?? ""}
            disabled={!cells}
            onChange={(e) => setParams({ cell: e.target.value, kpi: null })}
          >
            {visibleCells.map((c) => (
              <option key={c.cell_id} value={c.cell_id}>
                {c.cell_id}
                {c.risk_level === "critical" ? "  ·  critical" : c.risk_level === "warning" ? "  ·  warning" : ""}
              </option>
            ))}
          </Select>
          <Select label="KPI" value={kpi ?? ""} disabled={!kpis} onChange={(e) => setParams({ kpi: e.target.value })}>
            {(kpis ?? []).map((k) => (
              <option key={k.name} value={k.name}>
                {k.name}
                {k.risk_level === "critical" ? "  ·  critical" : k.risk_level === "warning" ? "  ·  warning" : ""}
              </option>
            ))}
          </Select>
          <Segmented
            label="Forecast horizon"
            value={horizon}
            options={HORIZONS.map((h) => ({ value: h.hours as number, label: h.label }))}
            onChange={(value) => setParams({ horizon: String(value) })}
          />
        </div>
      </Card>

      {error ? (
        <Card>
          <ErrorState
            error={error}
            onRetry={() => {
              detail.reload();
              series.reload();
            }}
          />
        </Card>
      ) : (
        <>
          <Stats series={data} loading={loadingSeries} />

          <Card>
            <CardHeader
              title="Actual vs AI Forecast"
              subtitle={
                data ? (
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-medium text-ink-2">{data.cell_id}</span>
                    <TechBadge technology={data.technology} />
                    <span>·</span>
                    <span className="font-medium text-ink-2">{data.kpi}</span>
                    <span>·</span>
                    <span>{data.model}</span>
                    <span>·</span>
                    <span>actuals through {fmtDateTime(data.data_through)}</span>
                  </span>
                ) : (
                  "Loading forecast…"
                )
              }
              action={
                data &&
                (["forecast", "ranges"] as const).map((kind) =>
                  data.generated_files[kind] ? (
                    <a key={kind} href={fileUrl(data.generated_files[kind]!)} download className={buttonClass("secondary", "sm")}>
                      <Download className="size-3.5" aria-hidden />
                      {kind === "forecast" ? "Forecast CSV" : "Ranges CSV"}
                    </a>
                  ) : null,
                )
              }
            />
            <div className="p-4 sm:p-5">
              {loadingSeries || !data ? (
                <Skeleton className="h-[420px] w-full" />
              ) : (
                <div className="animate-rise">
                  <ForecastLegend hasRule={Boolean(data.rule)} hasAnomalies={data.history.some((p) => p.anomaly)} />
                  <div className="mt-3">
                    <ForecastChart series={data} horizonHours={horizon} />
                  </div>
                  <p className="mt-2 text-xs leading-5 text-ink-3">
                    Hourly forecast for the next {horizon === 24 ? "24 hours" : `${horizon / 24} days`} from the trained cell model.
                    The shaded band is the model&apos;s likely range: about 80% of real values are expected to fall inside it.
                    {DEMO_MODE && " Demo mode: sample snapshot, not a live backend response."}
                  </p>
                </div>
              )}
            </div>
          </Card>

          <Card>
            <CardHeader
              title="Predicted Risk Windows"
              subtitle={
                data?.rule
                  ? `Rule: ${data.rule.direction} ${fmtNum(data.rule.warning, data.unit)} = warning, ${data.rule.direction} ${fmtNum(data.rule.critical, data.unit)} = critical. Rules are applied to the forecast; they never change it.`
                  : "Forecast hours that cross this KPI's configured threshold."
              }
              icon={<TriangleAlert className="size-[18px]" aria-hidden />}
            />
            <div className="p-4 sm:p-5">
              {loadingSeries || !data ? (
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {[0, 1, 2].map((i) => (
                    <Skeleton key={i} className="h-44" />
                  ))}
                </div>
              ) : !data.rule ? (
                <EmptyState
                  icon={<CircleDashed className="size-5" aria-hidden />}
                  title="Forecast available — threshold not configured"
                  description={`No risk rule is defined for "${data.kpi}", so PredictNOC does not grade this forecast. Add a threshold in backend/config/kpi_rules.json to enable risk windows.`}
                />
              ) : windowsInView.length === 0 ? (
                <EmptyState
                  icon={<ShieldCheck className="size-5 text-ok" aria-hidden />}
                  title={`No risk windows predicted in the next ${horizon === 24 ? "24 hours" : `${horizon / 24} days`}`}
                  description={
                    hiddenWindows > 0
                      ? `${hiddenWindows} risk window${hiddenWindows === 1 ? "" : "s"} fall later in the 7-day forecast. Switch the horizon to 7 Days to see them.`
                      : "The forecast stays within the configured thresholds for this KPI."
                  }
                />
              ) : (
                <>
                  <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                    {windowsInView.map((w) => (
                      <RiskWindowCard key={w.id} window={w} />
                    ))}
                  </div>
                  {hiddenWindows > 0 && (
                    <p className="mt-3 text-xs text-ink-3">
                      {hiddenWindows} more window{hiddenWindows === 1 ? "" : "s"} beyond the selected horizon.
                    </p>
                  )}
                </>
              )}
            </div>
          </Card>

          {data && data.anomalies.length > 0 && (
            <p className="text-[13px] text-ink-3">
              {data.anomalies.length} abnormal hour{data.anomalies.length === 1 ? "" : "s"} were flagged for this KPI in the last 7 days.{" "}
              <Link
                href={`/anomalies?cell=${encodeURIComponent(data.cell_id)}&kpi=${encodeURIComponent(data.kpi)}`}
                className="font-medium text-brand-soft hover:underline"
              >
                View in Anomaly Center
              </Link>
            </p>
          )}
        </>
      )}
    </div>
  );
}
