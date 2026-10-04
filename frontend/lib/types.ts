// Mirrors backend/app/schemas/models.py. Keep the two in step.

export type RiskLevel = "normal" | "warning" | "critical" | "unconfigured";
export type Severity = "medium" | "high" | "critical";

export interface Health {
  status: "ok";
  engine: "online";
  ml_engine: string;
  cells_ready: number;
  version: string;
  server_time: string;
}

export interface RiskRule {
  direction: "below" | "above";
  warning: number;
  critical: number;
  label: string;
}

export interface GeneratedFiles {
  forecast: string | null;
  ranges: string | null;
}

export interface CellSummary {
  cell_id: string;
  technology: string;
  model_status: "ready" | "no_forecast";
  last_update: string;
  data_through: string | null;
  forecast_start: string | null;
  forecast_end: string | null;
  forecast_horizon_hours: number;
  kpis: string[];
  nights_learned: number;
  history_hours: number;
  risk_level: RiskLevel;
  risk_window_count: number;
  anomalies_latest_day: number;
  anomalies_total: number;
  next_expected_day: string;
  sample_daily_file: string | null;
  generated_files: GeneratedFiles;
}

export interface KpiInfo {
  name: string;
  unit: string;
  model: string;
  rule: RiskRule | null;
  risk_level: RiskLevel;
  risk_window_count: number;
}

export interface LearningEvent {
  date: string | null;
  kpi: string;
  message: string;
}

export interface CellDetail extends CellSummary {
  kpi_details: KpiInfo[];
  learning_events: LearningEvent[];
}

export interface RiskWindow {
  id: string;
  cell_id: string;
  technology: string;
  kpi: string;
  unit: string;
  severity: "warning" | "critical";
  label: string;
  start: string;
  end: string;
  duration_hours: number;
  worst_value: number | null;
  worst_time: string;
  forecast_min: number | null;
  forecast_max: number | null;
  range_low: number | null;
  range_high: number | null;
  direction: "below" | "above";
  threshold: number | null;
  warning_hours: number;
  critical_hours: number;
  recommendation: string;
}

export interface Anomaly {
  id: string;
  cell_id: string;
  technology: string;
  kpi: string;
  unit: string;
  datetime: string;
  actual: number | null;
  expected: number | null;
  low: number | null;
  high: number | null;
  deviation: number | null;
  deviation_pct: number | null;
  direction: "above" | "below";
  severity: Severity;
  severity_score: number | null;
}

export interface AnomalyFilters {
  cells: string[];
  technologies: string[];
  kpis: string[];
  severities: Severity[];
  first_date: string | null;
  last_date: string | null;
}

export interface AnomalyList {
  total: number;
  anomalies: Anomaly[];
  filters: AnomalyFilters;
}

export interface AnomalyQuery {
  cell?: string;
  technology?: string;
  kpi?: string;
  severity?: Severity | "";
  date_from?: string;
  date_to?: string;
}

export interface HistoryPoint {
  t: string;
  actual: number | null;
  expected: number | null;
  low: number | null;
  high: number | null;
  anomaly: boolean;
}

export interface ForecastPoint {
  t: string;
  forecast: number | null;
  low: number | null;
  high: number | null;
  status: RiskLevel;
}

export interface SeriesStats {
  latest_actual: number | null;
  latest_actual_time: string | null;
  forecast_min: number | null;
  forecast_min_time: string | null;
  forecast_max: number | null;
  forecast_max_time: string | null;
  forecast_avg: number | null;
  risk_level: RiskLevel;
}

export interface ForecastSeries {
  cell_id: string;
  technology: string;
  kpi: string;
  unit: string;
  model: string;
  now: string;
  data_through: string;
  last_update: string;
  forecast_horizon_hours: number;
  rule: RiskRule | null;
  stats: SeriesStats;
  history: HistoryPoint[];
  forecast: ForecastPoint[];
  risk_windows: RiskWindow[];
  anomalies: Anomaly[];
  generated_files: GeneratedFiles;
}

export interface ValidationIssue {
  code: string;
  message: string;
}

export interface ValidationSummary {
  filename: string;
  cell_id: string;
  valid: boolean;
  status: "new" | "duplicate" | "gap" | "invalid";
  rows: number;
  date: string | null;
  first_timestamp: string | null;
  last_timestamp: string | null;
  expected_kpis: string[];
  columns_found: string[];
  missing_columns: string[];
  extra_columns: string[];
  missing_hours: number[];
  empty_values: number;
  next_expected_day: string;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
}

export interface PredictResponse {
  cell_id: string;
  technology: string;
  status: "updated" | "unchanged";
  message: string;
  forecast_horizon_hours: number;
  forecast_start: string | null;
  forecast_end: string | null;
  kpis: string[];
  forecast: Record<string, string | number | null>[];
  low: Record<string, string | number | null>[];
  high: Record<string, string | number | null>[];
  anomalies: Anomaly[];
  generated_files: GeneratedFiles;
  validation: ValidationSummary;
}

export interface ImpactInputs {
  affected_subscribers: number;
  impact_per_subscriber_hour: number;
  degradation_hours: number;
  intervention_effectiveness: number;
  sla_incident_cost: number;
}

export interface ImpactRequest extends ImpactInputs {
  use_predicted_durations: boolean;
}

export interface ImpactEventValue {
  incident_exposure: number;
  avoidable_service_impact: number;
  avoidable_operational_cost: number;
  total_avoidable: number;
  users_protected: number;
  hours_avoided: number;
}

export interface ImpactEvent {
  id: string;
  cell_id: string;
  technology: string;
  kpis: string[];
  severity: "warning" | "critical";
  start: string;
  end: string;
  predicted_duration_hours: number;
  duration_hours_used: number;
  incident_exposure: number;
  total_avoidable: number;
  cumulative_avoidable: number;
}

export interface ImpactResponse {
  currency: string;
  locale: string;
  estimated: true;
  disclaimer: string;
  formulas: string[];
  inputs: ImpactInputs;
  use_predicted_durations: boolean;
  per_event: ImpactEventValue;
  totals: {
    predicted_risk_events: number;
    cells_at_risk: number;
    incident_exposure: number;
    total_avoidable: number;
    users_protected: number;
    hours_avoided: number;
  };
  events: ImpactEvent[];
}

export interface BusinessAssumptions {
  currency: string;
  locale: string;
  disclaimer: string;
  defaults: ImpactInputs;
  limits: Record<keyof ImpactInputs, { min: number; max: number; step: number }>;
  formulas: string[];
}

export interface AttentionRow extends RiskWindow {
  priority: number;
  latest_actual: number | null;
  latest_expected: number | null;
  window_count: number;
  action: string;
}

export interface Dashboard {
  generated_at: string;
  forecast_start: string | null;
  forecast_end: string | null;
  last_model_update: string | null;
  summary: {
    network_health_pct: number | null;
    health_basis: string;
    cells_monitored: number;
    cells_at_risk: number;
    active_anomalies: number;
    anomalies_last_7_days: number;
    risk_windows: number;
    risk_events: number;
    kpis_without_threshold: number;
    potential_savings: { value: number; currency: string; locale: string; estimated: true; disclaimer: string };
  };
  risk_forecast: { date: string; warning_hours: number; critical_hours: number; cells_at_risk: number }[];
  attention: AttentionRow[];
  recent_anomalies: Anomaly[];
  health_by_technology: {
    technology: string;
    cells: number;
    cells_at_risk: number;
    health_pct: number | null;
    anomalies_latest_day: number;
  }[];
  cells: CellSummary[];
}
