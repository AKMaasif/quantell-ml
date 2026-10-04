"""
Business Impact Simulator.

Completely separate from the ML model: the model predicts KPI values, never money.
Every figure produced here comes from the editable assumptions in
config/business_assumptions.json (or the values the user types into the simulator).
"""
from __future__ import annotations

import json

from app import config
from app.services import cells, ml_adapter, risk

_cached: tuple[int, dict] | None = None


def load_assumptions() -> dict:
    global _cached
    version = config.BUSINESS_ASSUMPTIONS_FILE.stat().st_mtime_ns
    if _cached is None or _cached[0] != version:
        with open(config.BUSINESS_ASSUMPTIONS_FILE, encoding="utf-8") as fh:
            data = json.load(fh)
        data.pop("_about", None)
        _cached = (version, data)
    return _cached[1]


def predicted_events() -> list[dict]:
    """Risk events across all cells, from the rules layer applied to the latest forecasts."""
    windows = [w for cell_id in ml_adapter.list_cells() for w in cells.analyse(cell_id).windows]
    return risk.merge_events(windows)


def _event_value(inputs: dict, hours: float) -> dict:
    exposure = inputs["affected_subscribers"] * inputs["impact_per_subscriber_hour"] * hours
    service = exposure * inputs["intervention_effectiveness"]
    operational = inputs["sla_incident_cost"] * inputs["intervention_effectiveness"]
    return {"incident_exposure": round(exposure, 2), "avoidable_service_impact": round(service, 2),
            "avoidable_operational_cost": round(operational, 2), "total_avoidable": round(service + operational, 2),
            "users_protected": round(inputs["affected_subscribers"] * inputs["intervention_effectiveness"]),
            "hours_avoided": round(hours * inputs["intervention_effectiveness"], 2)}


def calculate(inputs: dict, use_predicted_durations: bool = False) -> dict:
    assumptions = load_assumptions()
    events = predicted_events()
    per_event = _event_value(inputs, inputs["degradation_hours"])

    rows, cumulative, exposure_total, hours_total = [], 0.0, 0.0, 0.0
    for e in events:
        hours = float(e["duration_hours"]) if use_predicted_durations else inputs["degradation_hours"]
        value = _event_value(inputs, hours)
        cumulative += value["total_avoidable"]
        exposure_total += value["incident_exposure"]
        hours_total += value["hours_avoided"]
        rows.append({"id": e["id"], "cell_id": e["cell_id"], "technology": e["technology"], "kpis": e["kpis"],
                     "severity": e["severity"], "start": cells.ts(e["start"]), "end": cells.ts(e["end"]),
                     "predicted_duration_hours": e["duration_hours"], "duration_hours_used": hours,
                     "incident_exposure": value["incident_exposure"], "total_avoidable": value["total_avoidable"],
                     "cumulative_avoidable": round(cumulative, 2)})
    cells_at_risk = len({e["cell_id"] for e in events})
    return {
        "currency": assumptions["currency"], "locale": assumptions.get("locale", "en-LK"),
        "estimated": True, "disclaimer": assumptions["disclaimer"], "formulas": assumptions["formulas"],
        "inputs": inputs, "use_predicted_durations": use_predicted_durations,
        "per_event": per_event,
        "totals": {"predicted_risk_events": len(events), "cells_at_risk": cells_at_risk,
                   "incident_exposure": round(exposure_total, 2), "total_avoidable": round(cumulative, 2),
                   "users_protected": per_event["users_protected"] * cells_at_risk,
                   "hours_avoided": round(hours_total, 2)},
        "events": rows,
    }
