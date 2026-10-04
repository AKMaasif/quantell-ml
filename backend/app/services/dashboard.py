"""NOC overview: everything here is aggregated from real model output plus the rules layer.
The only estimated figure is 'potential savings', which comes from the impact simulator."""
from __future__ import annotations

import pandas as pd

from app.services import cells, impact, ml_adapter, risk

ACTIONS = {"critical": "Investigate before the predicted window", "warning": "Monitor and schedule a check"}


def _health(normal: int, total: int) -> float | None:
    return round(100 * normal / total, 1) if total else None


def build() -> dict:
    analyses = [cells.analyse(c) for c in ml_adapter.list_cells()]
    summaries = [cells.summary(a.cell_id) for a in analyses]

    by_day: dict[pd.Timestamp, dict] = {}
    by_tech: dict[str, dict] = {}
    attention: list[dict] = []
    normal_total = hours_total = unconfigured = 0

    for a in analyses:
        tech = by_tech.setdefault(a.technology, {"technology": a.technology, "cells": 0, "cells_at_risk": 0,
                                                 "normal": 0, "total": 0, "anomalies_latest_day": 0})
        tech["cells"] += 1
        tech["cells_at_risk"] += 1 if a.windows else 0
        tech["anomalies_latest_day"] += len(cells.latest_day_anomalies(a))
        if not a.tables:
            continue
        pred = a.tables["pred"]
        for kpi in a.algo.kpis:
            rule = risk.rule_for(kpi)
            if rule is None:
                unconfigured += 1
                continue
            status = risk.classify(pred[kpi], rule)
            normal = int((status == "normal").sum())
            tech["normal"] += normal
            tech["total"] += len(status)
            normal_total += normal
            hours_total += len(status)
            for day, part in status.groupby(status.index.normalize()):
                slot = by_day.setdefault(day, {"warning_hours": 0, "critical_hours": 0, "cells": set()})
                slot["warning_hours"] += int((part == "warning").sum())
                slot["critical_hours"] += int((part == "critical").sum())

            found = [w for w in a.windows if w["kpi"] == kpi]
            if found:
                # Show the NEXT window (what the NOC can act on first), graded by the KPI's worst window.
                first = dict(min(found, key=lambda w: w["start"]))
                first["severity"] = risk.worst(w["severity"] for w in found)
                first["threshold"] = rule[first["severity"]]
                pick = min if rule["direction"] == "below" else max
                first["worst_value"] = pick(w["worst_value"] for w in found)
                latest = a.algo.history[kpi].dropna()
                expected = ml_adapter.past_expectations(a.algo, kpi, latest.index[-1]) if len(latest) else None
                attention.append({
                    **cells.window_json(first),
                    "latest_actual": cells.num(latest.iloc[-1]) if len(latest) else None,
                    "latest_expected": cells.num(expected["pred"].iloc[-1]) if expected is not None and len(expected) else None,
                    "window_count": len(found),
                    "action": ACTIONS[first["severity"]],
                })
        for w in a.windows:
            for day in pd.date_range(w["start"].normalize(), (w["end"] - pd.Timedelta(hours=1)).normalize()):
                if day in by_day:
                    by_day[day]["cells"].add(a.cell_id)

    attention.sort(key=lambda r: (-risk.LEVEL_ORDER[r["severity"]], r["start"]))
    for i, row in enumerate(attention, start=1):
        row["priority"] = i

    all_anomalies = cells.all_anomalies()
    recent_cut = max((pd.Timestamp(s["data_through"]) for s in summaries), default=None)
    recent_cut = recent_cut.normalize() - pd.Timedelta(days=6) if recent_cut is not None else None
    assumptions = impact.load_assumptions()
    savings = impact.calculate(dict(assumptions["defaults"]))

    starts = [pd.Timestamp(s["forecast_start"]) for s in summaries if s["forecast_start"]]
    ends = [pd.Timestamp(s["forecast_end"]) for s in summaries if s["forecast_end"]]
    return {
        "generated_at": pd.Timestamp.now(tz="UTC").isoformat(),
        "forecast_start": cells.ts(min(starts)) if starts else None,
        "forecast_end": cells.ts(max(ends)) if ends else None,
        "last_model_update": max((s["last_update"] for s in summaries), default=None),
        "summary": {
            "network_health_pct": _health(normal_total, hours_total),
            "health_basis": "Share of forecast KPI-hours (next 7 days, KPIs with a configured threshold) within thresholds.",
            "cells_monitored": len(analyses),
            "cells_at_risk": sum(1 for a in analyses if a.windows),
            "active_anomalies": sum(s["anomalies_latest_day"] for s in summaries),
            "anomalies_last_7_days": sum(1 for x in all_anomalies
                                         if recent_cut is not None and pd.Timestamp(x["datetime"]) >= recent_cut),
            "risk_windows": sum(len(a.windows) for a in analyses),
            "risk_events": savings["totals"]["predicted_risk_events"],
            "kpis_without_threshold": unconfigured,
            "potential_savings": {"value": savings["totals"]["total_avoidable"], "currency": savings["currency"],
                                  "locale": savings["locale"], "estimated": True,
                                  "disclaimer": savings["disclaimer"]},
        },
        "risk_forecast": [{"date": str(day.date()), "warning_hours": v["warning_hours"],
                           "critical_hours": v["critical_hours"], "cells_at_risk": len(v["cells"])}
                          for day, v in sorted(by_day.items())],
        "attention": attention,
        "recent_anomalies": all_anomalies[:8],
        "health_by_technology": [{"technology": t["technology"], "cells": t["cells"],
                                  "cells_at_risk": t["cells_at_risk"],
                                  "health_pct": _health(t["normal"], t["total"]),
                                  "anomalies_latest_day": t["anomalies_latest_day"]}
                                 for t in sorted(by_tech.values(), key=lambda t: t["technology"])],
        "cells": summaries,
    }
