"use client";

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CHART } from "@/lib/chart";
import { fmtDay } from "@/lib/format";
import type { Dashboard } from "@/lib/types";

type Day = Dashboard["risk_forecast"][number];

function RiskTooltip({ active, payload }: { active?: boolean; payload?: { payload: Day }[] }) {
  const day = payload?.[0]?.payload;
  if (!active || !day) return null;
  const rows = [
    { label: "Critical KPI-hours", value: day.critical_hours, color: CHART.crit },
    { label: "Warning KPI-hours", value: day.warning_hours, color: CHART.warn },
  ];
  return (
    <div className="min-w-[200px] rounded-lg border border-line-strong bg-surface-2/95 p-3 text-[13px] shadow-xl shadow-black/50">
      <p className="mb-2 font-medium text-ink">{fmtDay(`${day.date}T00:00:00`)}</p>
      {rows.map((row) => (
        <div key={row.label} className="flex items-center justify-between gap-6 py-0.5">
          <span className="flex items-center gap-2 text-ink-2">
            <span className="size-2.5 rounded-sm" style={{ background: row.color }} />
            {row.label}
          </span>
          <span className="font-medium tabular-nums text-ink">{row.value}</span>
        </div>
      ))}
      <div className="mt-2 flex justify-between gap-6 border-t border-line pt-2">
        <span className="text-ink-2">Cells at risk</span>
        <span className="font-medium tabular-nums text-ink">{day.cells_at_risk}</span>
      </div>
    </div>
  );
}

/** Forecast KPI-hours outside their thresholds, per day, for the next seven days. */
export function RiskForecastChart({ days }: { days: Day[] }) {
  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-ink-2">
        <span className="flex items-center gap-2">
          <span className="size-2.5 rounded-sm" style={{ background: CHART.crit }} /> Critical KPI-hours
        </span>
        <span className="flex items-center gap-2">
          <span className="size-2.5 rounded-sm" style={{ background: CHART.warn }} /> Warning KPI-hours
        </span>
      </div>
      <div role="img" aria-label="Forecast KPI-hours at warning or critical level for each of the next seven days">
        <ResponsiveContainer width="100%" height={250}>
          <BarChart data={days} margin={{ top: 8, right: 8, bottom: 0, left: -12 }} barCategoryGap="28%">
            <CartesianGrid stroke={CHART.grid} vertical={false} />
            <XAxis
              dataKey="date"
              tickFormatter={(d: string) => fmtDay(`${d}T00:00:00`)}
              tick={{ fill: CHART.axis, fontSize: 12 }}
              tickLine={false}
              axisLine={{ stroke: CHART.grid }}
              tickMargin={8}
            />
            <YAxis allowDecimals={false} tick={{ fill: CHART.axis, fontSize: 12 }} tickLine={false} axisLine={false} />
            <Tooltip content={<RiskTooltip />} cursor={{ fill: "rgb(255 255 255 / 0.04)" }} isAnimationActive={false} />
            <Bar dataKey="warning_hours" stackId="risk" fill={CHART.warn} stroke="#0c1320" strokeWidth={2} maxBarSize={56} isAnimationActive={false} />
            <Bar
              dataKey="critical_hours"
              stackId="risk"
              fill={CHART.crit}
              stroke="#0c1320"
              strokeWidth={2}
              radius={[4, 4, 0, 0]}
              maxBarSize={56}
              isAnimationActive={false}
            />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
