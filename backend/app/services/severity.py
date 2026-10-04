"""
Grades anomalies the ML algorithm has already flagged (Medium / High / Critical).
The rule is in config/severity_rules.json. The anomaly detector itself is untouched.
"""
from __future__ import annotations

import json
import math

from app import config

SEVERITY_ORDER = {"medium": 0, "high": 1, "critical": 2}
_cached: tuple[int, dict] | None = None


def load_config() -> dict:
    global _cached
    version = config.SEVERITY_RULES_FILE.stat().st_mtime_ns
    if _cached is None or _cached[0] != version:
        with open(config.SEVERITY_RULES_FILE, encoding="utf-8") as fh:
            _cached = (version, json.load(fh))
    return _cached[1]


def grade(actual: float, expected: float, low: float, high: float) -> dict:
    cfg = load_config()
    deviation = actual - expected
    lo, hi = min(low, high), max(low, high)
    excess = max(lo - actual, actual - hi, 0.0)       # how far outside the likely range
    scale = max(hi - lo, float(cfg.get("relative_scale", 0.01)) * abs(expected), float(cfg.get("min_scale", 0.05)))
    score = excess / scale
    thresholds = cfg.get("thresholds", {})
    severity = ("critical" if score >= float(thresholds.get("critical", 5.0))
                else "high" if score >= float(thresholds.get("high", 2.5)) else "medium")
    pct = deviation / abs(expected) * 100 if abs(expected) > 1e-9 else None
    return {"deviation": deviation,
            "deviation_pct": pct if pct is None or math.isfinite(pct) else None,
            "direction": "above" if deviation > 0 else "below",
            "severity_score": score, "severity": severity}
