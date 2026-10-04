"""Health, dashboard, anomalies, business impact and configuration routes."""
from __future__ import annotations

import importlib.util

import pandas as pd
from fastapi import APIRouter, Query

from app import config
from app.schemas.models import (AnomalyList, BusinessAssumptions, Dashboard, Health, ImpactRequest,
                                ImpactResponse, RiskRulesConfig)
from app.services import cells, dashboard, impact, ml_adapter, risk

router = APIRouter()


@router.get("/health", response_model=Health, tags=["health"])
def health():
    engine = "LightGBM" if importlib.util.find_spec("lightgbm") else "scikit-learn HistGradientBoosting"
    return {"status": "ok", "engine": "online", "ml_engine": engine, "cells_ready": len(ml_adapter.list_cells()),
            "version": config.API_VERSION, "server_time": pd.Timestamp.now(tz="UTC").isoformat()}


@router.get("/dashboard", response_model=Dashboard, tags=["dashboard"])
def get_dashboard():
    return dashboard.build()


@router.get("/anomalies", response_model=AnomalyList, tags=["anomalies"])
def get_anomalies(cell: str | None = None, technology: str | None = None, kpi: str | None = None,
                  severity: str | None = Query(None, pattern="^(medium|high|critical)$"),
                  date_from: str | None = None, date_to: str | None = None,
                  limit: int = Query(500, ge=1, le=5000)):
    """Abnormal KPI hours flagged by the ML algorithm, graded by the application severity rule."""
    everything = cells.all_anomalies()
    rows = cells.all_anomalies(cell, technology, kpi, severity, date_from, date_to)
    dates = sorted(x["datetime"][:10] for x in everything)
    return {"total": len(rows), "anomalies": rows[:limit],
            "filters": {"cells": ml_adapter.list_cells(),
                        "technologies": sorted({ml_adapter.technology_of(c) for c in ml_adapter.list_cells()}),
                        "kpis": sorted({x["kpi"] for x in everything}),
                        "severities": ["critical", "high", "medium"],
                        "first_date": dates[0] if dates else None, "last_date": dates[-1] if dates else None}}


@router.post("/impact/calculate", response_model=ImpactResponse, tags=["impact"])
def calculate_impact(body: ImpactRequest):
    inputs = body.model_dump(exclude={"use_predicted_durations"})
    return impact.calculate(inputs, body.use_predicted_durations)


@router.get("/config/business-assumptions", response_model=BusinessAssumptions, tags=["config"])
def business_assumptions():
    return impact.load_assumptions()


@router.get("/config/risk-rules", response_model=RiskRulesConfig, tags=["config"])
def risk_rules():
    cfg = risk.load_config()
    return {"settings": cfg.get("settings", {}), "units": cfg.get("units", {}),
            "rules": {k: risk.rule_for(k) for k in cfg.get("rules", {}) if risk.rule_for(k)}}
