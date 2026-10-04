"""
API tests. They run against a COPY of the model store, so the real trained cells are never
changed, and they call the real gui_link.predict() - nothing is mocked.

    pytest -q            (needs at least one trained cell: python scripts/setup_cells.py)
"""
from __future__ import annotations

import io
import shutil

import pandas as pd
import pytest
from fastapi.testclient import TestClient

from app import config


@pytest.fixture(scope="session")
def client(tmp_path_factory):
    real_store = config.STORE_DIR
    if not list(real_store.glob("*.joblib")):
        pytest.skip("no trained cells in the model store")
    # One cell is enough, and keeps the temporary copy small.
    first = sorted(real_store.glob("*.joblib"))[0].stem
    store = tmp_path_factory.mktemp("store") / "kpi_cells"
    store.mkdir()
    for name in (f"{first}.joblib", f"{first}_template.csv"):
        shutil.copy(real_store / name, store / name)
    config.STORE_DIR, config.OUTPUT_DIR = store, store / "output"
    config.UPLOAD_DIR = tmp_path_factory.mktemp("uploads")
    from app.main import app
    return TestClient(app)


@pytest.fixture(scope="session")
def cell(client):
    return client.get("/api/cells").json()["cells"][0]


def daily_csv(cell: dict, day: str | None = None, **changes) -> bytes:
    """A valid 24-hour file for the cell's next expected day, built from its own forecast."""
    day = pd.Timestamp(day or cell["next_expected_day"])
    rows = {"DateTime": [f"{day.month}/{day.day}/{day.year} {h}:00" for h in range(24)]}
    for i, kpi in enumerate(cell["kpis"]):
        rows[kpi] = [0.0 if "Cong" in kpi else 99.0 - i * 0.1] * 24
    df = pd.DataFrame(rows)
    for key, fn in changes.items():
        df = fn(df) if key == "frame" else df
    return df.to_csv(index=False).encode("utf-8-sig")


def upload(client, path: str, data: bytes, name="today.csv"):
    return client.post(path, files={"file": (name, io.BytesIO(data), "text/csv")})


def test_health(client):
    body = client.get("/api/health").json()
    assert body["status"] == "ok" and body["cells_ready"] >= 1


def test_cells_and_kpis_are_discovered(client, cell):
    assert cell["forecast_horizon_hours"] == 168 and cell["kpis"]
    kpis = client.get(f"/api/cells/{cell['cell_id']}/kpis").json()["kpis"]
    assert [k["name"] for k in kpis] == cell["kpis"]


def test_forecast_series_has_range_and_history(client, cell):
    r = client.get(f"/api/cells/{cell['cell_id']}/forecast", params={"kpi": cell["kpis"][0]})
    body = r.json()
    assert r.status_code == 200 and len(body["forecast"]) == 168 and len(body["history"]) == 168
    assert {"forecast", "low", "high", "status"} <= set(body["forecast"][0])


def test_unknown_cell_and_kpi(client, cell):
    assert client.get("/api/cells/Nope_9G").json()["error"]["code"] == "unknown_cell"
    r = client.get(f"/api/cells/{cell['cell_id']}/forecast", params={"kpi": "Not a KPI"})
    assert r.status_code == 404 and r.json()["error"]["code"] == "unknown_kpi"
    assert client.get("/api/cells/..%2F..%2Fsecrets").status_code == 404


@pytest.mark.parametrize("mutate, code", [
    (lambda df: df.rename(columns={"DateTime": "Timestamp"}), "missing_datetime"),
    (lambda df: df.assign(DateTime=df["DateTime"].str.replace("/", "-")), "invalid_date_format"),
    (lambda df: df.iloc[:20], "missing_hours"),
    (lambda df: df.drop(columns=[df.columns[1]]), "wrong_columns"),
    (lambda df: df.assign(**{df.columns[1]: "abc"}), "non_numeric"),
    (lambda df: df.assign(**{df.columns[1]: None}), "empty_column"),
])
def test_bad_uploads_are_rejected_with_clear_codes(client, cell, mutate, code):
    r = upload(client, f"/api/predict/{cell['cell_id']}", daily_csv(cell, frame=mutate))
    assert r.status_code == 422
    assert code in [e["code"] for e in r.json()["error"]["details"]["errors"]]


def test_out_of_order_day_is_rejected(client, cell):
    r = upload(client, f"/api/cells/{cell['cell_id']}/validate", daily_csv(cell, day="2020-01-01"))
    assert [e["code"] for e in r.json()["errors"]] == ["out_of_order"]


def test_predict_runs_the_real_pipeline(client, cell):
    cell_id = cell["cell_id"]
    r = upload(client, f"/api/predict/{cell_id}", daily_csv(cell))
    body = r.json()
    assert r.status_code == 200, body
    assert body["status"] == "updated" and body["forecast_horizon_hours"] == 168
    assert len(body["forecast"]) == len(body["low"]) == len(body["high"]) == 168
    assert body["kpis"] == cell["kpis"]
    assert pd.Timestamp(body["forecast_start"]) == pd.Timestamp(cell["next_expected_day"]) + pd.Timedelta(days=1)
    assert not list(config.UPLOAD_DIR.glob("*.csv")), "temporary upload was not cleaned up"

    for kind in ("forecast", "ranges"):
        download = client.get(body["generated_files"][kind])
        assert download.status_code == 200 and download.text.lstrip("﻿").startswith("DateTime")

    again = upload(client, f"/api/predict/{cell_id}", daily_csv(cell)).json()
    assert again["status"] == "unchanged"


def test_dashboard_anomalies_and_impact(client):
    dash = client.get("/api/dashboard").json()
    assert dash["summary"]["cells_monitored"] >= 1 and len(dash["risk_forecast"]) >= 7
    assert dash["summary"]["potential_savings"]["estimated"] is True
    assert client.get("/api/anomalies", params={"severity": "critical"}).status_code == 200

    defaults = client.get("/api/config/business-assumptions").json()["defaults"]
    one = client.post("/api/impact/calculate", json=defaults).json()["per_event"]
    exposure = defaults["affected_subscribers"] * defaults["impact_per_subscriber_hour"] * defaults["degradation_hours"]
    assert one["incident_exposure"] == pytest.approx(exposure)
    assert one["total_avoidable"] == pytest.approx(
        (exposure + defaults["sla_incident_cost"]) * defaults["intervention_effectiveness"])
    assert client.post("/api/impact/calculate", json={**defaults, "intervention_effectiveness": 2}).status_code == 422
