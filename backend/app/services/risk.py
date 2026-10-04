"""
Application-level risk rules.

    ML forecast  ->  KPI rule from config/kpi_rules.json  ->  normal / warning / critical

The forecast values are only READ here. A KPI without a rule is reported as
'unconfigured' - no threshold is ever invented.
"""
from __future__ import annotations

import json

import numpy as np
import pandas as pd

from app import config

LEVEL_ORDER = {"unconfigured": -1, "normal": 0, "warning": 1, "critical": 2}
RECOMMENDATION = "Investigate before predicted degradation."

_cached: tuple[int, dict] | None = None


def load_config() -> dict:
    global _cached
    version = config.KPI_RULES_FILE.stat().st_mtime_ns
    if _cached is None or _cached[0] != version:
        with open(config.KPI_RULES_FILE, encoding="utf-8") as fh:
            _cached = (version, json.load(fh))
    return _cached[1]


def config_version() -> int:
    return config.KPI_RULES_FILE.stat().st_mtime_ns


def rule_for(kpi: str) -> dict | None:
    rule = load_config().get("rules", {}).get(kpi)
    if not rule or rule.get("direction") not in ("below", "above"):
        return None
    return {"direction": rule["direction"], "warning": float(rule["warning"]),
            "critical": float(rule["critical"]), "label": rule.get("label") or f"{kpi} risk"}


def unit_for(kpi: str) -> str:
    return load_config().get("units", {}).get(kpi, "%" if "%" in kpi else "")


def worst(levels) -> str:
    levels = list(levels)
    return max(levels, key=lambda lv: LEVEL_ORDER[lv]) if levels else "normal"


def classify(values: pd.Series, rule: dict | None) -> pd.Series:
    """Status of each forecast hour under the KPI's rule."""
    if rule is None:
        return pd.Series("unconfigured", index=values.index)
    v = values.to_numpy(dtype=float)
    if rule["direction"] == "below":
        crit, warn = v < rule["critical"], v < rule["warning"]
    else:
        crit, warn = v > rule["critical"], v > rule["warning"]
    return pd.Series(np.where(crit, "critical", np.where(warn, "warning", "normal")), index=values.index)


def find_windows(cell_id: str, technology: str, kpi: str, tables: dict, rule: dict | None) -> list[dict]:
    """Group consecutive at-risk forecast hours into risk windows."""
    if rule is None:
        return []
    settings = load_config().get("settings", {})
    min_hours = int(settings.get("min_consecutive_hours", 1))
    max_gap = int(settings.get("merge_gap_hours", 0))

    pred, low, high = tables["pred"][kpi], tables["low"][kpi], tables["high"][kpi]
    status = classify(pred, rule)
    risky = [i for i, s in enumerate(status) if s != "normal"]
    groups: list[list[int]] = []
    for i in risky:
        if groups and i - groups[-1][-1] - 1 <= max_gap:
            groups[-1].append(i)
        else:
            groups.append([i])

    windows = []
    for g in groups:
        if len(g) < min_hours:
            continue
        span = slice(g[0], g[-1] + 1)
        p, st = pred.iloc[span], status.iloc[span]
        severity = worst(st)
        worst_time = p.idxmin() if rule["direction"] == "below" else p.idxmax()
        start, end = pred.index[g[0]], pred.index[g[-1]] + pd.Timedelta(hours=1)
        windows.append({
            "id": f"{cell_id}|{kpi}|{start.isoformat()}",
            "cell_id": cell_id, "technology": technology, "kpi": kpi, "unit": unit_for(kpi),
            "severity": severity, "label": rule["label"],
            "start": start, "end": end, "duration_hours": int((end - start) / pd.Timedelta(hours=1)),
            "worst_value": float(p.loc[worst_time]), "worst_time": worst_time,
            "forecast_min": float(p.min()), "forecast_max": float(p.max()),
            "range_low": float(low.iloc[span].min()), "range_high": float(high.iloc[span].max()),
            "direction": rule["direction"], "threshold": rule[severity],
            "warning_hours": int((st == "warning").sum()), "critical_hours": int((st == "critical").sum()),
            "recommendation": RECOMMENDATION,
        })
    return windows


def merge_events(windows: list[dict]) -> list[dict]:
    """Overlapping KPI windows on the same cell are ONE risk event (same subscribers, same visit)."""
    events: list[dict] = []
    for w in sorted(windows, key=lambda w: (w["cell_id"], w["start"])):
        last = events[-1] if events else None
        if last and last["cell_id"] == w["cell_id"] and w["start"] <= last["end"]:
            last["end"] = max(last["end"], w["end"])
            last["severity"] = worst([last["severity"], w["severity"]])
            if w["kpi"] not in last["kpis"]:
                last["kpis"].append(w["kpi"])
        else:
            events.append({"cell_id": w["cell_id"], "technology": w["technology"], "kpis": [w["kpi"]],
                           "severity": w["severity"], "start": w["start"], "end": w["end"]})
    for e in events:
        e["duration_hours"] = int((e["end"] - e["start"]) / pd.Timedelta(hours=1))
        e["id"] = f"{e['cell_id']}|{e['start'].isoformat()}"
    return sorted(events, key=lambda e: (e["start"], e["cell_id"]))
