# Hutch PredictNOC

**AI-powered predictive network operations.** PredictNOC forecasts every KPI of every cell, hourly, for the next seven days, and turns those forecasts into early warnings a NOC engineer can act on before degradation happens.

```
DATA  →  AI FORECAST  →  EARLY WARNING  →  NOC ACTION  →  POTENTIAL COST / REVENUE LOSS AVOIDED
```

> Hackathon prototype. The sample cells in this repository are trained on **synthetic** KPI data, and every financial figure is an **estimate from configurable assumptions**, not Hutch financial data.

---

## Problem

NOC monitoring today is reactive. Engineers see a problem after a KPI has already degraded, when subscribers are already affected. There is no view of what a cell is *likely to do next*.

## Solution

PredictNOC gives each cell its own forecasting model. Every night the cell's real 24 hours are uploaded; the model compares them with what it expected, flags abnormal hours, learns from the new day, and produces a fresh 168-hour forecast with a likely range for every KPI.

On top of that forecast, a separate rules layer marks the hours that cross a KPI threshold as **risk windows**, so the NOC can investigate a cell before the predicted window instead of after the alarm.

## Architecture

```mermaid
flowchart LR
    subgraph Browser["Frontend · Next.js + TypeScript + Tailwind + Recharts"]
        UI["Pages<br/>Overview · Predictions · Anomalies<br/>Business Impact · Data & Model"]
        SVC["services/* → lib/api.ts"]
        DEMO[("data/demo/*.json<br/>demo mode only")]
        UI --> SVC
        SVC -. "NEXT_PUBLIC_DEMO_MODE=true" .-> DEMO
    end

    subgraph API["Backend · FastAPI"]
        ROUTES["routes/<br/>cells · predict · insights"]
        VALID["csv_validation"]
        ADAPTER["ml_adapter<br/>(read state / call predict)"]
        RISK["risk rules<br/>kpi_rules.json"]
        SEV["anomaly severity<br/>severity_rules.json"]
        IMPACT["impact simulator<br/>business_assumptions.json"]
        ROUTES --> VALID --> ADAPTER
        ROUTES --> RISK
        ROUTES --> SEV
        ROUTES --> IMPACT
        RISK --> IMPACT
    end

    subgraph ML["Existing ML package · unchanged"]
        GUI["gui_link.py<br/>setup_cell · list_cells · predict"]
        NIGHT["nightly_run.py"]
        ALGO["kpi_algorithm.py<br/>CellAlgorithm (LightGBM)"]
        GUI --> NIGHT --> ALGO
    end

    STORE[("kpi_cells/<br/>&lt;cell&gt;.joblib · template · output CSVs")]

    SVC -- "HTTP / JSON" --> ROUTES
    ADAPTER --> GUI
    NIGHT <--> STORE
    ADAPTER -- "read-only" --> STORE
```

Three layers are kept apart on purpose:

| Layer | Produces | Lives in |
|---|---|---|
| **ML** | forecast, low/high range, anomaly flags | `backend/ml/` (unchanged) |
| **Rules** | normal / warning / critical, risk windows, anomaly severity | `backend/app/services/risk.py`, `severity.py` + `backend/config/*.json` |
| **Business** | estimated money, users, hours | `backend/app/services/impact.py` + `business_assumptions.json` |

The rules and business layers only *read* ML output. They never change a predicted value.

## Features

- **NOC Overview** (`/dashboard`): network health, cells at risk, active anomalies, a 7-day risk forecast, a ranked "Cells Requiring Attention" table, recent anomalies, health by technology.
- **Prediction Explorer** (`/predictions`): actual vs AI forecast with a NOW boundary, the low–high likely range, threshold lines, shaded risk windows and risk-window cards. 24 h / 3 day / 7 day horizons.
- **Anomaly Center** (`/anomalies`): the algorithm's own abnormal hours with actual, expected, low, high, deviation and a graded severity; filter by cell, technology, KPI, severity and date.
- **Business Impact** (`/impact`): a simulator that converts predicted risk events into an estimated avoidable impact, with every formula shown.
- **Data & Model** (`/data`): trained cells, drag-and-drop daily CSV upload with validation, a real forecast run, and forecast / ranges CSV downloads.
- Cells and KPIs are discovered dynamically. Nothing is hardcoded to one cell or one KPI.

## Technology stack

| | |
|---|---|
| Frontend | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, Recharts 3, Lucide icons |
| Backend | Python 3.11+, FastAPI, Pydantic 2, Uvicorn |
| ML | pandas, NumPy, LightGBM (scikit-learn fallback), joblib |

## ML integration

The forecasting package (`gui_link.py`, `nightly_run.py`, `kpi_algorithm.py`) is copied **byte-for-byte** into `backend/ml/`. It is the source of truth for every prediction.

`backend/app/services/ml_adapter.py` is the only code that touches it:

| Need | How |
|---|---|
| List cells | `gui_link.list_cells(store)` |
| Run a nightly update | `gui_link.predict(cell_id, csv_path, store=...)` |
| Show the latest forecast without an upload | Loads the cell's saved `.joblib` (via `nightly_run.load_algo`) and reads `forecast_log[-1]`, shaped exactly as `predict()` returns it |
| Show history and anomalies | Reads `history` and `error_log` from the same saved state, with the same selection `predict()` uses (1-day-ahead forecast, `anomaly == True`) |

Integration details worth knowing:

- The ML modules import each other by flat name and saved cells are pickled against the module name `kpi_algorithm`, so `backend/ml` is put on `sys.path` (`app/config.py`).
- `gui_link.STORE` is fixed at import time, so the adapter always passes `store=` explicitly.
- Re-uploading a day is a no-op in the ML code. The API reports it as `status: "unchanged"` instead of pretending a new forecast was made.
- An older-than-ingested day is rejected before it reaches the model, because the algorithm expects days in order.
- Downloads are served through `/api/files/{cell_id}/{forecast|ranges}`. Server paths from `result["files"]` are never sent to the browser.

## Running inside the Quantell platform (always on, free)

The forecasting engine also runs as part of the main Quantell platform (repository `telecom-care`,
Supabase project). No server is needed: a scheduled GitHub Actions workflow in this repository does
the nightly work and publishes the results to Supabase, where the **ML Engineer** workspace, the NOC
operations map and QAi read them.

```
Supabase ml_kpi_hourly ──► GitHub Actions (hourly check) ──► pipeline/engine.py
   (uploads / KPI feed)          │                              │ gui_link.predict() per new day (unchanged ML package)
                                 │                              │ backend/app/services (same risk / severity / dashboard logic)
                                 ▼                              ▼
             release "ml-engine-state" (saved models)    Supabase: ml_cells, ml_series, ml_risk_windows,
                                                          ml_anomalies, ml_model_events, ml_accuracy, ml_runs
                                                                   │
                                     ML dashboard · NOC "AI Forecast" layer · predicted incidents · QAi
```

| Piece | What it does |
|---|---|
| `.github/workflows/ml-engine.yml` | Every hour asks Supabase `ml_job_has_work()`. If a day is waiting, a file was uploaded or someone pressed **Run now**, it restores the saved models, runs the engine and saves the models back to the `ml-engine-state` release. Otherwise it stops after a few seconds. Also runs on demand (Actions → ML engine → Run workflow). |
| `pipeline/engine.py` | Ingests complete days in order with the real `gui_link.predict()`, then publishes cells, 7-day forecasts with likely ranges, risk windows, graded anomalies, learning events, accuracy and the overview. |
| `pipeline/synthetic_feed.py` | Until a real KPI export writes to `ml_kpi_hourly`, cells in SYNTHETIC feed mode get the repository's sample day (1-7 Oct 2026) or a generated SYNTHETIC day once that day is over (Sri Lanka time). Labelled SYNTHETIC everywhere. |
| `pipeline/supabase_rest.py` | Small REST client (standard library only). |

Setup (once):

1. In the Supabase SQL editor run `supabase/migrations/20261012_ml_forecast_engine.sql` from `telecom-care`.
2. In this repository: Settings → Secrets and variables → Actions → add `SUPABASE_URL` and
   `SUPABASE_SERVICE_ROLE_KEY` (Supabase → Project Settings → API). Never commit or share the key.
3. Merge this workflow into `main` (scheduled workflows only run from the default branch), then run
   **Actions → ML engine (forecast + publish) → Run workflow** once. The first run catches up the
   sample days and publishes everything (about one minute).

Cost: this repository is private, so GitHub gives 2,000 free Actions minutes a month. The hourly
check uses about 1 minute per hour (~720 minutes a month) and a daily run 1-3 minutes, well inside
the free allowance. Models are stored as a release asset (about 45 MB), also free.

Local test against any Supabase project:

```bash
pip install -r pipeline/requirements.txt
export SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=...      # never commit these
python pipeline/engine.py check
python pipeline/engine.py run --state-dir .engine-state
```

## Directory structure

```
NOC ML/
├── README.md
├── Forecasting_Model.ipynb          research notebook (unchanged)
├── kpi_forecast_package/            original ML package as delivered (unchanged)
├── backend/
│   ├── app/
│   │   ├── main.py                  FastAPI app, CORS, routers
│   │   ├── config.py                paths and settings (env-overridable)
│   │   ├── errors.py                one error shape for the whole API
│   │   ├── routes/                  cells.py · predict.py · insights.py
│   │   ├── services/                ml_adapter · cells · risk · severity · impact · dashboard · csv_validation
│   │   └── schemas/models.py        Pydantic request / response models
│   ├── ml/                          gui_link.py · nightly_run.py · kpi_algorithm.py (copies, unchanged)
│   ├── config/                      kpi_rules.json · severity_rules.json · business_assumptions.json
│   ├── scripts/                     generate_sample_data.py · setup_cells.py · export_demo_fixtures.py
│   ├── data/history/                one-year history CSV per cell (training input)
│   ├── data/daily/                  24-hour sample files for the upload demo
│   ├── kpi_cells/                   trained cells + output/ CSVs (created by setup)
│   ├── uploads/                     temporary uploads (deleted after each request)
│   └── tests/test_api.py
└── frontend/
    ├── app/                         dashboard · predictions · anomalies · impact · data
    ├── components/                  layout · charts · ui · one folder per page
    ├── lib/                         api.ts · types.ts · chart.ts · format.ts · hooks.ts
    ├── services/                    cells.ts · predictions.ts · insights.ts · demo.ts
    └── data/demo/                   demo-mode fixtures (JSON snapshots)
```

## Setup instructions

Requirements: Python 3.11+ and Node.js 20+.

### Backend startup

```bash
cd backend
python -m venv .venv
.venv\Scripts\activate            # Windows   (macOS/Linux: source .venv/bin/activate)
pip install -r requirements.txt

python scripts/generate_sample_data.py   # only if you have no real history files
python scripts/setup_cells.py            # trains every CSV in data/history/

uvicorn app.main:app --reload --port 8000
```

API docs: <http://localhost:8000/docs>. Health check: <http://localhost:8000/api/health>.

### Frontend startup

```bash
cd frontend
npm install
copy .env.example .env.local      # macOS/Linux: cp .env.example .env.local
npm run dev
```

Open <http://localhost:3000>.

### Tests

```bash
cd backend
pytest -q
```

The tests copy the model store to a temporary folder and call the real `predict()`, so your trained cells are not changed.

## How to train / set up a cell

A cell is trained once on its full history. The file is one row per hour: a `DateTime` column (`10/1/2025 0:00`) followed by one column per KPI.

```bash
cd backend
python scripts/setup_cells.py --cell Sector_5_4G --history path/to/Sector_5_4G_history.csv
```

This calls `gui_link.setup_cell()`. The cell id becomes the name shown in the UI, and the technology badge is read from it (`…_2G`, `…_4G`, `…_LTE`, …).

| Option | Meaning |
|---|---|
| `--replay-days N` (default 14) | Hold back the last N days from training and feed them through `predict()` one night at a time, as the NOC would. This gives the Anomaly Center real forecast-vs-actual results from day one. Use `0` to train on everything. |
| `--skip-existing` | Leave already-trained cells alone. |

Training takes roughly 3–6 minutes per cell with a 14-day replay (about 1 minute with `--replay-days 0`). **Train cells one at a time**: several in parallel can exhaust memory on an 8 GB laptop.

Equivalent in Python:

```python
from gui_link import setup_cell
setup_cell("Sector_5_4G", "Sector_5_4G_history.csv")
```

### About the sample data

The ML package was delivered without its training files, so `scripts/generate_sample_data.py` produces stand-ins with the same file format and the same KPI columns that `Forecasting_Model.ipynb` reports (5 KPIs for 2G, 7 for 4G), for six cells. Some cells are given a deliberate pattern (evening degradation, weekend handover dips, a quality drift) and a few short incidents, so the model has something to forecast and flag. It is synthetic and is not real Hutch network data. To use real data, put the history CSVs in `backend/data/history/` and run `setup_cells.py`.

## How to upload daily KPI data

1. Open **Data & Model**.
2. Pick the cell. The page shows the next expected day, and offers a sample CSV for it when sample data exists.
3. Drop the 24-hour CSV. It is validated immediately.
4. Click **Run AI Forecast**. The backend calls the real `predict()`.
5. The Prediction Explorer opens with the new forecast. Forecast and ranges CSVs can be downloaded.

File format:

```text
DateTime,CQI Avg,4G CSR (%),...
10/1/2026 0:00,12.31,99.52,...
10/1/2026 1:00,12.48,99.71,...
... 24 rows, one per hour
```

Validation errors returned by the API:

| Code | Meaning |
|---|---|
| `missing_datetime` | No column named exactly `DateTime` |
| `invalid_date_format` | A timestamp is not `month/day/year hour:minute` |
| `wrong_columns` | A KPI column the cell was trained on is missing |
| `missing_hours` / `duplicate_hours` / `multiple_days` | Not exactly one day of 24 distinct hours |
| `non_numeric` / `empty_column` | A KPI value is not a number, or a KPI has no values for the day |
| `out_of_order` | The day is older than data already ingested |
| `unknown_cell` / `model_missing` | The cell is not trained, or its files are incomplete |
| `file_too_large` / `not_csv` / `empty_file` | The upload itself is unusable |
| `backend_error` | The forecasting engine raised an unexpected error |

Uploading the same day twice is safe: the model does not change and the API answers `status: "unchanged"`.

## How forecasting works

Per cell and per KPI, `kpi_algorithm.py` trains three gradient-boosted models: one for the expected value and two quantile models for the low (10%) and high (90%) edges of the likely range. Features are seasonal: the same hour in previous weeks, recent medians and trends. KPIs that never change get a simple usual-value baseline.

Each night `run_night()`:

1. compares the new real values with every earlier forecast of those hours,
2. flags hours far outside the range as anomalies,
3. appends the day to history (anomalous hours are excluded from learning),
4. recalibrates its range, checks for drift, and retrains weekly, keeping the new model only if it beats the old one,
5. forecasts the next 7 days (168 hours).

PredictNOC displays those values as they are. See `Forecasting_Model.ipynb` for the method and its measured accuracy on the original data.

## How risk windows work

`backend/config/kpi_rules.json` holds one rule per KPI:

```json
"CQI Avg": { "direction": "below", "warning": 9.0, "critical": 7.0, "label": "CQI degradation" }
```

Each forecast hour is classified against its rule. Consecutive at-risk hours (at least `min_consecutive_hours`, bridging gaps of `merge_gap_hours`) become a **risk window**. A KPI with no rule is shown as **"Forecast available — threshold not configured"**; no threshold is invented for it (`Carrier Interference Avg` is left unconfigured to show this).

The shipped thresholds are **demo defaults, not approved Hutch engineering thresholds**. Review them with the RF/NOC team.

## How anomaly display works

Anomalies are decided by the ML algorithm, not by the app: an hour is abnormal when the real value falls far outside the range the model forecast one day ahead. The app shows those rows unchanged and adds a severity grade from `backend/config/severity_rules.json`:

```
score = (distance of the actual value beyond the nearest edge of the range) / scale
scale = max(range width, 1% of |expected|, 0.05)
score ≥ 5 → Critical     score ≥ 2.5 → High     otherwise → Medium
```

No root cause is claimed anywhere, because the system has no root-cause data.

## How business impact estimates work

The model predicts KPI values, never money. The Business Impact page is a separate simulator driven by `backend/config/business_assumptions.json`:

```
Incident exposure            = affected subscribers × impact per subscriber per hour × degradation duration
Avoidable service impact     = incident exposure × intervention effectiveness
Avoidable operational cost   = operational/SLA incident cost × intervention effectiveness
Potential avoidable impact   = avoidable service impact + avoidable operational cost
Portfolio total              = sum over predicted risk events
```

A *risk event* is one or more overlapping KPI risk windows on the same cell, so the same subscribers are not counted twice. Currency defaults to LKR and is set in the same file. Every figure is labelled:

> Estimated using configurable business assumptions — not actual Hutch financial data.

## Demo mode

`NEXT_PUBLIC_DEMO_MODE=true` makes the frontend read the JSON fixtures in `frontend/data/demo/` and **not call the backend at all**. A `DEMO DATA` badge is shown in the top bar and the sidebar. Use it to present the UI on a machine without Python.

- Demo data is never used as a fallback. With demo mode off, a failed request shows an error with a retry button.
- The fixtures are snapshots of real API responses. Regenerate them after retraining:

  ```bash
  cd backend
  python scripts/export_demo_fixtures.py
  ```
- In demo mode the upload flow is simulated and says so; downloads are unavailable.
- No demo data exists anywhere in the backend or the ML package.

## Environment variables

**Frontend** (`frontend/.env.local`)

| Variable | Default | Purpose |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | `http://localhost:8000` | FastAPI base URL |
| `NEXT_PUBLIC_DEMO_MODE` | `false` | `true` = bundled fixtures, no backend |

Both are read at build time. Restart `npm run dev` (or rebuild) after changing them.

**Backend** (shell environment or `backend/.env`)

| Variable | Default | Purpose |
|---|---|---|
| `KPI_STORE` | `backend/kpi_cells` | Trained cells and output CSVs |
| `PREDICTNOC_ML_DIR` | `backend/ml` | Folder containing the ML package |
| `PREDICTNOC_CORS_ORIGINS` | `http://localhost:3000,http://127.0.0.1:3000` | Allowed browser origins |
| `PREDICTNOC_MAX_UPLOAD_BYTES` | `2097152` | Upload size limit |
| `PREDICTNOC_UPLOAD_DIR` / `PREDICTNOC_DATA_DIR` / `PREDICTNOC_CONFIG_DIR` | `uploads` / `data` / `config` | Other folders |

## API

| Method | Route | Purpose |
|---|---|---|
| GET | `/api/health` | Engine status |
| GET | `/api/cells` | Trained cells with status and risk level |
| GET | `/api/cells/{cell_id}` | Cell detail, KPIs, self-learning events |
| GET | `/api/cells/{cell_id}/kpis` | KPIs with model type and risk rule |
| GET | `/api/cells/{cell_id}/forecast?kpi=` | Latest forecast, range, recent actuals, risk windows |
| POST | `/api/cells/{cell_id}/validate` | Check a daily CSV without changing anything |
| POST | `/api/predict/{cell_id}` | Upload a daily CSV and run `predict()` |
| GET | `/api/files/{cell_id}/{forecast\|ranges}` | Download generated CSVs |
| GET | `/api/dashboard` | Overview aggregates |
| GET | `/api/anomalies` | Anomalies with filters |
| POST | `/api/impact/calculate` | Business impact simulation |
| GET | `/api/config/business-assumptions` | Simulator defaults |
| GET | `/api/config/risk-rules` | KPI risk rules |

Errors always look like `{"error": {"code": "...", "message": "...", "details": ...}}`.

## Hackathon demo steps

Before the demo: start the backend and frontend, and download the sample CSV for one cell from **Data & Model**.

1. **Overview.** "Today NOC teams mainly react to KPI degradation. PredictNOC gives engineers visibility into what is likely to happen next."
2. **Cells Requiring Attention.** Click the top row (`Sector_2_4G`).
3. **Prediction Explorer.** "The model forecasts every KPI hourly for the next seven days and provides a likely range." Show the 168-hour graph and the NOW line.
4. **Risk window.** Point to a shaded window and its card. "Instead of waiting for degradation to happen, the NOC can investigate this cell before the predicted window."
5. **Anomaly Center.** Show actual vs expected for the abnormal hours.
6. **Business Impact.** "We then translate technical risk into estimated business impact using configurable business assumptions." Move a slider.
7. **Data & Model.** Select `Sector_2_4G`, drop its sample CSV, click **Run AI Forecast**. The page reports the abnormal observations it found and opens the updated forecast. This proves the dashboard is connected to the real Python ML pipeline.

Each cell has sample files for seven consecutive days, so step 7 can be repeated. To start again from a clean state, re-run `python scripts/setup_cells.py`.

## Troubleshooting

| Symptom | Fix |
|---|---|
| "Backend unreachable" in the UI | Start Uvicorn on port 8000, or correct `NEXT_PUBLIC_API_URL` and restart `npm run dev`. |
| Browser console shows a CORS error | Add the frontend origin to `PREDICTNOC_CORS_ORIGINS`. |
| "No trained cells yet" | Run `python scripts/setup_cells.py`. |
| `OpenBLAS error: Memory allocation still failed` while training | Too little free RAM. Train one cell at a time and close other applications; `set OPENBLAS_NUM_THREADS=1` helps. |
| `ModuleNotFoundError: kpi_algorithm` | Start the API from `backend/` as `uvicorn app.main:app`, so `app/config.py` can add `ml/` to the path. |
| `model_missing` for a cell | Its `.joblib` or `_template.csv` is missing or was saved by a different library version. Train it again. |
| `out_of_order` on upload | That day is already in the model's history. Upload the next expected day shown on the page. |
| Upload says "already ingested" | Expected for a repeated day; the forecast does not change. |
| A KPI shows "threshold not configured" | Add a rule for it in `backend/config/kpi_rules.json`. No restart needed. |
| Demo badge is showing but you want live data | Set `NEXT_PUBLIC_DEMO_MODE=false` and restart the frontend. |
