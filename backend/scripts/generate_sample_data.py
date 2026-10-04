"""
Generate SYNTHETIC sample KPI data for the PredictNOC demo.

The original training files (Sector_1_2G/4G_Synthetic_1Year.csv) were not shipped with the
ML package, so this script produces stand-ins with the SAME file format and the SAME KPI
columns that Forecasting_Model.ipynb reports. Nothing here is real Hutch network data, and
nothing here touches the forecasting algorithm - it only writes CSV files.

    python scripts/generate_sample_data.py

Writes:
    data/history/<cell>.csv              one year of hourly history (training input)
    data/daily/<cell>_<YYYY-MM-DD>.csv   24-hour files for the following days (upload demo)

If you have real history files, skip this script and put them in data/history/ instead.
"""
from __future__ import annotations

import zlib
from pathlib import Path

import numpy as np
import pandas as pd

BACKEND_DIR = Path(__file__).resolve().parents[1]
HISTORY_DIR = BACKEND_DIR / "data" / "history"
DAILY_DIR = BACKEND_DIR / "data" / "daily"

HISTORY_START = "2025-10-01 00:00"
HISTORY_END = "2026-09-30 23:00"
DAILY_DAYS = 7                      # daily upload files generated after the history ends

KPIS_4G = ["Carrier Interference Avg", "4G CSR (%)", "Service DropRate (%)", "CQI Avg",
           "IRAT HO Succ.Rate (E2W) (%)", "IntraFreq. HO Succ.Rate (%)", "InterFreq. HO Succ.Rate (%)"]
KPIS_2G = ["HO Succ. Rate (%)", "CSR (%)", "RQ DL (5 to 7) (%)", "SDCCH Cong. Rate (%)", "TCH Cong. Rate (%)"]

# cell -> behaviour profile. "healthy" cells only have normal daily patterns.
CELLS = {
    "Sector_1_2G": "healthy",
    "Sector_1_4G": "healthy",
    "Sector_2_2G": "quality_drift",       # RxQual share creeping up at busy hours
    "Sector_2_4G": "evening_degradation", # CQI / CSR sagging in the evening busy hour
    "Sector_3_2G": "healthy",
    "Sector_3_4G": "weekend_handover",    # inter-frequency handover dips on weekends
}

# Short incidents (start, hours, kpi, delta). These create the abnormal hours the
# algorithm's own anomaly filter is expected to flag.
INCIDENTS = {
    "Sector_1_2G": [("2026-09-23 19:00", 2, "TCH Cong. Rate (%)", 2.4),
                    ("2026-09-29 10:00", 3, "HO Succ. Rate (%)", -6.0),
                    ("2026-10-01 19:00", 2, "TCH Cong. Rate (%)", 3.1)],
    "Sector_1_4G": [("2026-09-25 03:00", 2, "Service DropRate (%)", 0.9),
                    ("2026-09-30 21:00", 2, "IntraFreq. HO Succ.Rate (%)", -4.5)],
    "Sector_2_2G": [("2026-09-27 18:00", 3, "CSR (%)", -2.6),
                    ("2026-09-30 12:00", 2, "RQ DL (5 to 7) (%)", 3.5),
                    ("2026-10-02 18:00", 3, "CSR (%)", -3.0)],
    "Sector_2_4G": [("2026-09-22 15:00", 3, "CQI Avg", -4.0),
                    ("2026-09-28 20:00", 2, "4G CSR (%)", -5.5),
                    ("2026-09-30 13:00", 3, "Carrier Interference Avg", 7.0),
                    ("2026-10-01 14:00", 4, "CQI Avg", -4.5),
                    ("2026-10-01 15:00", 2, "4G CSR (%)", -4.0)],
    "Sector_3_2G": [("2026-09-26 08:00", 2, "SDCCH Cong. Rate (%)", 1.8),
                    ("2026-09-30 17:00", 2, "HO Succ. Rate (%)", -5.0)],
    "Sector_3_4G": [("2026-09-24 11:00", 3, "IRAT HO Succ.Rate (E2W) (%)", -3.5),
                    ("2026-09-29 22:00", 2, "Service DropRate (%)", 1.2),
                    ("2026-10-03 09:00", 3, "CQI Avg", -3.5)],
}


def _bump(hour, centre, width):
    return np.exp(-0.5 * ((hour - centre) / width) ** 2)


def _load_profile(index: pd.DatetimeIndex) -> np.ndarray:
    """Traffic load 0..1: midday shoulder, evening busy hour, quieter weekends."""
    h = index.hour.to_numpy()
    load = 0.12 + 0.38 * _bump(h, 12, 3.5) + 0.62 * _bump(h, 20, 2.6)
    load = load * np.where(index.dayofweek >= 5, 0.9, 1.0)
    return np.clip(load, 0, 1)


def _ramp(index: pd.DatetimeIndex, start: str, end: str) -> np.ndarray:
    """0 before `start`, rising linearly to 1 at `end`, then flat."""
    a, b = pd.Timestamp(start), pd.Timestamp(end)
    return np.clip((index - a) / (b - a), 0, 1).to_numpy(dtype=float)


def make_cell(cell_id: str, profile: str, index: pd.DatetimeIndex) -> pd.DataFrame:
    rng = np.random.default_rng(zlib.crc32(cell_id.encode()))
    n = len(index)
    h = index.hour.to_numpy()
    load = _load_profile(index)
    noise = lambda sd: rng.normal(0, sd, n)
    half = lambda sd: np.abs(rng.normal(0, sd, n))

    if cell_id.endswith("4G"):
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
            r = _ramp(index, "2026-07-01", "2026-08-01")
            df["InterFreq. HO Succ.Rate (%)"] -= 2.3 * r * weekend
    else:
        df = pd.DataFrame({
            "HO Succ. Rate (%)": 99.9 - 0.8 * load - half(0.7),
            "CSR (%)": 99.97 - 0.2 * load - half(0.18),
            "RQ DL (5 to 7) (%)": 0.05 + 0.45 * load + noise(0.2),
            "SDCCH Cong. Rate (%)": np.zeros(n),
            "TCH Cong. Rate (%)": np.zeros(n),
        }, index=index)[KPIS_2G]
        if profile == "quality_drift":
            r = _ramp(index, "2026-08-25", "2026-09-28")
            df["RQ DL (5 to 7) (%)"] += 2.3 * r * load

    for start, hours, kpi, delta in INCIDENTS.get(cell_id, []):
        span = pd.date_range(start, periods=hours, freq="h")
        df.loc[df.index.isin(span), kpi] += delta

    pct = [c for c in df.columns if "%" in c]
    df[pct] = df[pct].clip(0, 100)
    return df.round(4)


def write_csv(df: pd.DataFrame, path: Path) -> None:
    """Team format: DateTime like 10/1/2026 0:00, then one column per KPI."""
    out = df.copy()
    out.insert(0, "DateTime", [f"{t.month}/{t.day}/{t.year} {t.hour}:{t.minute:02d}" for t in out.index])
    path.parent.mkdir(parents=True, exist_ok=True)
    out.to_csv(path, index=False, encoding="utf-8-sig")


def main() -> None:
    end = pd.Timestamp(HISTORY_END)
    index = pd.date_range(HISTORY_START, end + pd.Timedelta(days=DAILY_DAYS), freq="h")
    for cell_id, profile in CELLS.items():
        df = make_cell(cell_id, profile, index)
        write_csv(df[df.index <= end], HISTORY_DIR / f"{cell_id}.csv")
        for day in pd.date_range(end.normalize() + pd.Timedelta(days=1), periods=DAILY_DAYS):
            part = df[(df.index >= day) & (df.index < day + pd.Timedelta(days=1))]
            write_csv(part, DAILY_DIR / f"{cell_id}_{day.date()}.csv")
        print(f"{cell_id}: {len(df[df.index <= end])} history hours, {DAILY_DAYS} daily files ({profile})")
    print(f"\nHistory -> {HISTORY_DIR}\nDaily   -> {DAILY_DIR}")


if __name__ == "__main__":
    main()
