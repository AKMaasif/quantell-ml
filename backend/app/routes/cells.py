from __future__ import annotations

from fastapi import APIRouter, Query
from fastapi.responses import FileResponse

from app.errors import ApiError
from app.schemas.models import CellDetail, CellList, ForecastSeries, KpiList
from app.services import cells, ml_adapter

router = APIRouter(tags=["cells"])


@router.get("/cells", response_model=CellList)
def list_cells():
    return {"cells": [cells.summary(c) for c in ml_adapter.list_cells()]}


@router.get("/cells/{cell_id}", response_model=CellDetail)
def get_cell(cell_id: str):
    return cells.detail(cell_id)


@router.get("/cells/{cell_id}/kpis", response_model=KpiList)
def get_kpis(cell_id: str):
    return {"cell_id": cell_id, "technology": ml_adapter.technology_of(cell_id), "kpis": cells.kpi_infos(cell_id)}


@router.get("/cells/{cell_id}/forecast", response_model=ForecastSeries)
def get_forecast(cell_id: str, kpi: str = Query(..., min_length=1),
                 history_hours: int = Query(168, ge=0, le=24 * 90)):
    """Latest real 7-day forecast for one KPI, with recent actuals and rule-based risk windows."""
    return cells.series(cell_id, kpi, history_hours)


@router.get("/cells/{cell_id}/sample-daily")
def sample_daily(cell_id: str):
    """A ready-made 24-hour CSV for the cell's next expected day (sample data, for demos)."""
    path = cells.sample_daily_file(cells.analyse(cell_id))
    if path is None:
        raise ApiError(404, "not_found", f"No sample daily file is available for '{cell_id}'.")
    return FileResponse(path, media_type="text/csv", filename=path.name)
