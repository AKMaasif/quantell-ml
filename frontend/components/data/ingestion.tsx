"use client";

import clsx from "clsx";
import { ArrowRight, Check, CircleAlert, CircleCheck, CloudUpload, Download, FileSpreadsheet, LoaderCircle, TriangleAlert, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { useAppData } from "@/components/layout/app-data";
import { Button, buttonClass, Card, CardHeader, Select } from "@/components/ui/primitives";
import { SeverityBadge } from "@/components/ui/status";
import { useToast } from "@/components/ui/toast";
import { DEMO_MODE, fileUrl, type ApiError } from "@/lib/api";
import { fmtDateTime, fmtDay, fmtNum } from "@/lib/format";
import { toApiError } from "@/lib/hooks";
import type { PredictResponse, ValidationSummary } from "@/lib/types";
import { runForecast, validateDailyFile } from "@/services/predictions";

const STAGES = [
  "Uploading data",
  "Validating 24 hourly observations",
  "Updating forecasting model",
  "Generating 168-hour forecast",
  "Detecting anomalies",
  "Forecast ready",
] as const;
const REDIRECT_SECONDS = 4;

type Phase = "idle" | "validating" | "validated" | "running" | "done";

function explorerHref(result: PredictResponse) {
  const kpi = result.anomalies[0]?.kpi;
  return `/predictions?cell=${encodeURIComponent(result.cell_id)}${kpi ? `&kpi=${encodeURIComponent(kpi)}` : ""}`;
}

function Issue({ tone, code, message }: { tone: "error" | "warning"; code: string; message: string }) {
  const Icon = tone === "error" ? CircleAlert : TriangleAlert;
  return (
    <li
      className={clsx(
        "flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-[13px] leading-5",
        tone === "error" ? "border-crit/40 bg-crit/10" : "border-warn/35 bg-warn/8",
      )}
    >
      <Icon className={clsx("mt-0.5 size-4 shrink-0", tone === "error" ? "text-crit" : "text-warn")} aria-hidden />
      <span className="min-w-0 text-ink">
        {message} <span className="font-mono text-[11px] text-ink-3">{code}</span>
      </span>
    </li>
  );
}

function ValidationPanel({ summary }: { summary: ValidationSummary }) {
  const checks = [
    { ok: summary.rows === 24 && summary.missing_hours.length === 0, label: `${summary.rows} hourly rows`, hint: "24 expected" },
    { ok: Boolean(summary.date), label: summary.date ? fmtDay(`${summary.date}T00:00:00`) : "Date not readable", hint: "DateTime column" },
    {
      ok: summary.missing_columns.length === 0,
      label: `${summary.expected_kpis.length - summary.missing_columns.length} of ${summary.expected_kpis.length} KPI columns`,
      hint: "match the cell's model",
    },
  ];
  return (
    <div className="animate-rise space-y-3">
      <div className="flex items-center gap-2">
        {summary.valid ? <CircleCheck className="size-5 text-ok" aria-hidden /> : <CircleAlert className="size-5 text-crit" aria-hidden />}
        <p className="text-sm font-semibold text-ink">
          {summary.valid
            ? summary.status === "duplicate"
              ? "File is valid — this day was already ingested"
              : "File is valid and ready to forecast"
            : "This file cannot be used yet"}
        </p>
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        {checks.map((check) => (
          <div key={check.hint} className="rounded-lg border border-line bg-surface-2/60 px-3 py-2.5">
            <p className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
              {check.ok ? <Check className="size-4 text-ok" aria-hidden /> : <X className="size-4 text-crit" aria-hidden />}
              {check.label}
            </p>
            <p className="mt-0.5 pl-[22px] text-xs text-ink-3">{check.hint}</p>
          </div>
        ))}
      </div>
      {(summary.errors.length > 0 || summary.warnings.length > 0) && (
        <ul className="space-y-2">
          {summary.errors.map((e, i) => (
            <Issue key={`e${i}`} tone="error" code={e.code} message={e.message} />
          ))}
          {summary.warnings.map((w, i) => (
            <Issue key={`w${i}`} tone="warning" code={w.code} message={w.message} />
          ))}
        </ul>
      )}
    </div>
  );
}

function Progress({ stage }: { stage: number }) {
  return (
    <ol className="animate-rise space-y-2.5" aria-label="Forecast progress">
      {STAGES.map((label, i) => {
        const done = i < stage || stage === STAGES.length - 1;
        const active = i === stage && !done;
        return (
          <li key={label} className="flex items-center gap-3 text-sm">
            <span
              className={clsx(
                "flex size-6 shrink-0 items-center justify-center rounded-full border",
                done ? "border-ok/50 bg-ok/15 text-ok" : active ? "border-brand/60 bg-brand/15 text-brand" : "border-line-strong text-ink-3",
              )}
            >
              {done ? (
                <Check className="size-3.5" aria-hidden />
              ) : active ? (
                <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
              ) : (
                <span className="size-1.5 rounded-full bg-current" />
              )}
            </span>
            <span className={clsx(done ? "text-ink-2" : active ? "font-medium text-ink" : "text-ink-3")}>{label}</span>
          </li>
        );
      })}
    </ol>
  );
}

export function DailyIngestion() {
  const router = useRouter();
  const toast = useToast();
  const { cells, refresh } = useAppData();
  const inputRef = useRef<HTMLInputElement>(null);

  const [selectedCell, setSelectedCell] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [validation, setValidation] = useState<ValidationSummary | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [result, setResult] = useState<PredictResponse | null>(null);
  const [stage, setStage] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);

  const cellId = selectedCell || cells?.[0]?.cell_id || "";
  const cell = cells?.find((c) => c.cell_id === cellId);
  const busy = phase === "validating" || phase === "running";

  // The staged checklist only advances while the real request is in flight, and it stops
  // one step short: "Forecast ready" is shown only when the backend has actually answered.
  useEffect(() => {
    if (phase !== "running") return;
    const timer = setInterval(() => setStage((s) => Math.min(s + 1, STAGES.length - 2)), 650);
    return () => clearInterval(timer);
  }, [phase]);

  useEffect(() => {
    if (countdown === null || !result) return;
    if (countdown <= 0) {
      router.push(explorerHref(result));
      return;
    }
    const timer = setTimeout(() => setCountdown((c) => (c === null ? null : c - 1)), 1000);
    return () => clearTimeout(timer);
  }, [countdown, result, router]);

  function reset(keepFile = false) {
    if (!keepFile) setFile(null);
    setPhase("idle");
    setValidation(null);
    setError(null);
    setResult(null);
    setCountdown(null);
    setStage(0);
    if (!keepFile && inputRef.current) inputRef.current.value = "";
  }

  async function check(next: File, forCell: string) {
    reset(true);
    setFile(next);
    if (!forCell) return;
    setPhase("validating");
    try {
      setValidation(await validateDailyFile(forCell, next));
      setPhase("validated");
    } catch (e) {
      setError(toApiError(e));
      setPhase("idle");
    }
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    const dropped = event.dataTransfer.files?.[0];
    if (dropped && !busy) void check(dropped, cellId);
  }

  async function run() {
    if (!file || !cellId) return;
    setError(null);
    setStage(0);
    setPhase("running");
    try {
      const response = await runForecast(cellId, file);
      setStage(STAGES.length - 1);
      setResult(response);
      setPhase("done");
      refresh();
      const count = response.anomalies.length;
      toast({
        tone: response.status === "unchanged" ? "info" : count ? "warning" : "success",
        title: response.status === "unchanged" ? "No new data" : count ? "Forecast generated" : "Forecast ready",
        description: response.message,
      });
      setCountdown(REDIRECT_SECONDS);
    } catch (e) {
      const apiError = toApiError(e);
      const details = apiError.details as ValidationSummary | null;
      if (details && Array.isArray(details.errors)) setValidation(details);
      setError(apiError);
      setPhase(details ? "validated" : "idle");
      toast({ tone: "error", title: "Forecast failed", description: apiError.message });
    }
  }

  return (
    <Card>
      <CardHeader
        title="Daily KPI Ingestion"
        subtitle="Upload a cell's real 24 hours. The model learns from them and forecasts the next 7 days."
        icon={<CloudUpload className="size-[18px]" aria-hidden />}
      />
      <div className="grid gap-6 p-4 sm:p-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <Select
              label="1 · Cell"
              className="w-full sm:w-64"
              value={cellId}
              disabled={!cells || busy}
              onChange={(e) => {
                setSelectedCell(e.target.value);
                if (file) void check(file, e.target.value);
              }}
            >
              {(cells ?? []).map((c) => (
                <option key={c.cell_id} value={c.cell_id}>
                  {c.cell_id}
                </option>
              ))}
            </Select>
            {cell && (
              <p className="pb-2.5 text-[13px] text-ink-3">
                Next expected day: <span className="font-medium text-ink-2">{fmtDay(`${cell.next_expected_day}T00:00:00`)}</span>
                {cell.sample_daily_file && !DEMO_MODE && (
                  <>
                    {" · "}
                    <a href={fileUrl(cell.sample_daily_file)} download className="font-medium text-brand-soft hover:underline">
                      Download sample CSV
                    </a>
                  </>
                )}
              </p>
            )}
          </div>

          <div>
            <p className="mb-1.5 text-[11px] font-medium uppercase tracking-[0.08em] text-ink-3">2 · Today&apos;s 24-hour KPI file</p>
            <div
              role="button"
              tabIndex={0}
              aria-label="Upload a daily KPI CSV file"
              aria-disabled={busy}
              onClick={() => !busy && inputRef.current?.click()}
              onKeyDown={(e) => {
                if ((e.key === "Enter" || e.key === " ") && !busy) {
                  e.preventDefault();
                  inputRef.current?.click();
                }
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              className={clsx(
                "flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-9 text-center transition-colors",
                dragging ? "border-brand bg-brand/10" : "border-line-strong bg-surface-2/40 hover:border-ink-3 hover:bg-surface-2/70",
                busy && "cursor-not-allowed opacity-60",
              )}
            >
              <input
                ref={inputRef}
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => {
                  const chosen = e.target.files?.[0];
                  if (chosen) void check(chosen, cellId);
                }}
              />
              {file ? (
                <>
                  <FileSpreadsheet className="size-8 text-data" aria-hidden />
                  <p className="mt-2 max-w-full truncate text-sm font-medium text-ink">{file.name}</p>
                  <p className="mt-0.5 text-xs text-ink-3">{(file.size / 1024).toFixed(1)} KB · click or drop to replace</p>
                </>
              ) : (
                <>
                  <CloudUpload className="size-8 text-ink-3" aria-hidden />
                  <p className="mt-2 text-sm font-medium text-ink">Drop the CSV here, or click to browse</p>
                  <p className="mt-0.5 text-xs text-ink-3">24 hourly rows · first column DateTime (e.g. 10/1/2026 0:00) · then the cell&apos;s KPI columns</p>
                </>
              )}
            </div>
          </div>

          {phase === "validating" && (
            <p className="flex items-center gap-2 text-sm text-ink-2">
              <LoaderCircle className="size-4 animate-spin" aria-hidden /> Checking file structure…
            </p>
          )}
          {validation && phase !== "running" && phase !== "done" && <ValidationPanel summary={validation} />}
          {error && !validation && (
            <ul>
              <Issue tone="error" code={error.code} message={error.message} />
            </ul>
          )}
          {error && validation?.valid && (
            <ul>
              <Issue tone="error" code={error.code} message={error.message} />
            </ul>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" onClick={run} loading={phase === "running"} disabled={!validation?.valid || busy || phase === "done"}>
              {phase === "running" ? "Running AI forecast…" : "Run AI Forecast"}
            </Button>
            {file && !busy && (
              <Button variant="ghost" onClick={() => reset()}>
                Clear
              </Button>
            )}
            {DEMO_MODE && <span className="text-xs text-warn">Demo mode: the ML backend is not called.</span>}
          </div>
        </div>

        <div className="rounded-xl border border-line bg-surface-2/40 p-4 sm:p-5">
          {phase === "running" || phase === "done" ? (
            <div className="space-y-5">
              <Progress stage={stage} />
              {result && (
                <div className="animate-rise space-y-4 border-t border-line pt-4">
                  <div>
                    <p className="text-sm font-semibold text-ink">{result.message}</p>
                    <p className="mt-1 text-[13px] text-ink-3">
                      {result.cell_id} · {result.kpis.length} KPIs · {fmtDay(result.forecast_start)} to {fmtDay(result.forecast_end)}
                    </p>
                  </div>
                  {result.anomalies.length > 0 && (
                    <ul className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                      {result.anomalies.map((a) => (
                        <li key={a.id} className="flex items-center justify-between gap-3 rounded-lg bg-surface-2 px-3 py-2 text-[13px]">
                          <span className="min-w-0 truncate text-ink-2">
                            <span className="font-medium text-ink">{a.kpi}</span> · {fmtDateTime(a.datetime)} · actual {fmtNum(a.actual, a.unit)} vs{" "}
                            {fmtNum(a.expected, a.unit)}
                          </span>
                          <SeverityBadge severity={a.severity} />
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Link href={explorerHref(result)} className={buttonClass("primary", "sm")}>
                      Open Prediction Explorer <ArrowRight className="size-3.5" aria-hidden />
                    </Link>
                    {(["forecast", "ranges"] as const).map((kind) =>
                      result.generated_files[kind] ? (
                        <a key={kind} href={fileUrl(result.generated_files[kind]!)} download className={buttonClass("secondary", "sm")}>
                          <Download className="size-3.5" aria-hidden />
                          {kind === "forecast" ? "Forecast CSV" : "Ranges CSV"}
                        </a>
                      ) : null,
                    )}
                  </div>
                  {countdown !== null && (
                    <p className="text-xs text-ink-3">
                      Opening the Prediction Explorer in {countdown}s…{" "}
                      <button type="button" className="font-medium text-ink-2 underline" onClick={() => setCountdown(null)}>
                        Stay here
                      </button>
                    </p>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div>
              <p className="text-sm font-semibold text-ink">What happens when you run a forecast</p>
              <ol className="mt-3 space-y-2.5 text-[13px] leading-5 text-ink-2">
                {[
                  "The file is validated: DateTime format, 24 hours, and the cell's KPI columns.",
                  "The cell's model compares its earlier forecast with these real values and flags abnormal hours.",
                  "The model learns from the new day (it re-trains itself weekly and keeps the better model).",
                  "A new 168-hour forecast with a likely range is generated for every KPI.",
                  "Forecast and range CSVs are saved and offered for download.",
                ].map((text, i) => (
                  <li key={i} className="flex gap-3">
                    <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-surface-3 text-[11px] font-semibold text-ink-2">
                      {i + 1}
                    </span>
                    {text}
                  </li>
                ))}
              </ol>
              <p className="mt-4 rounded-lg border border-line bg-surface-2/70 px-3 py-2.5 font-mono text-[11.5px] leading-5 text-ink-3">
                DateTime,{cell?.kpis.slice(0, 2).join(",") ?? "KPI1,KPI2"},…
                <br />
                10/1/2026 0:00,…
                <br />
                10/1/2026 1:00,…
              </p>
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
