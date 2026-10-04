"""Central settings: every path and tunable the API layer uses lives here."""
from __future__ import annotations

import os
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]

# Optional backend/.env (KEY=value lines). Real environment variables win.
_env_file = BACKEND_DIR / ".env"
if _env_file.is_file():
    for _line in _env_file.read_text(encoding="utf-8").splitlines():
        _key, _sep, _value = _line.strip().partition("=")
        if _sep and _key and not _key.startswith("#"):
            os.environ.setdefault(_key.strip(), _value.strip())


def _path(env: str, default: Path) -> Path:
    raw = os.environ.get(env)
    p = Path(raw) if raw else default
    return p if p.is_absolute() else (BACKEND_DIR / p).resolve()


# The unmodified forecasting package (gui_link.py, nightly_run.py, kpi_algorithm.py).
ML_DIR = _path("PREDICTNOC_ML_DIR", BACKEND_DIR / "ml")
# Where trained cells (<cell>.joblib, <cell>_template.csv) and output CSVs are kept.
STORE_DIR = _path("KPI_STORE", BACKEND_DIR / "kpi_cells")
OUTPUT_DIR = STORE_DIR / "output"
UPLOAD_DIR = _path("PREDICTNOC_UPLOAD_DIR", BACKEND_DIR / "uploads")
DATA_DIR = _path("PREDICTNOC_DATA_DIR", BACKEND_DIR / "data")
DAILY_SAMPLE_DIR = DATA_DIR / "daily"
CONFIG_DIR = _path("PREDICTNOC_CONFIG_DIR", BACKEND_DIR / "config")

KPI_RULES_FILE = CONFIG_DIR / "kpi_rules.json"
SEVERITY_RULES_FILE = CONFIG_DIR / "severity_rules.json"
BUSINESS_ASSUMPTIONS_FILE = CONFIG_DIR / "business_assumptions.json"

CORS_ORIGINS = [o.strip() for o in os.environ.get(
    "PREDICTNOC_CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000").split(",") if o.strip()]

MAX_UPLOAD_BYTES = int(os.environ.get("PREDICTNOC_MAX_UPLOAD_BYTES", 2 * 1024 * 1024))
FORECAST_HORIZON_HOURS = 168
API_VERSION = "1.0.0"

# The ML modules import each other by flat name (`import nightly_run`), and saved cells are
# pickled against the module name `kpi_algorithm`, so the package folder must be importable.
if str(ML_DIR) not in sys.path:
    sys.path.insert(0, str(ML_DIR))
