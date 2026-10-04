// DEMO MODE ONLY (NEXT_PUBLIC_DEMO_MODE=true).
// Serves the sample fixtures in data/demo/ so the UI can be shown without a backend.
// Nothing in here runs when demo mode is off, and it is never used as a fallback for a
// failed API request. The fixtures are snapshots of real API responses
// (backend/scripts/export_demo_fixtures.py), not hand-written numbers.
import type {
  AnomalyList,
  AnomalyQuery,
  BusinessAssumptions,
  CellDetail,
  CellSummary,
  Dashboard,
  ForecastSeries,
  Health,
  ImpactEventValue,
  ImpactInputs,
  ImpactRequest,
  ImpactResponse,
  PredictResponse,
  ValidationSummary,
} from "@/lib/types";
import { ApiError } from "@/lib/api";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function fixture<T>(loader: () => Promise<{ default: unknown }>, delay = 250): Promise<T> {
  const [module] = await Promise.all([loader(), wait(delay)]);
  return module.default as T;
}

const unknownCell = (cellId: string) => new ApiError("unknown_cell", `Unknown cell '${cellId}' (demo data).`, 404);

export const demoHealth = () => fixture<Health>(() => import("@/data/demo/health.json"));

export const demoCells = async () =>
  (await fixture<{ cells: CellSummary[] }>(() => import("@/data/demo/cells.json"))).cells;

export async function demoCellDetail(cellId: string): Promise<CellDetail> {
  const all = await fixture<Record<string, CellDetail>>(() => import("@/data/demo/cell-details.json"));
  if (!all[cellId]) throw unknownCell(cellId);
  return all[cellId];
}

export async function demoForecast(cellId: string, kpi: string): Promise<ForecastSeries> {
  const all = await fixture<Record<string, ForecastSeries>>(() => import("@/data/demo/forecasts.json"), 400);
  const series = all[`${cellId}|${kpi}`];
  if (!series) throw new ApiError("unknown_kpi", `No demo forecast for ${cellId} / ${kpi}.`, 404);
  return series;
}

export const demoDashboard = () => fixture<Dashboard>(() => import("@/data/demo/dashboard.json"), 350);

export async function demoAnomalies(query: AnomalyQuery): Promise<AnomalyList> {
  const all = await fixture<AnomalyList>(() => import("@/data/demo/anomalies.json"));
  const rows = all.anomalies.filter(
    (a) =>
      (!query.cell || a.cell_id === query.cell) &&
      (!query.technology || a.technology === query.technology) &&
      (!query.kpi || a.kpi === query.kpi) &&
      (!query.severity || a.severity === query.severity) &&
      (!query.date_from || a.datetime.slice(0, 10) >= query.date_from) &&
      (!query.date_to || a.datetime.slice(0, 10) <= query.date_to),
  );
  return { ...all, total: rows.length, anomalies: rows };
}

export const demoAssumptions = () =>
  fixture<BusinessAssumptions>(() => import("@/data/demo/business-assumptions.json"));

// Same documented formulas as backend/app/services/impact.py, applied to the fixture's risk events.
function eventValue(inputs: ImpactInputs, hours: number): ImpactEventValue {
  const exposure = inputs.affected_subscribers * inputs.impact_per_subscriber_hour * hours;
  const service = exposure * inputs.intervention_effectiveness;
  const operational = inputs.sla_incident_cost * inputs.intervention_effectiveness;
  return {
    incident_exposure: exposure,
    avoidable_service_impact: service,
    avoidable_operational_cost: operational,
    total_avoidable: service + operational,
    users_protected: Math.round(inputs.affected_subscribers * inputs.intervention_effectiveness),
    hours_avoided: hours * inputs.intervention_effectiveness,
  };
}

export async function demoImpact(request: ImpactRequest): Promise<ImpactResponse> {
  const base = await fixture<ImpactResponse>(() => import("@/data/demo/impact.json"), 120);
  const { use_predicted_durations, ...inputs } = request;
  const perEvent = eventValue(inputs, inputs.degradation_hours);
  let cumulative = 0;
  let exposure = 0;
  let hoursAvoided = 0;
  const events = base.events.map((event) => {
    const hours = use_predicted_durations ? event.predicted_duration_hours : inputs.degradation_hours;
    const value = eventValue(inputs, hours);
    cumulative += value.total_avoidable;
    exposure += value.incident_exposure;
    hoursAvoided += value.hours_avoided;
    return {
      ...event,
      duration_hours_used: hours,
      incident_exposure: value.incident_exposure,
      total_avoidable: value.total_avoidable,
      cumulative_avoidable: cumulative,
    };
  });
  return {
    ...base,
    inputs,
    use_predicted_durations,
    per_event: perEvent,
    totals: {
      ...base.totals,
      incident_exposure: exposure,
      total_avoidable: cumulative,
      users_protected: perEvent.users_protected * base.totals.cells_at_risk,
      hours_avoided: hoursAvoided,
    },
    events,
  };
}

export async function demoValidate(cellId: string, file: File): Promise<ValidationSummary> {
  const cell = (await demoCells()).find((c) => c.cell_id === cellId);
  if (!cell) throw unknownCell(cellId);
  return {
    filename: file.name,
    cell_id: cellId,
    valid: true,
    status: "new",
    rows: 24,
    date: cell.next_expected_day,
    first_timestamp: `${cell.next_expected_day}T00:00:00`,
    last_timestamp: `${cell.next_expected_day}T23:00:00`,
    expected_kpis: cell.kpis,
    columns_found: ["DateTime", ...cell.kpis],
    missing_columns: [],
    extra_columns: [],
    missing_hours: [],
    empty_values: 0,
    next_expected_day: cell.next_expected_day,
    errors: [],
    warnings: [
      { code: "demo_mode", message: "Demo mode: the file was not inspected or sent to the ML backend." },
    ],
  };
}

export async function demoPredict(cellId: string, file: File): Promise<PredictResponse> {
  const [cell, validation, anomalies] = await Promise.all([
    demoCells().then((cells) => cells.find((c) => c.cell_id === cellId)),
    demoValidate(cellId, file),
    demoAnomalies({ cell: cellId }),
    wait(1800),
  ]);
  if (!cell) throw unknownCell(cellId);
  return {
    cell_id: cellId,
    technology: cell.technology,
    status: "unchanged",
    message: "Demo mode: showing the sample forecast. Connect the backend to run the real model.",
    forecast_horizon_hours: cell.forecast_horizon_hours,
    forecast_start: cell.forecast_start,
    forecast_end: cell.forecast_end,
    kpis: cell.kpis,
    forecast: [],
    low: [],
    high: [],
    anomalies: anomalies.anomalies.filter((a) => a.datetime.slice(0, 10) === cell.data_through?.slice(0, 10)),
    generated_files: { forecast: null, ranges: null },
    validation,
  };
}
