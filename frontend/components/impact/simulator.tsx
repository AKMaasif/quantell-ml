"use client";

import { CalendarClock, Calculator, RotateCcw, ShieldCheck, Timer, Users, Wallet } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Button, Card, CardHeader, EmptyState, ErrorState, EstimateNote, Skeleton } from "@/components/ui/primitives";
import { StatTile } from "@/components/ui/stat";
import { RiskBadge, TechBadge } from "@/components/ui/status";
import { CHART, dayTicks } from "@/lib/chart";
import { fmtDateTime, fmtDay, fmtInt, fmtMoney, fmtNum, toMs } from "@/lib/format";
import { useAsync } from "@/lib/hooks";
import type { BusinessAssumptions, ImpactEvent, ImpactInputs, ImpactResponse } from "@/lib/types";
import { calculateImpact, getBusinessAssumptions } from "@/services/insights";

function useDebounced<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

const FIELDS: { key: keyof ImpactInputs; label: string; hint: string; suffix: (currency: string) => string; percent?: boolean }[] = [
  { key: "affected_subscribers", label: "Affected subscribers", hint: "Subscribers served by a degraded cell", suffix: () => "subscribers" },
  {
    key: "impact_per_subscriber_hour",
    label: "Impact per subscriber per hour",
    hint: "Estimated revenue / experience impact",
    suffix: (currency) => `${currency} / hour`,
  },
  { key: "degradation_hours", label: "Expected degradation duration", hint: "How long an unaddressed incident lasts", suffix: () => "hours" },
  {
    key: "intervention_effectiveness",
    label: "Early-intervention effectiveness",
    hint: "Probability that acting early prevents or reduces the impact",
    suffix: () => "%",
    percent: true,
  },
  {
    key: "sla_incident_cost",
    label: "Operational / SLA incident cost (optional)",
    hint: "Per incident; set to 0 to leave it out",
    suffix: (currency) => currency,
  },
];

function InputsPanel({
  assumptions,
  inputs,
  onChange,
  usePredicted,
  onUsePredicted,
  onReset,
  changed,
}: {
  assumptions: BusinessAssumptions;
  inputs: ImpactInputs;
  onChange: (key: keyof ImpactInputs, value: number) => void;
  usePredicted: boolean;
  onUsePredicted: (value: boolean) => void;
  onReset: () => void;
  changed: boolean;
}) {
  return (
    <Card>
      <CardHeader
        title="Business Assumptions"
        subtitle="Demo defaults from business_assumptions.json. Adjust them to your own figures."
        icon={<Calculator className="size-[18px]" aria-hidden />}
        action={
          <Button size="sm" variant="ghost" onClick={onReset} disabled={!changed}>
            <RotateCcw className="size-3.5" aria-hidden /> Reset
          </Button>
        }
      />
      <div className="space-y-5 p-5">
        {FIELDS.map((field) => {
          const limit = assumptions.limits[field.key];
          const scale = field.percent ? 100 : 1;
          const value = inputs[field.key] * scale;
          const id = `impact-${field.key}`;
          const commit = (raw: number) => {
            if (!Number.isFinite(raw)) return;
            onChange(field.key, Math.min(limit.max, Math.max(limit.min, raw / scale)));
          };
          return (
            <div key={field.key}>
              <div className="flex items-end justify-between gap-3">
                <label htmlFor={id} className="min-w-0">
                  <span className="block text-sm font-medium text-ink">{field.label}</span>
                  <span className="block text-xs text-ink-3">{field.hint}</span>
                </label>
                <div className="flex shrink-0 items-center gap-2">
                  <input
                    id={id}
                    type="number"
                    inputMode="decimal"
                    value={Number(value.toFixed(4))}
                    min={limit.min * scale}
                    max={limit.max * scale}
                    step={limit.step * scale}
                    onChange={(e) => commit(e.target.valueAsNumber)}
                    className="h-9 w-28 rounded-lg border border-line-strong bg-surface-2 px-2.5 text-right text-sm tabular-nums text-ink"
                  />
                  <span className="w-[74px] text-xs text-ink-3">{field.suffix(assumptions.currency)}</span>
                </div>
              </div>
              <input
                type="range"
                aria-label={field.label}
                value={value}
                min={limit.min * scale}
                max={limit.max * scale}
                step={limit.step * scale}
                onChange={(e) => commit(e.target.valueAsNumber)}
                className="mt-2.5 h-1.5 w-full cursor-pointer"
              />
            </div>
          );
        })}
        <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-line bg-surface-2/50 p-3">
          <input
            type="checkbox"
            checked={usePredicted}
            onChange={(e) => onUsePredicted(e.target.checked)}
            className="mt-0.5 size-4 accent-[var(--color-brand)]"
          />
          <span>
            <span className="block text-sm font-medium text-ink">Use each event&apos;s predicted duration</span>
            <span className="block text-xs leading-4 text-ink-3">
              Replace the assumed duration with the length of each risk window from the forecast.
            </span>
          </span>
        </label>
      </div>
    </Card>
  );
}

function SavingsTooltip({ active, payload, currency }: { active?: boolean; payload?: { payload: ImpactEvent }[]; currency: string }) {
  const event = payload?.[0]?.payload;
  if (!active || !event) return null;
  return (
    <div className="min-w-[220px] rounded-lg border border-line-strong bg-surface-2/95 p-3 text-[13px] shadow-xl shadow-black/50">
      <p className="font-medium text-ink">{event.cell_id}</p>
      <p className="text-xs text-ink-3">
        {fmtDateTime(event.start)} · {event.duration_hours_used} h
      </p>
      <div className="mt-2 space-y-1">
        <div className="flex justify-between gap-6">
          <span className="text-ink-2">This event</span>
          <span className="font-medium tabular-nums text-ink">{fmtMoney(event.total_avoidable, currency)}</span>
        </div>
        <div className="flex justify-between gap-6">
          <span className="text-ink-2">Cumulative</span>
          <span className="font-medium tabular-nums text-ink">{fmtMoney(event.cumulative_avoidable, currency)}</span>
        </div>
      </div>
      <p className="mt-2 border-t border-line pt-2 text-[11px] text-ink-3">Estimated, not actual financial data</p>
    </div>
  );
}

function CumulativeChart({ result }: { result: ImpactResponse }) {
  const points = useMemo(() => result.events.map((e) => ({ ...e, ts: toMs(e.start) })), [result.events]);
  const ticks = useMemo(() => (points.length ? dayTicks(points[0].ts, points[points.length - 1].ts) : []), [points]);
  return (
    <div role="img" aria-label="Estimated cumulative avoidable impact across predicted risk events">
      <ResponsiveContainer width="100%" height={260}>
        <AreaChart data={points} margin={{ top: 10, right: 16, bottom: 0, left: 8 }}>
          <defs>
            <linearGradient id="savings-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={CHART.forecast} stopOpacity={0.35} />
              <stop offset="100%" stopColor={CHART.forecast} stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke={CHART.grid} vertical={false} />
          <XAxis
            dataKey="ts"
            type="number"
            scale="time"
            domain={["dataMin", "dataMax"]}
            ticks={ticks}
            tickFormatter={(t: number) => fmtDay(t)}
            tick={{ fill: CHART.axis, fontSize: 12 }}
            tickLine={false}
            axisLine={{ stroke: CHART.grid }}
            tickMargin={8}
          />
          <YAxis
            tickFormatter={(v: number) => fmtMoney(v, "", true).trim()}
            tick={{ fill: CHART.axis, fontSize: 12 }}
            tickLine={false}
            axisLine={false}
            width={56}
          />
          <Tooltip content={<SavingsTooltip currency={result.currency} />} cursor={{ stroke: CHART.axis, strokeDasharray: "3 3" }} isAnimationActive={false} />
          <Area
            type="stepAfter"
            dataKey="cumulative_avoidable"
            stroke={CHART.forecast}
            strokeWidth={2}
            fill="url(#savings-fill)"
            isAnimationActive={false}
            dot={{ r: 3.5, fill: CHART.forecast, stroke: "#0c1320", strokeWidth: 2 }}
            activeDot={{ r: 5, stroke: "#0c1320", strokeWidth: 2 }}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function ImpactSimulator() {
  const assumptions = useAsync(getBusinessAssumptions, "assumptions");
  const [overrides, setOverrides] = useState<Partial<ImpactInputs>>({});
  const [usePredicted, setUsePredicted] = useState(false);

  const inputs = useMemo(
    () => (assumptions.data ? { ...assumptions.data.defaults, ...overrides } : null),
    [assumptions.data, overrides],
  );
  const request = useDebounced(inputs ? JSON.stringify({ ...inputs, use_predicted_durations: usePredicted }) : null, 200);
  const result = useAsync(() => calculateImpact(JSON.parse(request!)), request);
  // Keep the previous figures on screen while a new calculation is in flight.
  const shown = result.data ?? result.stale;

  if (assumptions.error) {
    return (
      <Card>
        <ErrorState error={assumptions.error} onRetry={assumptions.reload} />
      </Card>
    );
  }

  const currency = assumptions.data?.currency ?? "";
  const loading = !shown && !result.error;
  const disclaimer = assumptions.data?.disclaimer ?? "";

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-warn/30 bg-warn/[0.07] px-5 py-4">
        <h2 className="text-[15px] font-semibold tracking-wide text-ink">BUSINESS IMPACT SIMULATOR</h2>
        <p className="mt-1 text-sm text-ink-2">
          Estimate the financial value of proactive NOC intervention using configurable business assumptions.
        </p>
        <EstimateNote className="mt-2">
          {disclaimer} The forecasting model predicts KPI values only; it does not predict money.
        </EstimateNote>
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
        {assumptions.data && inputs ? (
          <InputsPanel
            assumptions={assumptions.data}
            inputs={inputs}
            onChange={(key, value) => setOverrides((o) => ({ ...o, [key]: value }))}
            usePredicted={usePredicted}
            onUsePredicted={setUsePredicted}
            onReset={() => {
              setOverrides({});
              setUsePredicted(false);
            }}
            changed={Object.keys(overrides).length > 0 || usePredicted}
          />
        ) : (
          <Skeleton className="h-[560px] w-full" />
        )}

        <div className="space-y-5">
          {result.error && !shown ? (
            <Card>
              <ErrorState error={result.error} onRetry={result.reload} />
            </Card>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 2xl:grid-cols-4">
                <StatTile
                  label="Potential avoidable impact"
                  loading={loading}
                  accent="brand"
                  icon={<Wallet className="size-4" aria-hidden />}
                  value={fmtMoney(shown?.totals.total_avoidable, currency)}
                  sub={`across ${shown?.totals.predicted_risk_events ?? 0} predicted risk events · estimated`}
                />
                <StatTile
                  label="Users potentially protected"
                  loading={loading}
                  icon={<Users className="size-4" aria-hidden />}
                  value={fmtInt(shown?.totals.users_protected)}
                  sub={`${shown?.totals.cells_at_risk ?? 0} cells at risk × subscribers × effectiveness`}
                />
                <StatTile
                  label="Degradation avoided"
                  loading={loading}
                  icon={<Timer className="size-4" aria-hidden />}
                  value={`${fmtNum(shown?.totals.hours_avoided)} h`}
                  sub="estimated degradation hours avoided"
                />
                <StatTile
                  label="Predicted risk events"
                  loading={loading}
                  icon={<CalendarClock className="size-4" aria-hidden />}
                  value={shown?.totals.predicted_risk_events ?? 0}
                  sub="from the forecast + risk rules, next 7 days"
                />
              </div>
              {result.error && (
                <p role="alert" className="rounded-lg border border-crit/40 bg-crit/10 px-3 py-2 text-[13px] text-ink">
                  The latest change could not be calculated: {result.error.message}
                </p>
              )}

              <Card>
                <CardHeader
                  title="Value of One Avoided Incident"
                  subtitle="The formulas below, applied to a single incident with the assumptions on the left."
                />
                <div className="grid gap-px bg-line/60 sm:grid-cols-2 lg:grid-cols-4">
                  {[
                    { label: "Incident exposure", value: shown?.per_event.incident_exposure, note: "subscribers × impact/hour × duration" },
                    { label: "Avoidable service impact", value: shown?.per_event.avoidable_service_impact, note: "exposure × effectiveness" },
                    { label: "Avoidable operational / SLA cost", value: shown?.per_event.avoidable_operational_cost, note: "incident cost × effectiveness" },
                    { label: "Potential avoidable impact", value: shown?.per_event.total_avoidable, note: "service + operational", strong: true },
                  ].map((item) => (
                    <div key={item.label} className="bg-surface p-4">
                      <p className="text-xs text-ink-3">{item.label}</p>
                      {loading ? (
                        <Skeleton className="mt-2 h-6 w-28" />
                      ) : (
                        <p className={`mt-1 text-lg font-semibold tabular-nums ${item.strong ? "text-brand-soft" : "text-ink"}`}>
                          {fmtMoney(item.value, currency)}
                        </p>
                      )}
                      <p className="mt-1 text-[11px] text-ink-3">{item.note}</p>
                    </div>
                  ))}
                </div>
                <div className="border-t border-line px-5 py-3">
                  <EstimateNote>{disclaimer}</EstimateNote>
                </div>
              </Card>

              <Card>
                <CardHeader
                  title="Cumulative Avoidable Impact"
                  subtitle="Running total across predicted risk events, in the order they are forecast to start."
                />
                <div className="p-4 sm:p-5">
                  {loading || !shown ? (
                    <Skeleton className="h-[260px] w-full" />
                  ) : shown.events.length < 2 ? (
                    <EmptyState
                      icon={<ShieldCheck className="size-5 text-ok" aria-hidden />}
                      title={shown.events.length === 0 ? "No predicted risk events" : "Only one predicted risk event"}
                      description="A cumulative chart is shown when the forecast contains at least two risk events."
                    />
                  ) : (
                    <>
                      <CumulativeChart result={shown} />
                      <EstimateNote className="mt-3">{disclaimer}</EstimateNote>
                    </>
                  )}
                </div>
              </Card>
            </>
          )}
        </div>
      </div>

      {shown && shown.events.length > 0 && (
        <Card>
          <CardHeader
            title="Predicted Risk Events"
            subtitle="Overlapping KPI risk windows on one cell are counted as a single event."
          />
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] border-collapse text-sm">
              <thead>
                <tr className="border-b border-line text-left text-[11px] font-medium uppercase tracking-[0.08em] text-ink-3">
                  <th className="px-4 py-3 font-medium">Cell</th>
                  <th className="px-4 py-3 font-medium">Starts</th>
                  <th className="px-4 py-3 font-medium">KPIs at risk</th>
                  <th className="px-4 py-3 font-medium">Severity</th>
                  <th className="px-4 py-3 text-right font-medium">Hours used</th>
                  <th className="px-4 py-3 text-right font-medium">Est. avoidable</th>
                </tr>
              </thead>
              <tbody>
                {shown.events.map((event) => (
                  <tr key={event.id} className="border-b border-line/70 last:border-0">
                    <td className="px-4 py-3 font-medium text-ink">
                      <span className="flex items-center gap-2">
                        {event.cell_id} <TechBadge technology={event.technology} />
                      </span>
                    </td>
                    <td className="px-4 py-3 text-ink-2">{fmtDateTime(event.start)}</td>
                    <td className="px-4 py-3 text-ink-2">{event.kpis.join(", ")}</td>
                    <td className="px-4 py-3">
                      <RiskBadge level={event.severity} />
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-ink-2">
                      {fmtNum(event.duration_hours_used)}
                      <span className="text-ink-3"> (predicted {event.predicted_duration_hours})</span>
                    </td>
                    <td className="px-4 py-3 text-right font-medium tabular-nums text-ink">{fmtMoney(event.total_avoidable, currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {assumptions.data && (
        <Card>
          <CardHeader title="How These Figures Are Calculated" subtitle="Every figure on this page comes from these formulas and the assumptions above." />
          <ol className="list-decimal space-y-1.5 px-9 py-4 text-[13px] leading-5 text-ink-2">
            {assumptions.data.formulas.map((formula) => (
              <li key={formula}>{formula}</li>
            ))}
          </ol>
        </Card>
      )}
    </div>
  );
}
