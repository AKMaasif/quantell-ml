"""
Checks a daily KPI upload BEFORE it reaches the ML code, so the user gets a clear message
instead of a pandas traceback. Mirrors what nightly_run.read_kpi_file() expects.
"""
from __future__ import annotations

from pathlib import Path

import pandas as pd

from app.services import cells

DATETIME_FORMAT = "%m/%d/%Y %H:%M"          # same format string as nightly_run.read_kpi_file
FORMAT_EXAMPLE = "10/1/2026 0:00"


def validate(path: Path, cell_id: str, filename: str) -> dict:
    a = cells.analyse(cell_id)
    expected = list(a.algo.kpis)
    errors: list[dict] = []
    warnings: list[dict] = []
    out = {"filename": filename, "cell_id": cell_id, "valid": False, "status": "invalid", "rows": 0,
           "date": None, "first_timestamp": None, "last_timestamp": None,
           "expected_kpis": expected, "columns_found": [], "missing_columns": [], "extra_columns": [],
           "missing_hours": [], "empty_values": 0, "next_expected_day": str(cells.next_expected_day(a).date()),
           "errors": errors, "warnings": warnings}

    def fail(code: str, message: str) -> dict:
        errors.append({"code": code, "message": message})
        return out

    if path.stat().st_size == 0:
        return fail("empty_file", "The file is empty.")
    try:
        df = pd.read_csv(path, encoding="utf-8-sig")
    except Exception:
        return fail("not_csv", "The file could not be read as CSV. Export it as comma-separated values (UTF-8).")

    out["rows"] = int(len(df))
    out["columns_found"] = [str(c) for c in df.columns]
    if "DateTime" not in df.columns:
        near = [c for c in df.columns if str(c).strip().lower().replace(" ", "") in ("datetime", "date", "time")]
        hint = f" Found '{near[0]}' - rename it to exactly 'DateTime'." if near else ""
        return fail("missing_datetime", "The first column must be named 'DateTime'." + hint)
    if df.empty:
        return fail("missing_hours", "The file has a header but no data rows. 24 hourly rows are required.")

    kpi_columns = [c for c in df.columns if c != "DateTime"]
    out["missing_columns"] = [k for k in expected if k not in kpi_columns]
    out["extra_columns"] = [str(c) for c in kpi_columns if c not in expected]
    if out["missing_columns"]:
        errors.append({"code": "wrong_columns",
                       "message": f"Missing KPI column(s) for {cell_id}: {', '.join(out['missing_columns'])}. "
                                  "Column names must match the cell's training file exactly."})
    if out["extra_columns"]:
        warnings.append({"code": "extra_columns",
                         "message": f"Ignored column(s) not used by this cell: {', '.join(out['extra_columns'])}."})

    stamps = pd.to_datetime(df["DateTime"].astype(str).str.strip(), format=DATETIME_FORMAT, errors="coerce")
    bad = df.loc[stamps.isna(), "DateTime"].astype(str).head(3).tolist()
    if bad:
        errors.append({"code": "invalid_date_format",
                       "message": f"{int(stamps.isna().sum())} DateTime value(s) are not in the format "
                                  f"month/day/year hour:minute (e.g. {FORMAT_EXAMPLE}). First problem: '{bad[0]}'."})
        return out

    out["first_timestamp"], out["last_timestamp"] = cells.ts(stamps.min()), cells.ts(stamps.max())
    days = sorted(stamps.dt.normalize().unique())
    out["date"] = str(pd.Timestamp(days[0]).date())
    if len(days) > 1:
        errors.append({"code": "multiple_days",
                       "message": f"The file covers {len(days)} different dates. Upload exactly one day (24 hours)."})
    if stamps.duplicated().any():
        errors.append({"code": "duplicate_hours",
                       "message": f"{int(stamps.duplicated().sum())} hour(s) appear more than once."})
    if (stamps.dt.minute != 0).any():
        errors.append({"code": "invalid_date_format", "message": "Every row must be on the hour (minutes = 00)."})
    missing = sorted(set(range(24)) - set(stamps[stamps.dt.normalize() == days[0]].dt.hour))
    out["missing_hours"] = missing
    if missing:
        shown = ", ".join(f"{h}:00" for h in missing[:8]) + (" …" if len(missing) > 8 else "")
        errors.append({"code": "missing_hours",
                       "message": f"{len(missing)} of 24 hourly observations are missing ({shown})."})

    for kpi in (k for k in expected if k in kpi_columns):
        values = pd.to_numeric(df[kpi], errors="coerce")
        text = int((values.isna() & df[kpi].notna()).sum())
        if text:
            errors.append({"code": "non_numeric", "message": f"'{kpi}' has {text} value(s) that are not numbers."})
        if df[kpi].isna().all():
            errors.append({"code": "empty_column", "message": f"'{kpi}' has no values at all for this day."})
        out["empty_values"] += int(df[kpi].isna().sum())
    if out["empty_values"]:
        warnings.append({"code": "empty_values",
                         "message": f"{out['empty_values']} empty KPI value(s). Those hours will not be compared."})

    if not errors:
        history = a.algo.history.index
        day, next_day = pd.Timestamp(days[0]), cells.next_expected_day(a)
        if stamps.isin(history).all():
            out["status"] = "duplicate"
            warnings.append({"code": "duplicate_day",
                             "message": f"{day.date()} has already been ingested for {cell_id}. "
                                        "The model will not change; the current forecast is returned."})
        elif day < next_day:
            errors.append({"code": "out_of_order",
                           "message": f"{day.date()} is older than data already ingested for {cell_id}. "
                                      f"The next expected day is {next_day.date()}."})
        elif day > next_day:
            out["status"] = "gap"
            gap = (day - next_day).days
            warnings.append({"code": "gap",
                             "message": f"{gap} day(s) between the last ingested day and this file are missing "
                                        f"(next expected: {next_day.date()}). The forecast will still run."})
        else:
            out["status"] = "new"

    out["valid"] = not errors
    if errors:
        out["status"] = "invalid"
    return out
