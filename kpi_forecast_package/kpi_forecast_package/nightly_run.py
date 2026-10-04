"""
Nightly run for the per-cell KPI algorithm.
Needs kpi_algorithm.py in the same folder.

    save_algo(algo, folder)                  -> keep the trained cell on disk (e.g. Google Drive)
    algo = load_algo(cell_id, folder)        -> get it back after Colab restarts
    run_tonight(cell_id, real_day_csv, template_csv, folder)
        -> reads the real 24 h file, learns from it, saves the new 7-day forecast CSVs
"""
import os
import joblib
import pandas as pd
from kpi_algorithm import CellAlgorithm


def read_kpi_file(path):
    """Read a KPI file in the team format (DateTime like 10/1/2025 0:00)."""
    df = pd.read_csv(path, encoding="utf-8-sig")
    df["DateTime"] = pd.to_datetime(df["DateTime"], format="%m/%d/%Y %H:%M")
    return df.set_index("DateTime").sort_index()


def save_algo(algo, folder):
    os.makedirs(folder, exist_ok=True)
    joblib.dump(algo, os.path.join(folder, f"{algo.cell_id}.joblib"))


def load_algo(cell_id, folder):
    return joblib.load(os.path.join(folder, f"{cell_id}.joblib"))


def decimals_of(col):
    s = col.dropna().astype(str)
    return int(s.str.split(".").str[1].str.len().fillna(0).max()) if s.str.contains(r"\.").any() else 0


def save_forecast(algo, input_df, folder="output"):
    """Save the newest 7-day forecast in the same format as input_df (the original file)."""
    os.makedirs(folder, exist_ok=True)
    fc = algo.forecast_log[-1]
    kpis = [c for c in input_df.columns if c != "DateTime"]
    tables = {}
    for col in ["pred", "low", "high"]:
        wide = fc.pivot_table(index=fc.index, columns="kpi", values=col)[kpis]
        for kpi in kpis:
            if "%" in kpi:
                wide[kpi] = wide[kpi].clip(0, 100)
            dec = decimals_of(input_df[kpi])
            wide[kpi] = wide[kpi].map(lambda v: "" if pd.isna(v) else
                         (f"{v:.{dec}f}".rstrip("0").rstrip(".") if dec else str(int(round(v)))))
        wide.index = [f"{t.month}/{t.day}/{t.year} {t.hour}:{t.minute:02d}" for t in wide.index]
        wide.index.name = "DateTime"
        tables[col] = wide
    start, end = fc.index.min().date(), fc.index.max().date()
    name = f"{folder}/{algo.cell_id}_forecast_{start}_to_{end}.csv"
    tables["pred"].to_csv(name, encoding="utf-8-sig")
    ranges = pd.concat({**{k + " (low)": tables["low"][k] for k in kpis},
                        **{k + " (high)": tables["high"][k] for k in kpis}}, axis=1)
    ranges = ranges[[c for k in kpis for c in (k + " (low)", k + " (high)")]]
    ranges.to_csv(f"{folder}/{algo.cell_id}_ranges_{start}_to_{end}.csv", encoding="utf-8-sig")
    print(f"{algo.cell_id}: {len(tables['pred'])} hours x {len(kpis)} KPIs -> {name}")
    return tables["pred"]


def first_setup(cell_id, history_csv, folder):
    """One time per cell: train on the full history and save it."""
    algo = CellAlgorithm(cell_id, read_kpi_file(history_csv))
    algo.train()
    last = algo.history.index.max().normalize()
    algo.forecast(last + pd.Timedelta(days=1))
    save_algo(algo, folder)
    return algo


def run_tonight(cell_id, real_day_csv, template_csv, folder, output_folder=None):
    """Every night, per cell: load -> learn from the real day -> new 7-day forecast -> save."""
    algo = load_algo(cell_id, folder)
    new_day = read_kpi_file(real_day_csv)
    new_day = new_day[[c for c in algo.kpis if c in new_day.columns]]
    if algo.run_night(new_day) is None:
        print(f"{cell_id}: these hours were already added, nothing new")
        return algo
    save_algo(algo, folder)
    template = pd.read_csv(template_csv, encoding="utf-8-sig")
    save_forecast(algo, template, output_folder or os.path.join(folder, "output"))
    today = new_day.index.min().normalize()
    flagged = algo.anomaly.loc[algo.anomaly.index >= today]
    flagged = flagged.loc[flagged.any(axis=1)]
    if len(flagged):
        print(f"{cell_id}: anomaly hours today ->")
        for t, row in flagged.iterrows():
            print("   ", t, ", ".join(row.index[row]))
    else:
        print(f"{cell_id}: no anomalies today")
    return algo
