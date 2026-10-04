"""SYNTHETIC daily KPI feed used until a real KPI export writes to ml_kpi_hourly.

Produces one day (24 hours) per cell with the same formulas, behaviour profiles and file
format as backend/scripts/generate_sample_data.py, so the forecasting engine keeps getting
realistic nights after the shipped sample days run out. Every value is synthetic and is
stored with source = 'SYNTHETIC'. Nothing here touches the forecasting algorithm.

Each (cell, day) has its own random seed, so the same day is always generated the same way.
A few short incidents are injected at random so the anomaly detector has something to find.
"""
from __future__ import annotations

import sys
import zlib
from pathlib import Path

import numpy as np
import pandas as pd

BACKEND_DIR = Path(__file__).resolve().parents[1] / "backend"
sys.path.insert(0, str(BACKEND_DIR / "scripts"))

from generate_sample_data import CELLS, KPIS_2G, KPIS_4G, _bump, _load_profile, _ramp  # noqa: E402

INCIDENT_CHANCE = 0.12          # per cell and day
INCIDENT_KPIS = {
    "4G": [("CQI Avg", -4.0), ("4G CSR (%)", -4.5), ("Service DropRate (%)", 0.9),
           ("IntraFreq. HO Succ.Rate (%)", -4.5), ("Carrier Interference Avg", 6.5)],
    "2G": [("HO Succ. Rate (%)", -5.5), ("CSR (%)", -2.8), ("RQ DL (5 to 7) (%)", 3.2),
           ("TCH Cong. Rate (%)", 2.6), ("SDCCH Cong. Rate (%)", 1.8)],
}


def make_day(cell_id: str, day: pd.Timestamp, kpis: list[str] | None = None) -> tuple[pd.DataFrame, list[str]]:
    """24 hourly rows for `day` (naive local time). Returns (frame, notes about injected incidents)."""
    day = pd.Timestamp(day).normalize()
    index = pd.date_range(day, periods=24, freq="h")
    rng = np.random.default_rng(zlib.crc32(f"{cell_id}|{day.date()}".encode()))
    profile = CELLS.get(cell_id, "healthy")
    n = len(index)
    h = index.hour.to_numpy()
    load = _load_profile(index)
    noise = lambda sd: rng.normal(0, sd, n)  # noqa: E731
    half = lambda sd: np.abs(rng.normal(0, sd, n))  # noqa: E731
    tech = "4G" if cell_id.upper().endswith(("4G", "LTE")) else "2G"

    if tech == "4G":
        df = pd.DataFrame({
            "Carrier Interference Avg": -117.6 + 2.6 * load + noise(0.45),
            "4G CSR (%)": 99.9 - 0.6 * load - half(0.35),
            "Service DropRate (%)": 0.004 + 0.035 * load + noise(0.02),
            "CQI Avg": 12.7 - 1.7 * load + noise(0.28),
            "IRAT HO Succ.Rate (E2W) (%)": 99.95 - 0.25 * load - half(0.22),
            "IntraFreq. HO Succ.Rate (%)": 99.95 - 0.30 * load - half(0.28),
            "InterFreq. HO Succ.Rate (%)": 99.9 - 0.7 * load - half(0.5),
        }, index=index)[KPIS_4G]
        if profile == "evening_degradation":
            r = _ramp(index, "2026-08-18", "2026-09-28") * _bump(h, 20, 2.3)
            df["CQI Avg"] -= 4.3 * r
            df["4G CSR (%)"] -= 2.6 * r
            df["Carrier Interference Avg"] += 3.2 * r
            df["Service DropRate (%)"] += 0.25 * r
        if profile == "weekend_handover":
            weekend = (index.dayofweek >= 5) & (h >= 10) & (h <= 22)
            df["InterFreq. HO Succ.Rate (%)"] -= 2.3 * _ramp(index, "2026-07-01", "2026-08-01") * weekend
    else:
        df = pd.DataFrame({
            "HO Succ. Rate (%)": 99.9 - 0.8 * load - half(0.7),
            "CSR (%)": 99.97 - 0.2 * load - half(0.18),
            "RQ DL (5 to 7) (%)": 0.05 + 0.45 * load + noise(0.2),
            "SDCCH Cong. Rate (%)": np.zeros(n),
            "TCH Cong. Rate (%)": np.zeros(n),
        }, index=index)[KPIS_2G]
        if profile == "quality_drift":
            df["RQ DL (5 to 7) (%)"] += 2.3 * _ramp(index, "2026-08-25", "2026-09-28") * load

    notes = []
    if rng.random() < INCIDENT_CHANCE:
        kpi, delta = INCIDENT_KPIS[tech][int(rng.integers(len(INCIDENT_KPIS[tech])))]
        start, hours = int(rng.integers(6, 21)), int(rng.integers(2, 5))
        df.iloc[start:start + hours, df.columns.get_loc(kpi)] += delta
        notes.append(f"synthetic incident: {kpi} {delta:+} for {hours} h from {start:02d}:00")

    pct = [c for c in df.columns if "%" in c]
    df[pct] = df[pct].clip(0, 100)
    df = df.round(4)
    if kpis:
        df = df[[k for k in kpis if k in df.columns]]
    return df, notes
