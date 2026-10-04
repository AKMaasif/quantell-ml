"use client";

import { Cpu, Download, History } from "lucide-react";
import Link from "next/link";
import { useAppData } from "@/components/layout/app-data";
import { buttonClass, Card, CardHeader, EmptyState, ErrorState, Skeleton } from "@/components/ui/primitives";
import { RiskBadge, TechBadge } from "@/components/ui/status";
import { fileUrl } from "@/lib/api";
import { fmtDateTime, fmtDay } from "@/lib/format";
import { useAsync } from "@/lib/hooks";
import { getCellDetail } from "@/services/cells";

const th = "px-4 py-3 text-left text-[11px] font-medium uppercase tracking-[0.08em] text-ink-3";
const td = "px-4 py-3.5 align-top text-sm text-ink-2";

export function ModelStatus() {
  const { cells, cellsError, refresh } = useAppData();
  return (
    <Card>
      <CardHeader
        title="Model Status"
        subtitle="Trained cells discovered in the model store. Each cell has its own models, one per KPI."
        icon={<Cpu className="size-[18px]" aria-hidden />}
      />
      {cellsError ? (
        <ErrorState error={cellsError} onRetry={refresh} />
      ) : !cells ? (
        <div className="space-y-2 p-5">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      ) : cells.length === 0 ? (
        <EmptyState
          title="No trained cells yet"
          description={
            <>
              Train a cell once on its history: <code className="font-mono text-ink-2">python scripts/setup_cells.py --cell Sector_1_4G --history history.csv</code>
            </>
          }
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[880px] border-collapse">
            <thead>
              <tr className="border-b border-line">
                <th className={th}>Cell</th>
                <th className={th}>Technology</th>
                <th className={th}>Model status</th>
                <th className={th}>Last update</th>
                <th className={th}>KPIs</th>
                <th className={th}>Forecast horizon</th>
                <th className={th}>Downloads</th>
              </tr>
            </thead>
            <tbody>
              {cells.map((cell) => (
                <tr key={cell.cell_id} className="border-b border-line/70 last:border-0 hover:bg-surface-2/40">
                  <td className={td}>
                    <Link href={`/predictions?cell=${encodeURIComponent(cell.cell_id)}`} className="font-medium text-ink hover:text-brand-soft">
                      {cell.cell_id}
                    </Link>
                    <p className="mt-0.5 text-xs text-ink-3">
                      {cell.nights_learned} nights learned · {Math.round(cell.history_hours / 24)} days of history
                    </p>
                  </td>
                  <td className={td}>
                    <TechBadge technology={cell.technology} />
                  </td>
                  <td className={td}>
                    {cell.model_status === "ready" ? (
                      <RiskBadge level="normal" label="Trained" />
                    ) : (
                      <RiskBadge level="unconfigured" label="No forecast" />
                    )}
                  </td>
                  <td className={td}>
                    {fmtDateTime(cell.last_update)}
                    <p className="mt-0.5 text-xs text-ink-3">data through {fmtDateTime(cell.data_through)}</p>
                  </td>
                  <td className={td}>
                    <span className="font-medium text-ink">{cell.kpis.length}</span>
                    <p className="mt-0.5 max-w-[260px] text-xs leading-4 text-ink-3" title={cell.kpis.join(", ")}>
                      {cell.kpis.join(", ")}
                    </p>
                  </td>
                  <td className={td}>
                    <span className="font-medium text-ink">{cell.forecast_horizon_hours} h</span>
                    <p className="mt-0.5 text-xs text-ink-3">
                      {fmtDay(cell.forecast_start)} – {fmtDay(cell.forecast_end)}
                    </p>
                  </td>
                  <td className={td}>
                    <div className="flex flex-wrap gap-1.5">
                      {(["forecast", "ranges"] as const).map((kind) =>
                        cell.generated_files[kind] ? (
                          <a key={kind} href={fileUrl(cell.generated_files[kind]!)} download className={buttonClass("secondary", "sm")}>
                            <Download className="size-3.5" aria-hidden />
                            {kind === "forecast" ? "Forecast" : "Ranges"}
                          </a>
                        ) : null,
                      )}
                      {!cell.generated_files.forecast && !cell.generated_files.ranges && (
                        <span className="text-xs text-ink-3">Available after a forecast run</span>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/** What the algorithm decided by itself (retrains, bias correction, new normals) - straight from the model. */
export function LearningLog() {
  const { cells } = useAppData();
  const ids = cells?.map((c) => c.cell_id) ?? null;
  const version = cells?.map((c) => c.last_update).join("|");
  const details = useAsync(() => Promise.all(ids!.map(getCellDetail)), ids ? `learning|${ids.join(",")}|${version}` : null);

  const events = (details.data ?? [])
    .flatMap((d) => d.learning_events.map((e) => ({ ...e, cell_id: d.cell_id })))
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""))
    .slice(0, 12);

  return (
    <Card>
      <CardHeader
        title="Model Self-Learning Log"
        subtitle="Decisions the forecasting algorithm made on its own after nightly updates."
        icon={<History className="size-[18px]" aria-hidden />}
      />
      {details.error ? (
        <ErrorState error={details.error} onRetry={details.reload} />
      ) : details.loading || !cells ? (
        <div className="space-y-2 p-5">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-9 w-full" />
          ))}
        </div>
      ) : events.length === 0 ? (
        <EmptyState title="No self-learning events yet" description="Events appear after the model has compared a few nights of forecasts with real data." />
      ) : (
        <ul className="divide-y divide-line/70">
          {events.map((event, i) => (
            <li key={i} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-5 py-3 text-[13px]">
              <span className="w-24 shrink-0 text-ink-3">{fmtDay(event.date)}</span>
              <span className="font-medium text-ink">{event.cell_id}</span>
              <span className="text-ink-2">{event.kpi}</span>
              <span className="min-w-0 flex-1 text-ink-3">{event.message}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
