"""Turns a cell's saved ML state into the JSON the UI needs (summaries, series, anomalies)."""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any

import pandas as pd

from app import config
from app.errors import ApiError
from app.services import ml_adapter, risk, severity


def num(value: Any, digits: int = 6) -> float | None:
    """JSON-safe number: NaN / inf / None -> None."""
    if value is None:
        return None
    value = float(value)
    return round(value, digits) if math.isfinite(value) else None


def ts(value: Any) -> str | None:
    return None if value is None or pd.isna(value) else pd.Timestamp(value).isoformat()


@dataclass
class CellAnalysis:
    cell_id: str
    technology: str
    algo: Any
    tables: dict[str, pd.DataFrame] | None
    windows: list[dict] = field(default_factory=list)
    kpi_levels: dict[str, str] = field(default_factory=dict)
    anomalies: list[dict] = field(default_factory=list)


_cache: dict[str, tuple[tuple, CellAnalysis]] = {}


def analyse(cell_id: str) -> CellAnalysis:
    algo = ml_adapter.load_algo(cell_id)
    key = (ml_adapter.model_version(cell_id), risk.config_version(),
           config.SEVERITY_RULES_FILE.stat().st_mtime_ns)
    hit = _cache.get(cell_id)
    if hit and hit[0] == key:
        return hit[1]

    technology = ml_adapter.technology_of(cell_id)
    tables = ml_adapter.forecast_tables(algo)
    result = CellAnalysis(cell_id, technology, algo, tables)
    for kpi in algo.kpis:
        rule = risk.rule_for(kpi)
        if rule is None:
            result.kpi_levels[kpi] = "unconfigured"
            continue
        found = risk.find_windows(cell_id, technology, kpi, tables, rule) if tables else []
        result.windows.extend(found)
        result.kpi_levels[kpi] = risk.worst(w["severity"] for w in found)
    result.windows.sort(key=lambda w: (-risk.LEVEL_ORDER[w["severity"]], w["start"]))

    for row in ml_adapter.anomalies(algo).itertuples(index=False):
        graded = severity.grade(row.actual, row.expected, row.low, row.high)
        result.anomalies.append({
            "id": f"{cell_id}|{row.KPI}|{ts(row.DateTime)}",
            "cell_id": cell_id, "technology": technology, "kpi": row.KPI, "unit": risk.unit_for(row.KPI),
            "datetime": ts(row.DateTime), "actual": num(row.actual), "expected": num(row.expected),
            "low": num(row.low), "high": num(row.high),
            "deviation": num(graded["deviation"]), "deviation_pct": num(graded["deviation_pct"], 2),
            "direction": graded["direction"], "severity": graded["severity"],
            "severity_score": num(graded["severity_score"], 2),
        })
    _cache[cell_id] = (key, result)
    return result


def window_json(w: dict) -> dict:
    out = dict(w)
    for k in ("start", "end", "worst_time"):
        out[k] = ts(w[k])
    for k in ("worst_value", "forecast_min", "forecast_max", "range_low", "range_high", "threshold"):
        out[k] = num(w[k], 4)
    return out


def cell_level(a: CellAnalysis) -> str:
    return risk.worst(lv for lv in a.kpi_levels.values() if lv != "unconfigured")


def _file_links(a: CellAnalysis) -> dict[str, str | None]:
    files = ml_adapter.generated_files(a.cell_id, a.algo)
    return {kind: (f"/api/files/{a.cell_id}/{kind}" if path else None) for kind, path in files.items()}


def next_expected_day(a: CellAnalysis) -> pd.Timestamp:
    return a.algo.history.index.max().normalize() + pd.Timedelta(days=1)


def sample_daily_file(a: CellAnalysis):
    """A ready-made 24-hour CSV for the next day, if the sample-data script produced one."""
    path = config.DAILY_SAMPLE_DIR / f"{a.cell_id}_{next_expected_day(a).date()}.csv"
    return path if path.is_file() else None


def latest_day_anomalies(a: CellAnalysis) -> list[dict]:
    day = a.algo.history.index.max().normalize()
    return [x for x in a.anomalies if pd.Timestamp(x["datetime"]) >= day]


def summary(cell_id: str) -> dict:
    a = analyse(cell_id)
    pred = a.tables["pred"] if a.tables else None
    return {
        "cell_id": cell_id,
        "technology": a.technology,
        "model_status": "ready" if pred is not None else "no_forecast",
        "last_update": ml_adapter.last_update(cell_id).isoformat(),
        "data_through": ts(a.algo.history.index.max()),
        "forecast_start": ts(pred.index.min()) if pred is not None else None,
        "forecast_end": ts(pred.index.max()) if pred is not None else None,
        "forecast_horizon_hours": int(len(pred)) if pred is not None else 0,
        "kpis": list(a.algo.kpis),
        "nights_learned": int(a.algo.nights),
        "history_hours": int(len(a.algo.history)),
        "risk_level": cell_level(a),
        "risk_window_count": len(a.windows),
        "anomalies_latest_day": len(latest_day_anomalies(a)),
        "anomalies_total": len(a.anomalies),
        "next_expected_day": str(next_expected_day(a).date()),
        "sample_daily_file": f"/api/cells/{cell_id}/sample-daily" if sample_daily_file(a) else None,
        "generated_files": _file_links(a),
    }


def kpi_infos(cell_id: str) -> list[dict]:
    a = analyse(cell_id)
    return [{"name": kpi, "unit": risk.unit_for(kpi), "model": ml_adapter.model_kind(a.algo, kpi),
             "rule": risk.rule_for(kpi), "risk_level": a.kpi_levels[kpi],
             "risk_window_count": sum(1 for w in a.windows if w["kpi"] == kpi)}
            for kpi in a.algo.kpis]


def detail(cell_id: str) -> dict:
    a = analyse(cell_id)
    events = [{"date": ts(d), "kpi": k, "message": m} for d, k, m in a.algo.events][-25:][::-1]
    return {**summary(cell_id), "kpi_details": kpi_infos(cell_id), "learning_events": events}


def series(cell_id: str, kpi: str, history_hours: int) -> dict:
    a = analyse(cell_id)
    if kpi not in a.algo.kpis:
        raise ApiError(404, "unknown_kpi", f"KPI '{kpi}' is not part of cell '{cell_id}'.",
                       {"available_kpis": list(a.algo.kpis)})
    if not a.tables:
        raise ApiError(409, "model_missing", f"Cell '{cell_id}' has no forecast yet.")
    rule = risk.rule_for(kpi)
    pred, low, high = (a.tables[c][kpi] for c in ("pred", "low", "high"))
    status = risk.classify(pred, rule)

    actual = a.algo.history[kpi].tail(history_hours)
    past = ml_adapter.past_expectations(a.algo, kpi, actual.index.min()).reindex(actual.index)
    flagged = {x["datetime"] for x in a.anomalies if x["kpi"] == kpi}
    history = [{"t": ts(t), "actual": num(v), "expected": num(past.at[t, "pred"]),
                "low": num(past.at[t, "low"]), "high": num(past.at[t, "high"]), "anomaly": ts(t) in flagged}
               for t, v in actual.items()]
    forecast = [{"t": ts(t), "forecast": num(pred[t]), "low": num(low[t]), "high": num(high[t]), "status": status[t]}
                for t in pred.index]

    latest = actual.dropna()
    stats = {
        "latest_actual": num(latest.iloc[-1]) if len(latest) else None,
        "latest_actual_time": ts(latest.index[-1]) if len(latest) else None,
        "forecast_min": num(pred.min()), "forecast_min_time": ts(pred.idxmin()) if pred.notna().any() else None,
        "forecast_max": num(pred.max()), "forecast_max_time": ts(pred.idxmax()) if pred.notna().any() else None,
        "forecast_avg": num(pred.mean()),
        "risk_level": a.kpi_levels[kpi],
    }
    windows = sorted((w for w in a.windows if w["kpi"] == kpi), key=lambda w: w["start"])
    return {
        "cell_id": cell_id, "technology": a.technology, "kpi": kpi, "unit": risk.unit_for(kpi),
        "model": ml_adapter.model_kind(a.algo, kpi),
        "now": ts(pred.index.min()), "data_through": ts(a.algo.history.index.max()),
        "last_update": ml_adapter.last_update(cell_id).isoformat(),
        "forecast_horizon_hours": int(len(pred)),
        "rule": rule, "stats": stats, "history": history, "forecast": forecast,
        "risk_windows": [window_json(w) for w in windows],
        "anomalies": [x for x in a.anomalies if x["kpi"] == kpi and x["datetime"] >= ts(actual.index.min())],
        "generated_files": _file_links(a),
    }


def all_anomalies(cell: str | None = None, technology: str | None = None, kpi: str | None = None,
                  severity_level: str | None = None, date_from: str | None = None,
                  date_to: str | None = None) -> list[dict]:
    try:
        start = pd.Timestamp(date_from) if date_from else None
        end = pd.Timestamp(date_to).normalize() + pd.Timedelta(days=1) if date_to else None
    except ValueError as exc:
        raise ApiError(422, "invalid_request", "date_from / date_to must look like 2026-10-01.") from exc
    rows = []
    for cell_id in ml_adapter.list_cells():
        if cell and cell_id != cell:
            continue
        a = analyse(cell_id)
        if technology and a.technology != technology:
            continue
        for x in a.anomalies:
            when = pd.Timestamp(x["datetime"])
            if (kpi and x["kpi"] != kpi) or (severity_level and x["severity"] != severity_level):
                continue
            if (start is not None and when < start) or (end is not None and when >= end):
                continue
            rows.append(x)
    rows.sort(key=lambda x: (x["datetime"], severity.SEVERITY_ORDER[x["severity"]]), reverse=True)
    return rows
