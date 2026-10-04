"use client";

import { useMemo } from "react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { buildChartData, CHART, timeTicks, yAxis, type ChartPoint } from "@/lib/chart";
import { fmtDateTime, fmtDay, fmtNum, fmtTime, toMs } from "@/lib/format";
import type { ForecastSeries, RiskLevel } from "@/lib/types";

const STATUS_TEXT: Record<RiskLevel, { label: string; color: string }> = {
  normal: { label: "Normal", color: CHART.ok },
  warning: { label: "Warning", color: CHART.warn },
  critical: { label: "Critical", color: CHART.crit },
  unconfigured: { label: "Threshold not configured", color: CHART.axis },
};

function Row({ swatch, label, value }: { swatch?: string; label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-6">
      <span className="flex items-center gap-2 text-ink-2">
        {swatch && <span className="h-0.5 w-3 rounded-full" style={{ background: swatch }} />}
        {label}
      </span>
      <span className="font-medium tabular-nums text-ink">{value}</span>
    </div>
  );
}

function ChartTooltip({ active, payload, unit }: { active?: boolean; payload?: { payload: ChartPoint }[]; unit: string }) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  const isForecast = point.forecast !== undefined;
  return (
    <div className="min-w-[210px] rounded-lg border border-line-strong bg-surface-2/95 p-3 text-[13px] shadow-xl shadow-black/50 backdrop-blur">
      <p className="mb-2 flex items-center justify-between gap-4 font-medium text-ink">
        {fmtDateTime(point.ts)}
        <span className="rounded bg-surface-3 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-ink-2">
          {isForecast ? "Forecast" : "Actual"}
        </span>
      </p>
      <div className="space-y-1">
        {isForecast ? (
          <>
            <Row swatch={CHART.forecast} label="Forecast" value={fmtNum(point.forecast, unit)} />
            <Row label="Low" value={fmtNum(point.low, unit)} />
            <Row label="High" value={fmtNum(point.high, unit)} />
            {point.status && (
              <div className="mt-2 flex items-center justify-between gap-6 border-t border-line pt-2">
                <span className="text-ink-2">Risk status</span>
                <span className="flex items-center gap-1.5 font-medium text-ink">
                  <span className="size-2 rounded-full" style={{ background: STATUS_TEXT[point.status].color }} />
                  {STATUS_TEXT[point.status].label}
                </span>
              </div>
            )}
          </>
        ) : (
          <>
            <Row swatch={CHART.actual} label="Actual" value={fmtNum(point.actual, unit)} />
            {typeof point.expected === "number" && (
              <>
                <Row swatch={CHART.pastBand} label="Model expected" value={fmtNum(point.expected, unit)} />
                {point.pastBand && (
                  <Row label="Expected range" value={`${fmtNum(point.pastBand[0])} – ${fmtNum(point.pastBand[1], unit)}`} />
                )}
              </>
            )}
            {point.anomaly && (
              <p className="mt-2 border-t border-line pt-2 font-medium text-crit">Flagged as abnormal by the model</p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function LegendItem({ children, swatch }: { children: string; swatch: React.ReactNode }) {
  return (
    <span className="flex items-center gap-2 text-xs text-ink-2">
      {swatch}
      {children}
    </span>
  );
}

export function ForecastLegend({ hasRule, hasAnomalies }: { hasRule: boolean; hasAnomalies: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
      <LegendItem swatch={<span className="h-0.5 w-5 rounded-full" style={{ background: CHART.actual }} />}>Actual</LegendItem>
      <LegendItem
        swatch={
          <svg width="20" height="4" aria-hidden>
            <line x1="0" y1="2" x2="20" y2="2" stroke={CHART.forecast} strokeWidth="2.5" strokeDasharray="6 3" />
          </svg>
        }
      >
        AI forecast
      </LegendItem>
      <LegendItem swatch={<span className="h-3 w-5 rounded-sm" style={{ background: CHART.band, opacity: 0.28 }} />}>
        Likely range (low–high)
      </LegendItem>
      <LegendItem swatch={<span className="h-3 w-5 rounded-sm" style={{ background: CHART.pastBand, opacity: 0.3 }} />}>
        Range the model expected
      </LegendItem>
      {hasAnomalies && (
        <LegendItem swatch={<span className="size-2.5 rounded-full ring-2 ring-surface" style={{ background: CHART.crit }} />}>
          Abnormal hour
        </LegendItem>
      )}
      {hasRule && (
        <LegendItem swatch={<span className="h-3 w-5 rounded-sm border border-crit/50 bg-crit/15" />}>Predicted risk window</LegendItem>
      )}
    </div>
  );
}

export function ForecastChart({ series, horizonHours, height = 420 }: { series: ForecastSeries; horizonHours: number; height?: number }) {
  const data = useMemo(() => buildChartData(series, horizonHours), [series, horizonHours]);
  const thresholds = useMemo(() => (series.rule ? [series.rule.warning, series.rule.critical] : []), [series.rule]);
  const axis = useMemo(() => yAxis(data, thresholds, series.unit === "%"), [data, thresholds, series.unit]);
  const ticks = useMemo(() => timeTicks(data), [data]);
  if (!data.length) return null;

  const firstTs = data[0].ts;
  const lastTs = data[data.length - 1].ts;
  const nowTs = toMs(series.now);
  const shortSpan = lastTs - firstTs <= 4 * 24 * 3600_000;
  const windows = series.risk_windows
    .map((w) => ({ ...w, x1: toMs(w.start), x2: Math.min(toMs(w.end), lastTs) }))
    .filter((w) => w.x1 < lastTs);

  return (
    <div role="img" aria-label={`${series.kpi} for ${series.cell_id}: actual values and AI forecast with likely range`}>
      <ResponsiveContainer width="100%" height={height}>
        <ComposedChart data={data} margin={{ top: 22, right: series.rule ? 84 : 20, bottom: 4, left: 4 }}>
          <CartesianGrid stroke={CHART.grid} vertical={false} />
          <XAxis
            dataKey="ts"
            type="number"
            scale="time"
            domain={[firstTs, lastTs]}
            ticks={ticks}
            interval={0}
            tickFormatter={(t: number) => (shortSpan && new Date(t).getHours() !== 0 ? fmtTime(t) : fmtDay(t))}
            tick={{ fill: CHART.axis, fontSize: 12 }}
            tickLine={false}
            axisLine={{ stroke: CHART.grid }}
            tickMargin={8}
          />
          <YAxis
            domain={axis.domain}
            ticks={axis.ticks}
            allowDataOverflow
            tickFormatter={(v: number) => fmtNum(v)}
            tick={{ fill: CHART.axis, fontSize: 12 }}
            tickLine={false}
            axisLine={false}
            width={62}
            label={
              series.unit
                ? { value: series.unit, position: "insideTopLeft", offset: -14, fill: CHART.axis, fontSize: 11 }
                : undefined
            }
          />

          {/* The forecast side gets a faint wash so the NOW boundary reads at a glance. */}
          <ReferenceArea x1={nowTs} x2={lastTs} fill={CHART.forecast} fillOpacity={0.035} ifOverflow="hidden" />
          {windows.map((w) => (
            <ReferenceArea
              key={w.id}
              x1={w.x1}
              x2={w.x2}
              fill={w.severity === "critical" ? CHART.crit : CHART.warn}
              fillOpacity={0.13}
              stroke={w.severity === "critical" ? CHART.crit : CHART.warn}
              strokeOpacity={0.35}
              ifOverflow="hidden"
            />
          ))}

          <Area dataKey="pastBand" stroke="none" fill={CHART.pastBand} fillOpacity={0.16} isAnimationActive={false} activeDot={false} />
          <Area dataKey="band" stroke="none" fill={CHART.band} fillOpacity={0.2} isAnimationActive={false} activeDot={false} />

          {series.rule && (
            <>
              <ReferenceLine
                y={series.rule.warning}
                stroke={CHART.warn}
                strokeDasharray="2 4"
                strokeOpacity={0.8}
                ifOverflow="hidden"
                label={{ value: `Warning ${fmtNum(series.rule.warning)}`, position: "right", fill: CHART.warn, fontSize: 11 }}
              />
              <ReferenceLine
                y={series.rule.critical}
                stroke={CHART.crit}
                strokeDasharray="2 4"
                strokeOpacity={0.8}
                ifOverflow="hidden"
                label={{ value: `Critical ${fmtNum(series.rule.critical)}`, position: "right", fill: CHART.crit, fontSize: 11 }}
              />
            </>
          )}

          <Line
            dataKey="actual"
            stroke={CHART.actual}
            strokeWidth={2}
            isAnimationActive={false}
            activeDot={{ r: 4, stroke: "#0c1320", strokeWidth: 2 }}
            dot={(props: { cx?: number; cy?: number; index?: number; payload?: ChartPoint }) =>
              props.payload?.anomaly && props.cx !== undefined && props.cy !== undefined ? (
                <circle key={props.index} cx={props.cx} cy={props.cy} r={4.5} fill={CHART.crit} stroke="#0c1320" strokeWidth={2} />
              ) : (
                <g key={props.index} />
              )
            }
          />
          <Line
            dataKey="forecast"
            stroke={CHART.forecast}
            strokeWidth={2.25}
            strokeDasharray="6 3"
            dot={false}
            isAnimationActive={false}
            activeDot={{ r: 4, stroke: "#0c1320", strokeWidth: 2 }}
          />

          <ReferenceLine
            x={nowTs}
            stroke={CHART.now}
            strokeOpacity={0.75}
            strokeDasharray="4 4"
            label={{ value: "NOW", position: "top", fill: CHART.now, fontSize: 11, fontWeight: 700 }}
          />
          <Tooltip
            content={<ChartTooltip unit={series.unit} />}
            cursor={{ stroke: CHART.axis, strokeWidth: 1, strokeDasharray: "3 3" }}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
