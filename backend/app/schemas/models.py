"""Pydantic response / request models. These are the contract the frontend types mirror."""
from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

RiskLevel = Literal["normal", "warning", "critical", "unconfigured"]
Severity = Literal["medium", "high", "critical"]


class Health(BaseModel):
    status: Literal["ok"]
    engine: Literal["online"]
    ml_engine: str
    cells_ready: int
    version: str
    server_time: str


class RiskRule(BaseModel):
    direction: Literal["below", "above"]
    warning: float
    critical: float
    label: str


class GeneratedFiles(BaseModel):
    forecast: str | None = None
    ranges: str | None = None


class CellSummary(BaseModel):
    cell_id: str
    technology: str
    model_status: Literal["ready", "no_forecast"]
    last_update: str
    data_through: str | None
    forecast_start: str | None
    forecast_end: str | None
    forecast_horizon_hours: int
    kpis: list[str]
    nights_learned: int
    history_hours: int
    risk_level: RiskLevel
    risk_window_count: int
    anomalies_latest_day: int
    anomalies_total: int
    next_expected_day: str
    sample_daily_file: str | None
    generated_files: GeneratedFiles


class KpiInfo(BaseModel):
    name: str
    unit: str
    model: str
    rule: RiskRule | None
    risk_level: RiskLevel
    risk_window_count: int


class LearningEvent(BaseModel):
    date: str | None
    kpi: str
    message: str


class CellDetail(CellSummary):
    kpi_details: list[KpiInfo]
    learning_events: list[LearningEvent]


class CellList(BaseModel):
    cells: list[CellSummary]


class KpiList(BaseModel):
    cell_id: str
    technology: str
    kpis: list[KpiInfo]


class RiskWindow(BaseModel):
    id: str
    cell_id: str
    technology: str
    kpi: str
    unit: str
    severity: Literal["warning", "critical"]
    label: str
    start: str
    end: str
    duration_hours: int
    worst_value: float | None
    worst_time: str
    forecast_min: float | None
    forecast_max: float | None
    range_low: float | None
    range_high: float | None
    direction: Literal["below", "above"]
    threshold: float | None
    warning_hours: int
    critical_hours: int
    recommendation: str


class Anomaly(BaseModel):
    id: str
    cell_id: str
    technology: str
    kpi: str
    unit: str
    datetime: str
    actual: float | None
    expected: float | None
    low: float | None
    high: float | None
    deviation: float | None
    deviation_pct: float | None
    direction: Literal["above", "below"]
    severity: Severity
    severity_score: float | None


class AnomalyFilters(BaseModel):
    cells: list[str]
    technologies: list[str]
    kpis: list[str]
    severities: list[Severity]
    first_date: str | None
    last_date: str | None


class AnomalyList(BaseModel):
    total: int
    anomalies: list[Anomaly]
    filters: AnomalyFilters


class HistoryPoint(BaseModel):
    t: str
    actual: float | None
    expected: float | None
    low: float | None
    high: float | None
    anomaly: bool


class ForecastPoint(BaseModel):
    t: str
    forecast: float | None
    low: float | None
    high: float | None
    status: RiskLevel


class SeriesStats(BaseModel):
    latest_actual: float | None
    latest_actual_time: str | None
    forecast_min: float | None
    forecast_min_time: str | None
    forecast_max: float | None
    forecast_max_time: str | None
    forecast_avg: float | None
    risk_level: RiskLevel


class ForecastSeries(BaseModel):
    cell_id: str
    technology: str
    kpi: str
    unit: str
    model: str
    now: str
    data_through: str
    last_update: str
    forecast_horizon_hours: int
    rule: RiskRule | None
    stats: SeriesStats
    history: list[HistoryPoint]
    forecast: list[ForecastPoint]
    risk_windows: list[RiskWindow]
    anomalies: list[Anomaly]
    generated_files: GeneratedFiles


class ValidationIssue(BaseModel):
    code: str
    message: str


class ValidationSummary(BaseModel):
    filename: str
    cell_id: str
    valid: bool
    status: Literal["new", "duplicate", "gap", "invalid"]
    rows: int
    date: str | None
    first_timestamp: str | None
    last_timestamp: str | None
    expected_kpis: list[str]
    columns_found: list[str]
    missing_columns: list[str]
    extra_columns: list[str]
    missing_hours: list[int]
    empty_values: int
    next_expected_day: str
    errors: list[ValidationIssue]
    warnings: list[ValidationIssue]


class PredictResponse(BaseModel):
    cell_id: str
    technology: str
    status: Literal["updated", "unchanged"]
    message: str
    forecast_horizon_hours: int
    forecast_start: str | None
    forecast_end: str | None
    kpis: list[str]
    forecast: list[dict[str, Any]]
    low: list[dict[str, Any]]
    high: list[dict[str, Any]]
    anomalies: list[Anomaly]
    generated_files: GeneratedFiles
    validation: ValidationSummary


class ImpactInputs(BaseModel):
    affected_subscribers: float = Field(ge=0, le=10_000_000)
    impact_per_subscriber_hour: float = Field(ge=0, le=1_000_000)
    degradation_hours: float = Field(gt=0, le=24 * 30)
    intervention_effectiveness: float = Field(ge=0, le=1)
    sla_incident_cost: float = Field(default=0, ge=0, le=1_000_000_000)


class ImpactRequest(ImpactInputs):
    use_predicted_durations: bool = False


class ImpactEventValue(BaseModel):
    incident_exposure: float
    avoidable_service_impact: float
    avoidable_operational_cost: float
    total_avoidable: float
    users_protected: int
    hours_avoided: float


class ImpactTotals(BaseModel):
    predicted_risk_events: int
    cells_at_risk: int
    incident_exposure: float
    total_avoidable: float
    users_protected: int
    hours_avoided: float


class ImpactEvent(BaseModel):
    id: str
    cell_id: str
    technology: str
    kpis: list[str]
    severity: Literal["warning", "critical"]
    start: str
    end: str
    predicted_duration_hours: int
    duration_hours_used: float
    incident_exposure: float
    total_avoidable: float
    cumulative_avoidable: float


class ImpactResponse(BaseModel):
    currency: str
    locale: str
    estimated: Literal[True]
    disclaimer: str
    formulas: list[str]
    inputs: ImpactInputs
    use_predicted_durations: bool
    per_event: ImpactEventValue
    totals: ImpactTotals
    events: list[ImpactEvent]


class InputLimit(BaseModel):
    min: float
    max: float
    step: float


class BusinessAssumptions(BaseModel):
    currency: str
    locale: str
    disclaimer: str
    defaults: ImpactInputs
    limits: dict[str, InputLimit]
    formulas: list[str]


class RiskRulesConfig(BaseModel):
    settings: dict[str, Any]
    units: dict[str, str]
    rules: dict[str, RiskRule]


class PotentialSavings(BaseModel):
    value: float
    currency: str
    locale: str
    estimated: Literal[True]
    disclaimer: str


class DashboardSummary(BaseModel):
    network_health_pct: float | None
    health_basis: str
    cells_monitored: int
    cells_at_risk: int
    active_anomalies: int
    anomalies_last_7_days: int
    risk_windows: int
    risk_events: int
    kpis_without_threshold: int
    potential_savings: PotentialSavings


class RiskForecastDay(BaseModel):
    date: str
    warning_hours: int
    critical_hours: int
    cells_at_risk: int


class AttentionRow(RiskWindow):
    priority: int
    latest_actual: float | None
    latest_expected: float | None
    window_count: int
    action: str


class TechnologyHealth(BaseModel):
    technology: str
    cells: int
    cells_at_risk: int
    health_pct: float | None
    anomalies_latest_day: int


class Dashboard(BaseModel):
    generated_at: str
    forecast_start: str | None
    forecast_end: str | None
    last_model_update: str | None
    summary: DashboardSummary
    risk_forecast: list[RiskForecastDay]
    attention: list[AttentionRow]
    recent_anomalies: list[Anomaly]
    health_by_technology: list[TechnologyHealth]
    cells: list[CellSummary]
