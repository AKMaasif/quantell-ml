import { apiGet, DEMO_MODE } from "@/lib/api";
import type { CellDetail, CellSummary, Health } from "@/lib/types";
import { demoCellDetail, demoCells, demoHealth } from "./demo";

export const getHealth = () => (DEMO_MODE ? demoHealth() : apiGet<Health>("/api/health"));

export const getCells = () =>
  DEMO_MODE ? demoCells() : apiGet<{ cells: CellSummary[] }>("/api/cells").then((r) => r.cells);

/** Cell summary plus its KPIs (with model type and risk rule) and self-learning events. */
export const getCellDetail = (cellId: string) =>
  DEMO_MODE ? demoCellDetail(cellId) : apiGet<CellDetail>(`/api/cells/${encodeURIComponent(cellId)}`);
