"""
Quantell ML engine job: keeps the per-cell forecasting engine alive inside the main platform.

    python pipeline/engine.py check                 # is there work? (cheap, used every hour)
    python pipeline/engine.py run --state-dir STATE # ingest new days, forecast, publish

What a run does
  1. Restores the trained cells (STATE/kpi_cells). On the very first run they are copied from
     backend/kpi_cells; if they cannot be loaded they are trained again from data/history.
  2. For every enabled cell, ingests the next complete days in order:
       - days submitted in the platform (ML Data & Model page, or a KPI export) from ml_kpi_hourly;
       - otherwise, for cells in SYNTHETIC feed mode and days that are already over (Sri Lanka
         time): the repository's sample day file if there is one, else a generated SYNTHETIC day.
     Each day goes through the REAL gui_link.predict() - the forecasting package is unchanged.
  3. Publishes what the PredictNOC backend would serve (cells, forecast series, risk windows,
     graded anomalies, learning events, accuracy, overview) to Supabase, using the same
     services in backend/app/services, so numbers are identical to the stand-alone app.
  4. Reports the run; the database then raises predicted incidents for the NOC (escalation rule).

Credentials: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from the environment (GitHub secrets).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import sys
import tempfile
import time
import traceback
from datetime import datetime, timedelta, timezone
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
BACKEND = REPO / "backend"
sys.path.insert(0, str(Path(__file__).resolve().parent))

from supabase_rest import Supabase  # noqa: E402

LK = timezone(timedelta(hours=5, minutes=30))
HISTORY_HOURS = 168            # actual values shown before NOW in each published series
ACCURACY_DAYS = 60
LOG: list[str] = []


def log(msg: str) -> None:
    line = f"{datetime.now(timezone.utc).strftime('%H:%M:%S')} {msg}"
    print(line, flush=True)
    LOG.append(line)


def lk_today():
    return datetime.now(LK).date()


def to_lk_iso(ts) -> str:
    """Naive engine time (Sri Lanka local) -> ISO with +05:30."""
    import pandas as pd
    t = pd.Timestamp(ts)
    if t.tzinfo is None:
        t = t.tz_localize("Asia/Colombo")
    return t.isoformat()


_NAIVE = re.compile(r'"(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})"')


def localise(obj):
    """Engine JSON uses naive local timestamps; publish them with the Sri Lanka offset."""
    return json.loads(_NAIVE.sub(r'"\1+05:30"', json.dumps(obj, default=str, allow_nan=False)))


def strip_files(obj):
    if isinstance(obj, dict):
        return {k: strip_files(v) for k, v in obj.items() if k not in ("generated_files", "sample_daily_file")}
    if isinstance(obj, list):
        return [strip_files(v) for v in obj]
    return obj


# --------------------------------------------------------------------------- check
def cmd_check(sb: Supabase) -> int:
    work = sb.rpc("ml_job_has_work", {})
    log(f"work check: {json.dumps(work)}")
    out = os.environ.get("GITHUB_OUTPUT")
    if out:
        with open(out, "a", encoding="utf-8") as fh:
            fh.write(f"run={'true' if work.get('run') else 'false'}\n")
    return 0


# --------------------------------------------------------------------------- setup
def write_config(config_dir: Path, cfg: dict) -> None:
    config_dir.mkdir(parents=True, exist_ok=True)
    for key, name in (("kpi_rules", "kpi_rules.json"), ("severity_rules", "severity_rules.json"),
                      ("business_assumptions", "business_assumptions.json")):
        value = cfg.get(key)
        target = config_dir / name
        if isinstance(value, dict) and value:
            target.write_text(json.dumps(value, indent=2), encoding="utf-8")
        else:
            shutil.copy(BACKEND / "config" / name, target)


def bootstrap_store(store: Path, gui_link, nightly_run) -> list[str]:
    store.mkdir(parents=True, exist_ok=True)
    if not gui_link.list_cells(str(store)):
        log("no saved state: copying the trained cells shipped in backend/kpi_cells")
        for f in (BACKEND / "kpi_cells").iterdir():
            if f.suffix == ".joblib" or f.name.endswith("_template.csv"):
                shutil.copy(f, store / f.name)
    cells = []
    for cell_id in gui_link.list_cells(str(store)):
        try:
            nightly_run.load_algo(cell_id, str(store))
            cells.append(cell_id)
        except Exception as exc:  # incompatible pickle -> train again from history
            history = BACKEND / "data" / "history" / f"{cell_id}.csv"
            log(f"{cell_id}: saved model cannot be loaded ({type(exc).__name__}); retraining from {history.name}")
            if not history.is_file():
                log(f"{cell_id}: no history file, skipped")
                continue
            sys.path.insert(0, str(BACKEND / "scripts"))
            import setup_cells
            setup_cells.setup(cell_id, history, replay_days=14)
            cells.append(cell_id)
    return cells


def write_day_csv(df, path: Path) -> None:
    out = df.copy()
    out.insert(0, "DateTime", [f"{t.month}/{t.day}/{t.year} {t.hour}:{t.minute:02d}" for t in out.index])
    out.to_csv(path, index=False, encoding="utf-8-sig")


# --------------------------------------------------------------------------- ingest
def feed_frame(rows: list[dict], kpis: list[str]):
    """ml_kpi_hourly rows -> wide frame per local hour (naive), with the dominant source."""
    import pandas as pd
    if not rows:
        return {}
    df = pd.DataFrame(rows)
    df["t"] = pd.to_datetime(df["ts"], utc=True).dt.tz_convert("Asia/Colombo").dt.tz_localize(None)
    df["day"] = df["t"].dt.normalize()
    out = {}
    for day, part in df.groupby("day"):
        wide = part.pivot_table(index="t", columns="kpi", values="value", aggfunc="last")
        missing = [k for k in kpis if k not in wide.columns]
        complete = not missing and len(wide) == 24 and not wide[kpis].isna().any().any()
        out[day.date()] = {"frame": wide.reindex(columns=kpis) if not missing else wide, "complete": complete,
                           "source": part["source"].mode().iat[0], "missing": missing, "hours": len(wide)}
    return out


def ingest_cell(sb: Supabase, run_id: str, cell: dict, cfg: dict, store: Path, pending: dict, gui_link, nightly_run,
                tmp: Path) -> dict:
    import pandas as pd
    from synthetic_feed import make_day

    cell_id = cell["cell_id"]
    algo = nightly_run.load_algo(cell_id, str(store))
    kpis = list(algo.kpis)
    next_day = (algo.history.index.max().normalize() + pd.Timedelta(days=1)).date()
    yesterday = lk_today() - timedelta(days=1)
    feed_cfg = cfg.get("feed") or {}
    max_days = int(feed_cfg.get("max_catch_up_days", 7))
    synthetic_ok = bool(feed_cfg.get("synthetic_enabled", True)) and cell.get("feed_mode", "SYNTHETIC") == "SYNTHETIC"

    start = datetime.combine(next_day, datetime.min.time(), LK).isoformat()
    rows = sb.select("ml_kpi_hourly", {"select": "ts,kpi,value,source", "cell_id": f"eq.{cell_id}", "ts": f"gte.{start}",
                                        "order": "ts"})
    feed = feed_frame(rows, kpis)
    last_pending = max(pending.get(cell_id, []), default=None)
    target = max(d for d in (yesterday, last_pending) if d is not None) if (yesterday or last_pending) else yesterday

    stats = {"days": 0, "anomalies": 0}
    day = next_day
    while day <= target and stats["days"] < max_days:
        entry = feed.get(day)
        source, notes = None, []
        if entry and entry["complete"]:
            frame, source = entry["frame"], entry["source"]
        elif day <= yesterday and synthetic_ok:
            sample = BACKEND / "data" / "daily" / f"{cell_id}_{day}.csv"
            if sample.is_file():
                frame, source = nightly_run.read_kpi_file(str(sample))[kpis], "SAMPLE"
            else:
                frame, notes = make_day(cell_id, pd.Timestamp(day), kpis)
                source = "SYNTHETIC"
            sb.upsert("ml_kpi_hourly", [
                {"cell_id": cell_id, "ts": to_lk_iso(t), "kpi": k, "value": None if pd.isna(v) else float(v), "source": source}
                for t, r in frame.iterrows() for k, v in r.items()], "cell_id,ts,kpi")
        else:
            why = (f"incomplete ({entry['hours']} h, missing {', '.join(entry['missing']) or 'values'})" if entry
                   else "no data")
            if last_pending and last_pending > day:
                # Same rule as the stand-alone app: a gap is allowed, the forecast still runs.
                log(f"{cell_id}: {day} {why}; skipped (gap before an uploaded day)")
                day += timedelta(days=1)
                continue
            log(f"{cell_id}: {day} {why} yet; waiting")
            break

        path = tmp / f"{cell_id}_{day}.csv"
        write_day_csv(frame, path)
        before = nightly_run.load_algo(cell_id, str(store)).history.index.max()
        result = gui_link.predict(cell_id, str(path), store=str(store))
        after = nightly_run.load_algo(cell_id, str(store)).history.index.max()
        found = len(result["anomalies"])
        status = "INGESTED" if after > before else "UNCHANGED"
        sb.upsert("ml_feed_days", [{
            "cell_id": cell_id, "day": str(day), "source": source, "status": status, "rows": 24, "run_id": run_id,
            "ingested_at": datetime.now(timezone.utc).isoformat(), "anomalies": found,
            "message": "; ".join(notes) or f"{status.lower()} by the forecast engine"}], "cell_id,day")
        log(f"{cell_id}: {day} {source.lower()} -> {status.lower()}, {found} abnormal KPI hour(s)"
            + (f" [{'; '.join(notes)}]" if notes else ""))
        stats["days"] += 1
        stats["anomalies"] += found
        day += timedelta(days=1)
    return stats


# --------------------------------------------------------------------------- publish
EVENT_KINDS = [("new model kept", "RETRAIN_KEPT_NEW"), ("old model kept", "RETRAIN_KEPT_OLD"),
               ("drifting", "DRIFT"), ("new normal", "NEW_NORMAL"), ("bias correction", "BIAS")]


def publish(sb: Supabase, run_id: str, cell_ids: list[str], store: Path) -> dict:
    import pandas as pd
    from synthetic_feed import make_day
    from app.services import cells as svc, dashboard, impact, ml_adapter

    now = datetime.now(timezone.utc).isoformat()
    stats = {"cells": 0, "risk_windows": 0}
    for cell_id in cell_ids:
        a = svc.analyse(cell_id)
        detail = strip_files(svc.detail(cell_id))
        next_day = svc.next_expected_day(a).date()
        sample = BACKEND / "data" / "daily" / f"{cell_id}_{next_day}.csv"
        if sample.is_file():
            sample_info = {"day": str(next_day), "source": "SAMPLE", "csv": sample.read_text(encoding="utf-8-sig")}
        else:
            frame, _ = make_day(cell_id, pd.Timestamp(next_day), list(a.algo.kpis))
            out = frame.copy()
            out.insert(0, "DateTime", [f"{t.month}/{t.day}/{t.year} {t.hour}:{t.minute:02d}" for t in out.index])
            sample_info = {"day": str(next_day), "source": "SYNTHETIC", "csv": out.to_csv(index=False)}
        detail["sample_daily"] = sample_info
        summary = {k: v for k, v in detail.items() if k not in ("kpi_details", "learning_events", "sample_daily")}

        sb.upsert("ml_cells", [{
            "cell_id": cell_id, "technology": a.technology, "kpis": list(a.algo.kpis),
            "summary": localise(summary), "detail": localise(detail), "risk_level": summary["risk_level"],
            "data_through": to_lk_iso(a.algo.history.index.max()), "next_expected_day": str(next_day),
            "nights_learned": int(a.algo.nights), "published_at": now, "run_id": run_id}], "cell_id")

        sb.upsert("ml_series", [{"cell_id": cell_id, "kpi": kpi, "updated_at": now,
                                 "payload": localise(strip_files(svc.series(cell_id, kpi, HISTORY_HOURS)))}
                                for kpi in a.algo.kpis], "cell_id,kpi", chunk=4)

        sb.update("ml_risk_windows", {"cell_id": f"eq.{cell_id}", "is_current": "is.true"}, {"is_current": False})
        windows = [svc.window_json(w) for w in a.windows]
        sb.upsert("ml_risk_windows", [localise({
            "id": w["id"], "cell_id": cell_id, "technology": w["technology"], "kpi": w["kpi"], "unit": w["unit"],
            "label": w["label"], "severity": w["severity"], "start_at": w["start"], "end_at": w["end"],
            "duration_hours": w["duration_hours"], "worst_value": w["worst_value"], "worst_time": w["worst_time"],
            "threshold": w["threshold"], "direction": w["direction"], "range_low": w["range_low"], "range_high": w["range_high"],
            "forecast_min": w["forecast_min"], "forecast_max": w["forecast_max"], "warning_hours": w["warning_hours"],
            "critical_hours": w["critical_hours"], "is_current": True, "last_seen_at": now, "run_id": run_id}) for w in windows],
            "id")
        stats["risk_windows"] += len(windows)

        sb.upsert("ml_anomalies", [localise({
            "id": x["id"], "cell_id": cell_id, "technology": x["technology"], "kpi": x["kpi"], "unit": x["unit"],
            "at": x["datetime"], "actual": x["actual"], "expected": x["expected"], "low": x["low"], "high": x["high"],
            "deviation": x["deviation"], "deviation_pct": x["deviation_pct"], "direction": x["direction"],
            "severity": x["severity"], "severity_score": x["severity_score"]}) for x in a.anomalies], "id")

        events = []
        for d, kpi, msg in a.algo.events:
            kind = next((k for needle, k in EVENT_KINDS if needle in msg), "OTHER")
            key = f"{cell_id}|{pd.Timestamp(d).isoformat()}|{kpi}|{msg}"
            events.append({"id": hashlib.md5(key.encode()).hexdigest(), "cell_id": cell_id, "at": to_lk_iso(d),
                           "kpi": kpi, "message": msg, "kind": kind})
        sb.upsert("ml_model_events", events, "id")

        log_df = a.algo.error_log
        if log_df is not None and not log_df.empty:
            e = log_df[log_df["days_ahead"] == 1]
            e = e[e.index >= e.index.max().normalize() - pd.Timedelta(days=ACCURACY_DAYS)]
            rows = []
            for (kpi, day), part in e.groupby([e["kpi"], e.index.normalize()]):
                mae = part["error"].abs().mean()
                rows.append({"cell_id": cell_id, "kpi": kpi, "day": str(day.date()),
                             "mae": None if pd.isna(mae) else round(float(mae), 6),
                             "coverage_pct": round(float(part["inside_band"].mean() * 100), 2),
                             "hours": int(len(part)), "anomalies": int(part["anomaly"].sum())})
            sb.upsert("ml_accuracy", rows, "cell_id,kpi,day")
        stats["cells"] += 1
        log(f"{cell_id}: published ({len(a.algo.kpis)} KPIs, {len(windows)} risk windows, {len(a.anomalies)} anomalies)")

    overview = strip_files(dashboard.build())
    events = [{**e, "start": e["start"], "end": e["end"]} for e in impact.predicted_events()]
    sb.upsert("ml_snapshots", [
        {"key": "dashboard", "payload": localise(overview), "updated_at": now},
        {"key": "risk_events", "payload": localise([{
            "id": e["id"], "cell_id": e["cell_id"], "technology": e["technology"], "kpis": e["kpis"], "severity": e["severity"],
            "start": svc.ts(e["start"]), "end": svc.ts(e["end"]), "duration_hours": e["duration_hours"]} for e in events]),
         "updated_at": now},
        {"key": "engine", "payload": engine_info(ml_adapter), "updated_at": now},
    ], "key")
    return stats


def engine_info(ml_adapter) -> dict:
    import lightgbm
    import numpy
    import pandas
    import sklearn
    return {"lightgbm": lightgbm.__version__, "scikit_learn": sklearn.__version__, "pandas": pandas.__version__,
            "numpy": numpy.__version__, "python": sys.version.split()[0], "cells": ml_adapter.list_cells(),
            "algorithm": "kpi_algorithm.CellAlgorithm (LightGBM main/low/high per KPI, nightly feedback loop)"}


# --------------------------------------------------------------------------- run
def cmd_run(sb: Supabase, args) -> int:
    state = Path(args.state_dir).resolve()
    store, config_dir = state / "kpi_cells", state / "config"
    run_url = os.environ.get("GITHUB_RUN_URL")
    started = sb.rpc("ml_job_start", {"p_trigger": args.trigger, "p_engine": "quantell-ml", "p_run_url": run_url})
    run_id, cfg = started["run_id"], started.get("config") or {}
    log(f"run {run_id} ({started['trigger']}), Sri Lanka date {started['today']}")
    t0 = time.time()
    try:
        write_config(config_dir, cfg)
        os.environ["KPI_STORE"] = str(store)
        os.environ["PREDICTNOC_CONFIG_DIR"] = str(config_dir)
        os.environ["PREDICTNOC_DATA_DIR"] = str(BACKEND / "data")
        os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
        sys.path.insert(0, str(BACKEND))
        from app import config  # noqa: F401  (puts backend/ml on sys.path)
        import gui_link
        import nightly_run

        trained = bootstrap_store(store, gui_link, nightly_run)
        known = {c["cell_id"]: c for c in started.get("cells") or []}
        new = [c for c in trained if c not in known]
        if new:
            sb.upsert("ml_cells", [{"cell_id": c, "technology": "4G" if c.upper().endswith("4G") else "2G"} for c in new], "cell_id")
            known.update({c: {"cell_id": c, "feed_mode": "SYNTHETIC", "enabled": True} for c in new})
        active = [c for c in trained if known.get(c, {}).get("enabled", True)]

        pending: dict[str, list] = {}
        for p in started.get("pending_days") or []:
            pending.setdefault(p["cell_id"], []).append(datetime.strptime(p["day"], "%Y-%m-%d").date())

        totals = {"days_ingested": 0, "anomalies_found": 0}
        with tempfile.TemporaryDirectory() as tmp:
            for cell_id in active:
                s = ingest_cell(sb, run_id, known.get(cell_id, {"cell_id": cell_id}), cfg, store, pending,
                                gui_link, nightly_run, Path(tmp))
                totals["days_ingested"] += s["days"]
                totals["anomalies_found"] += s["anomalies"]

        stats = publish(sb, run_id, active, store)
        stats.update(totals)
        log(f"done in {time.time() - t0:.0f}s: {json.dumps(stats)}")
        res = sb.rpc("ml_job_finish", {"p_run_id": run_id, "p_status": "SUCCEEDED", "p_stats": stats, "p_log": "\n".join(LOG)})
        log(f"escalation: {json.dumps(res.get('escalation'))}")
        return 0
    except Exception as exc:
        tb = traceback.format_exc()
        log(f"FAILED: {type(exc).__name__}: {exc}")
        print(tb, flush=True)
        try:
            sb.rpc("ml_job_finish", {"p_run_id": run_id, "p_status": "FAILED", "p_stats": {}, "p_log": "\n".join(LOG),
                                     "p_error": f"{type(exc).__name__}: {exc}\n{tb[-3000:]}"})
        except Exception as inner:  # report failure even if the database is unreachable
            print(f"could not report the failure: {inner}", flush=True)
        return 1


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("command", choices=["check", "run"])
    ap.add_argument("--state-dir", default=str(REPO / ".engine-state"))
    ap.add_argument("--trigger", default="SCHEDULE", choices=["SCHEDULE", "MANUAL", "UPLOAD", "BOOTSTRAP"])
    args = ap.parse_args()
    sb = Supabase()
    return cmd_check(sb) if args.command == "check" else cmd_run(sb, args)


if __name__ == "__main__":
    sys.exit(main())
