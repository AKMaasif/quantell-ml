import { apiGet, apiUpload, DEMO_MODE } from "@/lib/api";
import type { ForecastSeries, PredictResponse, ValidationSummary } from "@/lib/types";
import { demoForecast, demoPredict, demoValidate } from "./demo";

const cellPath = (cellId: string) => `/api/cells/${encodeURIComponent(cellId)}`;

/** Latest 7-day forecast for one KPI with recent actuals, likely range and risk windows. */
export const getForecast = (cellId: string, kpi: string, historyHours = 168) =>
  DEMO_MODE
    ? demoForecast(cellId, kpi)
    : apiGet<ForecastSeries>(`${cellPath(cellId)}/forecast`, { kpi, history_hours: historyHours });

/** Check a daily CSV without changing the model. */
export const validateDailyFile = (cellId: string, file: File) =>
  DEMO_MODE ? demoValidate(cellId, file) : apiUpload<ValidationSummary>(`${cellPath(cellId)}/validate`, file);

/** Upload a daily CSV and run the real forecasting pipeline. */
export const runForecast = (cellId: string, file: File) =>
  DEMO_MODE
    ? demoPredict(cellId, file)
    : apiUpload<PredictResponse>(`/api/predict/${encodeURIComponent(cellId)}`, file);
