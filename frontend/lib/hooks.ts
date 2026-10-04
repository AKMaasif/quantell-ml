"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "./api";

export interface AsyncState<T> {
  data: T | null;
  error: ApiError | null;
  loading: boolean;
  /** True while a reload is running and older data is still on screen. */
  refreshing: boolean;
  /** The last successfully loaded value, even if it belongs to an earlier key. */
  stale: T | null;
  reload: () => void;
}

export const toApiError = (e: unknown) =>
  e instanceof ApiError ? e : new ApiError("unexpected", e instanceof Error ? e.message : "Something went wrong.");

/**
 * Runs an async loader and tracks loading / success / error.
 * `key` identifies the request: when it changes the loader runs again and stale answers are dropped.
 * Pass `null` to skip loading (e.g. while a selection is still unknown).
 */
export function useAsync<T>(loader: () => Promise<T>, key: string | null): AsyncState<T> {
  const [state, setState] = useState<{ data: T | null; error: ApiError | null; key: string | null; tick: number }>({
    data: null,
    error: null,
    key: null,
    tick: -1,
  });
  const [tick, setTick] = useState(0);
  const loaderRef = useRef(loader);
  useEffect(() => {
    loaderRef.current = loader;
  });

  useEffect(() => {
    if (key === null) return;
    let cancelled = false;
    loaderRef
      .current()
      .then((data) => {
        if (!cancelled) setState({ data, error: null, key, tick });
      })
      .catch((e) => {
        if (!cancelled) setState({ data: null, error: toApiError(e), key, tick });
      });
    return () => {
      cancelled = true;
    };
  }, [key, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  const current = state.key === key;
  return {
    data: current ? state.data : null,
    error: current ? state.error : null,
    loading: key !== null && !current,
    refreshing: current && state.tick !== tick,
    stale: state.data,
    reload,
  };
}
