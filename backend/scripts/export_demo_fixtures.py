"""
Snapshot real API responses into frontend/data/demo/ for the UI's DEMO MODE.

    python scripts/export_demo_fixtures.py

The fixtures are what the running API returns for the currently trained cells, so demo mode
shows realistic structures without a backend. Nothing is written into the ML package or the
model store: this script only reads.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402

OUT = Path(__file__).resolve().parents[2] / "frontend" / "data" / "demo"


def _round(value, digits=4):
    if isinstance(value, float):
        return round(value, digits)
    if isinstance(value, dict):
        return {k: _round(v, digits) for k, v in value.items()}
    if isinstance(value, list):
        return [_round(v, digits) for v in value]
    return value


def _strip_links(value):
    """Download links need a live backend, so demo fixtures carry none."""
    if isinstance(value, dict):
        out = {k: _strip_links(v) for k, v in value.items()}
        if "generated_files" in out:
            out["generated_files"] = {"forecast": None, "ranges": None}
        if "sample_daily_file" in out:
            out["sample_daily_file"] = None
        return out
    if isinstance(value, list):
        return [_strip_links(v) for v in value]
    return value


def main() -> None:
    client = TestClient(app)

    def get(path: str, **params):
        response = client.get(path, params=params)
        response.raise_for_status()
        return _strip_links(_round(response.json()))

    def write(name: str, data) -> None:
        OUT.mkdir(parents=True, exist_ok=True)
        path = OUT / f"{name}.json"
        path.write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
        print(f"{path.name:28s} {path.stat().st_size / 1024:8.1f} KB")

    cells = get("/api/cells")
    if not cells["cells"]:
        sys.exit("No trained cells. Run scripts/setup_cells.py first.")
    details, forecasts = {}, {}
    for cell in cells["cells"]:
        cell_id = cell["cell_id"]
        details[cell_id] = get(f"/api/cells/{cell_id}")
        for kpi in cell["kpis"]:
            forecasts[f"{cell_id}|{kpi}"] = get(f"/api/cells/{cell_id}/forecast", kpi=kpi, history_hours=168)

    assumptions = get("/api/config/business-assumptions")
    impact = client.post("/api/impact/calculate", json=assumptions["defaults"])
    impact.raise_for_status()

    write("health", get("/api/health"))
    write("cells", cells)
    write("cell-details", details)
    write("forecasts", forecasts)
    write("dashboard", get("/api/dashboard"))
    write("anomalies", get("/api/anomalies", limit=5000))
    write("business-assumptions", assumptions)
    write("impact", _round(impact.json()))


if __name__ == "__main__":
    main()
