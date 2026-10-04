# KPI Forecast – how to connect it to the GUI

Each cell (2G or 4G, any sector) has its own trained models. Every night the GUI gives a cell
its real 24 hours; the algorithm learns from them and returns the NEXT 7 DAYS for every KPI,
with a likely range and today's anomalies.

## Install
    pip install -r requirements.txt
Keep all .py files in the same folder.

## 1. Once per cell: train it (about 1 minute per cell)
```python
from gui_link import setup_cell
setup_cell("Sector_1_2G", "Sector_1_2G_Synthetic_1Year.csv")
setup_cell("Sector_1_4G", "Sector_1_4G_Synthetic_1Year.csv")
```
Trained cells are saved in the folder `kpi_cells/` (change with env variable KPI_STORE).
They survive restarts. `list_cells()` returns the cell IDs available (for a dropdown).

## 2. Every night: user uploads today's file in the GUI
```python
from gui_link import predict
result = predict("Sector_1_4G", "path/to/uploaded_today.csv")
```

### Input file format (same as the history files)
- One file per cell, 24 rows (one per hour), header row.
- First column `DateTime` like `10/1/2026 0:00`, then the same KPI columns as that cell's history.

### What `predict` returns (a Python dict)
| key | type | content |
|---|---|---|
| `forecast` | DataFrame, 168 rows | next 7 days hourly; index = DateTime; one column per KPI |
| `low` | DataFrame, 168 rows | lower edge of likely range (about 10% of real values fall below) |
| `high` | DataFrame, 168 rows | upper edge of likely range (about 10% fall above) |
| `anomalies` | DataFrame | today's abnormal hours: DateTime, KPI, actual, expected, low, high (empty = none) |
| `files` | dict | paths of the saved CSVs (forecast, ranges) in the same format as the input |

### Suggested display
- Cell dropdown (`list_cells()`), file upload, "Run" button.
- Per KPI: line chart of `forecast` with a shaded band between `low` and `high`.
- Anomaly table from `anomalies` (highlight in red).
- Download buttons for `files["forecast"]` and `files["ranges"]`.

### For a web GUI (React etc.): wrap it in an API, e.g. FastAPI
```python
from fastapi import FastAPI, UploadFile
import shutil
from gui_link import predict

app = FastAPI()

@app.post("/predict/{cell_id}")
async def run(cell_id: str, file: UploadFile):
    path = f"/tmp/{file.filename}"
    with open(path, "wb") as f:
        shutil.copyfileobj(file.file, f)
    r = predict(cell_id, path)
    as_json = lambda df: df.reset_index().astype(str).to_dict("records")
    return {"forecast": as_json(r["forecast"]), "low": as_json(r["low"]),
            "high": as_json(r["high"]), "anomalies": r["anomalies"].astype(str).to_dict("records")}
```

## Notes
- Uploading the same day twice is safe: duplicate hours are ignored.
- Days must be given in order (no skipping); a missing day just means that night is skipped.
- Each night the algorithm also checks its own errors, adjusts its range, and retrains itself
  weekly (a new model replaces the old one only if it is more accurate).
