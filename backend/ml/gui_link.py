"""
THE ONLY FILE THE GUI NEEDS TO CALL.

    from gui_link import setup_cell, predict

    setup_cell("Sector_1_4G", "Sector_1_4G_Synthetic_1Year.csv")      # once per cell
    result = predict("Sector_1_4G", "today_4G.csv")                   # every night

result["forecast"]   -> 168 rows (next 7 days, hourly), one column per KPI, same format as input
result["low"]        -> lower edge of the likely range (80%), same shape
result["high"]       -> upper edge of the likely range, same shape
result["anomalies"]  -> today's abnormal hours: DateTime, KPI, actual, expected, low, high
result["files"]      -> paths of the saved forecast / ranges CSVs
"""
import os, shutil
import pandas as pd
import nightly_run as N

STORE = os.environ.get("KPI_STORE", "kpi_cells")      # folder where trained cells are kept


def setup_cell(cell_id, history_csv, store=STORE):
    """Train a cell once on its full history (takes ~1 minute per cell)."""
    os.makedirs(store, exist_ok=True)
    shutil.copy(history_csv, os.path.join(store, f"{cell_id}_template.csv"))   # remembers the format
    N.first_setup(cell_id, history_csv, store)


def list_cells(store=STORE):
    return sorted(f[:-7] for f in os.listdir(store) if f.endswith(".joblib")) if os.path.isdir(store) else []


def predict(cell_id, today_csv, store=STORE):
    """Give the cell today's real 24 h; get the next 7 days + today's anomalies."""
    template = os.path.join(store, f"{cell_id}_template.csv")
    out_dir = os.path.join(store, "output")
    algo = N.run_tonight(cell_id, today_csv, template, store, out_dir)
    tmpl = pd.read_csv(template, encoding="utf-8-sig")
    kpis = [c for c in tmpl.columns if c != "DateTime"]

    fc = algo.forecast_log[-1]
    wide = {col: fc.pivot_table(index=fc.index, columns="kpi", values=col)[kpis] for col in ["pred", "low", "high"]}
    for col in wide:
        for k in kpis:
            if "%" in k:
                wide[col][k] = wide[col][k].clip(0, 100)

    today = N.read_kpi_file(today_csv)
    day = today.index.min().normalize()
    log = algo.error_log
    log = log[(log.index >= day) & (log["days_ahead"] == 1) & (log["anomaly"])] if not log.empty else log
    anomalies = (log.reset_index()[["DateTime", "kpi", "actual", "pred", "low", "high"]]
                 .rename(columns={"kpi": "KPI", "pred": "expected"})) if len(log) else \
        pd.DataFrame(columns=["DateTime", "KPI", "actual", "expected", "low", "high"])

    start, end = fc.index.min().date(), fc.index.max().date()
    return {"cell_id": cell_id,
            "forecast": wide["pred"], "low": wide["low"], "high": wide["high"],
            "anomalies": anomalies,
            "files": {"forecast": f"{out_dir}/{cell_id}_forecast_{start}_to_{end}.csv",
                      "ranges": f"{out_dir}/{cell_id}_ranges_{start}_to_{end}.csv"}}
