"""
Adapter around the forecasting package. NO forecasting or anomaly logic lives here.

Writes go through gui_link.predict() only. Reads open the cell's saved state (the same
.joblib that gui_link/nightly_run maintain) so the UI can show the latest real forecast
without asking the user to upload a file first.
"""
from __future__ import annotations

import re
import threading
from pathlib import Path

import joblib
import pandas as pd

from app import config  # noqa: F401  (must come first: puts the ML folder on sys.path)
from app.errors import ApiError

import gui_link  # noqa: E402
import nightly_run  # noqa: E402

CELL_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.\-]{0,63}$")
_TECH_RE = re.compile(r"(?<![A-Za-z0-9])(2G|3G|4G|5G|GSM|UMTS|LTE|NR)(?![A-Za-z0-9])", re.IGNORECASE)
_TECH_ALIAS = {"GSM": "2G", "UMTS": "3G", "LTE": "4G", "NR": "5G"}
ANOMALY_COLUMNS = ["DateTime", "KPI", "actual", "expected", "low", "high"]

_cache: dict[str, tuple[int, object]] = {}
_cache_lock = threading.Lock()
_cell_locks: dict[str, threading.Lock] = {}


def _store() -> str:
    return str(config.STORE_DIR)


def _model_path(cell_id: str) -> Path:
    return config.STORE_DIR / f"{cell_id}.joblib"


def _template_path(cell_id: str) -> Path:
    return config.STORE_DIR / f"{cell_id}_template.csv"


def list_cells() -> list[str]:
    return [c for c in gui_link.list_cells(_store()) if CELL_ID_RE.match(c)]


def technology_of(cell_id: str) -> str:
    """Technology is read from the cell id (e.g. Sector_1_4G -> 4G); 'Unknown' when absent."""
    m = _TECH_RE.search(cell_id)
    if not m:
        return "Unknown"
    tech = m.group(1).upper()
    return _TECH_ALIAS.get(tech, tech)


def require_cell(cell_id: str) -> None:
    if not CELL_ID_RE.match(cell_id):
        raise ApiError(404, "unknown_cell", f"Unknown cell '{cell_id}'.")
    has_model, has_template = _model_path(cell_id).is_file(), _template_path(cell_id).is_file()
    if not has_model and not has_template:
        raise ApiError(404, "unknown_cell", f"Cell '{cell_id}' has not been set up.",
                       {"available_cells": list_cells()})
    if not has_model or not has_template:
        raise ApiError(409, "model_missing",
                       f"The trained model for '{cell_id}' is incomplete. Run setup_cell for this cell again.")


def model_version(cell_id: str) -> int:
    return _model_path(cell_id).stat().st_mtime_ns


def last_update(cell_id: str) -> pd.Timestamp:
    return pd.Timestamp(_model_path(cell_id).stat().st_mtime, unit="s", tz="UTC")


def load_algo(cell_id: str):
    """The cell's saved CellAlgorithm (read-only use). Cached until the file changes."""
    require_cell(cell_id)
    version = model_version(cell_id)
    with _cache_lock:
        hit = _cache.get(cell_id)
        if hit and hit[0] == version:
            return hit[1]
    try:
        algo = nightly_run.load_algo(cell_id, _store())
    except Exception as exc:  # corrupt / incompatible pickle
        raise ApiError(409, "model_missing",
                       f"The trained model for '{cell_id}' could not be loaded ({type(exc).__name__}). "
                       "Train the cell again with setup_cell.") from exc
    with _cache_lock:
        _cache[cell_id] = (version, algo)
    return algo


def forecast_tables(algo) -> dict[str, pd.DataFrame] | None:
    """Newest 7-day forecast as wide tables (pred / low / high), shaped exactly as
    gui_link.predict() returns them (percentage KPIs clipped to 0..100)."""
    if not algo.forecast_log:
        return None
    fc = algo.forecast_log[-1]
    tables = {}
    for col in ("pred", "low", "high"):
        wide = fc.pivot_table(index=fc.index, columns="kpi", values=col).reindex(columns=algo.kpis)
        for kpi in algo.kpis:
            if "%" in kpi:
                wide[kpi] = wide[kpi].clip(0, 100)
        tables[col] = wide
    return tables


def anomalies(algo) -> pd.DataFrame:
    """Every hour the algorithm flagged as abnormal (judged on its 1-day-ahead forecast).
    Same selection as gui_link.predict(), without the 'today only' filter."""
    log = algo.error_log
    if log is None or log.empty:
        return pd.DataFrame(columns=ANOMALY_COLUMNS)
    log = log[(log["days_ahead"] == 1) & (log["anomaly"])]
    if log.empty:
        return pd.DataFrame(columns=ANOMALY_COLUMNS)
    out = log.rename_axis("DateTime").reset_index()[["DateTime", "kpi", "actual", "pred", "low", "high"]]
    return out.rename(columns={"kpi": "KPI", "pred": "expected"}).sort_values("DateTime").reset_index(drop=True)


def past_expectations(algo, kpi: str, since: pd.Timestamp) -> pd.DataFrame:
    """What the model expected (1 day ahead) for hours that have since happened."""
    log = algo.error_log
    if log is None or log.empty:
        return pd.DataFrame(columns=["pred", "low", "high"])
    log = log[(log["kpi"] == kpi) & (log["days_ahead"] == 1) & (log.index >= since)]
    out = log[["pred", "low", "high"]]
    out = out[~out.index.duplicated(keep="last")]
    return out.clip(0, 100) if "%" in kpi else out


def model_kind(algo, kpi: str) -> str:
    return "Gradient-boosted trees" if algo.models.get(kpi) is not None else "Usual-value baseline (constant KPI)"


def generated_files(cell_id: str, algo) -> dict[str, Path | None]:
    """The forecast / ranges CSVs nightly_run saved for the newest forecast, if they exist."""
    files: dict[str, Path | None] = {"forecast": None, "ranges": None}
    if not algo.forecast_log:
        return files
    fc = algo.forecast_log[-1]
    start, end = fc.index.min().date(), fc.index.max().date()
    for kind in files:
        path = config.OUTPUT_DIR / f"{cell_id}_{kind}_{start}_to_{end}.csv"
        files[kind] = path if path.is_file() else None
    return files


def run_predict(cell_id: str, csv_path: Path) -> tuple[dict, bool]:
    """Call the REAL gui_link.predict(). Returns (result, model_was_updated)."""
    require_cell(cell_id)
    lock = _cell_locks.setdefault(cell_id, threading.Lock())
    with lock:
        before = load_algo(cell_id).history.index.max()
        result = gui_link.predict(cell_id, str(csv_path), store=_store())
        with _cache_lock:
            _cache.pop(cell_id, None)
        updated = load_algo(cell_id).history.index.max() > before
    return result, updated
