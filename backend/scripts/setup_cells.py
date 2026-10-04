"""
Train cells with the REAL forecasting package (gui_link.setup_cell / gui_link.predict).

    python scripts/setup_cells.py                       # every CSV in data/history/
    python scripts/setup_cells.py --cell Sector_1_4G --history path/to/history.csv
    python scripts/setup_cells.py --replay-days 0       # train on everything, no replay

With --replay-days N (default 14) the last N days of the history are held back from training
and then fed through predict() one night at a time, exactly as the NOC would upload them.
That gives the model real forecast-vs-actual comparisons, so the Anomaly Center has genuine
algorithm output to show from the first minute.
"""
from __future__ import annotations

import argparse
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pandas as pd  # noqa: E402

from app import config  # noqa: E402  (puts the ML folder on sys.path)

import gui_link  # noqa: E402
import nightly_run  # noqa: E402


def _write(df: pd.DataFrame, path: Path) -> None:
    out = df.copy()
    out.insert(0, "DateTime", [f"{t.month}/{t.day}/{t.year} {t.hour}:{t.minute:02d}" for t in out.index])
    out.to_csv(path, index=False, encoding="utf-8-sig")


def setup(cell_id: str, history_csv: Path, replay_days: int) -> None:
    store = str(config.STORE_DIR)
    t0 = time.time()
    if replay_days <= 0:
        gui_link.setup_cell(cell_id, str(history_csv), store=store)
        print(f"{cell_id}: trained on full history in {time.time() - t0:.0f}s")
        return

    history = nightly_run.read_kpi_file(str(history_csv))
    cut = history.index.max().normalize() - pd.Timedelta(days=replay_days - 1)
    with tempfile.TemporaryDirectory() as tmp:
        train_csv = Path(tmp) / "train.csv"
        _write(history[history.index < cut], train_csv)
        gui_link.setup_cell(cell_id, str(train_csv), store=store)
        print(f"{cell_id}: trained up to {cut.date()} in {time.time() - t0:.0f}s, replaying {replay_days} nights")
        flagged = 0
        for day in pd.date_range(cut, history.index.max().normalize()):
            day_csv = Path(tmp) / "day.csv"
            _write(history[(history.index >= day) & (history.index < day + pd.Timedelta(days=1))], day_csv)
            flagged += len(gui_link.predict(cell_id, str(day_csv), store=store)["anomalies"])
    print(f"{cell_id}: ready in {time.time() - t0:.0f}s, {flagged} abnormal KPI hours flagged during replay")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--cell", help="cell id (default: file name of each history CSV)")
    ap.add_argument("--history", help="history CSV (default: every CSV in data/history/)")
    ap.add_argument("--replay-days", type=int, default=14)
    ap.add_argument("--skip-existing", action="store_true", help="leave already-trained cells alone")
    args = ap.parse_args()

    if args.history:
        jobs = [(args.cell or Path(args.history).stem, Path(args.history))]
    else:
        files = sorted((config.DATA_DIR / "history").glob("*.csv"))
        if not files:
            sys.exit("No history CSVs in data/history/. Run scripts/generate_sample_data.py or add your own.")
        jobs = [(f.stem, f) for f in files if not args.cell or f.stem == args.cell]

    for cell_id, path in jobs:
        if args.skip_existing and cell_id in gui_link.list_cells(str(config.STORE_DIR)):
            print(f"{cell_id}: already trained, skipping")
            continue
        setup(cell_id, path, args.replay_days)
    print("\nTrained cells:", ", ".join(gui_link.list_cells(str(config.STORE_DIR))))


if __name__ == "__main__":
    main()
