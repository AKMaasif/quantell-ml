from __future__ import annotations

import logging
import uuid
from pathlib import Path

import pandas as pd
from fastapi import APIRouter, File, UploadFile
from fastapi.responses import FileResponse

from app import config
from app.errors import ApiError
from app.schemas.models import PredictResponse, ValidationSummary
from app.services import cells, csv_validation, ml_adapter, risk, severity

router = APIRouter(tags=["predict"])
log = logging.getLogger("predictnoc")


def _save_upload(file: UploadFile) -> Path:
    """Store the upload under a random name inside uploads/ (the client's file name is never used as a path)."""
    data = file.file.read(config.MAX_UPLOAD_BYTES + 1)
    if len(data) > config.MAX_UPLOAD_BYTES:
        raise ApiError(413, "file_too_large",
                       f"The file is larger than {config.MAX_UPLOAD_BYTES // 1024} KB. A daily file has 24 rows.")
    config.UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    path = config.UPLOAD_DIR / f"{uuid.uuid4().hex}.csv"
    path.write_bytes(data)
    return path


def _rows(df: pd.DataFrame) -> list[dict]:
    """Wide DataFrame (DateTime index, one column per KPI) -> JSON rows; NaN becomes null."""
    return [{"DateTime": cells.ts(t), **{k: cells.num(v) for k, v in row.items()}} for t, row in df.iterrows()]


@router.post("/cells/{cell_id}/validate", response_model=ValidationSummary)
def validate_upload(cell_id: str, file: UploadFile = File(...)):
    """Check a daily CSV without changing anything."""
    ml_adapter.require_cell(cell_id)
    path = _save_upload(file)
    try:
        return csv_validation.validate(path, cell_id, Path(file.filename or "upload.csv").name)
    finally:
        path.unlink(missing_ok=True)


@router.post("/predict/{cell_id}", response_model=PredictResponse)
def predict(cell_id: str, file: UploadFile = File(...)):
    """Validate the upload, then run the real gui_link.predict(cell_id, file_path)."""
    ml_adapter.require_cell(cell_id)
    path = _save_upload(file)
    try:
        validation = csv_validation.validate(path, cell_id, Path(file.filename or "upload.csv").name)
        if not validation["valid"]:
            raise ApiError(422, validation["errors"][0]["code"], validation["errors"][0]["message"], validation)
        try:
            result, updated = ml_adapter.run_predict(cell_id, path)
        except ApiError:
            raise
        except Exception as exc:
            log.exception("predict() failed for %s", cell_id)
            raise ApiError(500, "backend_error",
                           f"The forecasting engine failed while processing this file ({type(exc).__name__}).") from exc
    finally:
        path.unlink(missing_ok=True)

    forecast = result["forecast"]
    technology = ml_adapter.technology_of(cell_id)
    anomalies = []
    for row in result["anomalies"].itertuples(index=False):
        graded = severity.grade(row.actual, row.expected, row.low, row.high)
        anomalies.append({
            "id": f"{cell_id}|{row.KPI}|{cells.ts(row.DateTime)}", "cell_id": cell_id, "technology": technology,
            "kpi": row.KPI, "unit": risk.unit_for(row.KPI), "datetime": cells.ts(row.DateTime),
            "actual": cells.num(row.actual), "expected": cells.num(row.expected),
            "low": cells.num(row.low), "high": cells.num(row.high),
            "deviation": cells.num(graded["deviation"]), "deviation_pct": cells.num(graded["deviation_pct"], 2),
            "direction": graded["direction"], "severity": graded["severity"],
            "severity_score": cells.num(graded["severity_score"], 2)})

    hours = len(forecast)
    if not updated:
        message = "These hours were already ingested. The model is unchanged; showing the current forecast."
    elif anomalies:
        plural = "observation requires" if len(anomalies) == 1 else "observations require"
        message = f"Forecast generated. {len(anomalies)} abnormal KPI {plural} attention."
    else:
        message = f"{hours}-hour forecast generated successfully."

    summary = cells.summary(cell_id)
    return {
        "cell_id": cell_id, "technology": technology,
        "status": "updated" if updated else "unchanged", "message": message,
        "forecast_horizon_hours": hours,
        "forecast_start": cells.ts(forecast.index.min()), "forecast_end": cells.ts(forecast.index.max()),
        "kpis": list(forecast.columns),
        "forecast": _rows(forecast), "low": _rows(result["low"]), "high": _rows(result["high"]),
        "anomalies": anomalies,
        "generated_files": summary["generated_files"],
        "validation": validation,
    }


@router.get("/files/{cell_id}/{kind}")
def download(cell_id: str, kind: str):
    """Download the forecast / ranges CSV the ML package saved for the newest forecast.
    Only those two files can be reached - no arbitrary paths."""
    if kind not in ("forecast", "ranges"):
        raise ApiError(404, "not_found", "Unknown file type. Use 'forecast' or 'ranges'.")
    path = ml_adapter.generated_files(cell_id, ml_adapter.load_algo(cell_id))[kind]
    if path is None:
        raise ApiError(404, "not_found",
                       f"No {kind} CSV has been generated for '{cell_id}' yet. Run a forecast first.")
    return FileResponse(path, media_type="text/csv", filename=path.name)
