"use client";

import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import { DEMO_MODE, type ApiError } from "@/lib/api";
import { useAsync } from "@/lib/hooks";
import type { CellSummary, Health } from "@/lib/types";
import { getCells, getHealth } from "@/services/cells";

interface AppData {
  demo: boolean;
  health: Health | null;
  healthError: ApiError | null;
  cells: CellSummary[] | null;
  cellsError: ApiError | null;
  loading: boolean;
  /** Re-read engine status and the cell list (e.g. after a new forecast). */
  refresh: () => void;
}

const AppDataContext = createContext<AppData | null>(null);

export function AppDataProvider({ children }: { children: ReactNode }) {
  const health = useAsync(getHealth, "health");
  const cells = useAsync(getCells, "cells");
  const reloadHealth = health.reload;
  const reloadCells = cells.reload;
  const refresh = useCallback(() => {
    reloadHealth();
    reloadCells();
  }, [reloadHealth, reloadCells]);

  const value = useMemo<AppData>(
    () => ({
      demo: DEMO_MODE,
      health: health.data,
      healthError: health.error,
      cells: cells.data,
      cellsError: cells.error,
      loading: health.loading || cells.loading,
      refresh,
    }),
    [health.data, health.error, health.loading, cells.data, cells.error, cells.loading, refresh],
  );
  return <AppDataContext.Provider value={value}>{children}</AppDataContext.Provider>;
}

export function useAppData(): AppData {
  const value = useContext(AppDataContext);
  if (!value) throw new Error("useAppData must be used inside <AppDataProvider>");
  return value;
}
