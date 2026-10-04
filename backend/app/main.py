"""
Hutch PredictNOC API.

    uvicorn app.main:app --reload --port 8000

A thin FastAPI layer over the existing forecasting package in ml/ (gui_link.py,
nightly_run.py, kpi_algorithm.py). Interactive docs: http://localhost:8000/docs
"""
from __future__ import annotations

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app import config, errors
from app.routes import cells, insights, predict

app = FastAPI(title="Hutch PredictNOC API", version=config.API_VERSION,
              description="AI-powered predictive network operations: forecasts, anomalies and risk windows.")

app.add_middleware(
    CORSMiddleware,
    allow_origins=config.CORS_ORIGINS,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition"],
)
errors.install(app)

for router in (insights.router, cells.router, predict.router):
    app.include_router(router, prefix="/api")


@app.get("/", include_in_schema=False)
def root():
    return {"name": "Hutch PredictNOC API", "docs": "/docs", "health": "/api/health"}
