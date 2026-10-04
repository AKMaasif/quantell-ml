// The one place that talks HTTP to the FastAPI backend. Components never call fetch() directly;
// they go through services/*, which go through these helpers.

export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000").replace(/\/+$/, "");

// Demo mode is an explicit switch. It is never used as a fallback when a real request fails.
export const DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE === "true";

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 0,
    public details: unknown = null,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

type Params = Record<string, string | number | boolean | undefined | null>;

function buildUrl(path: string, params?: Params): string {
  const url = new URL(API_URL + path);
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, String(value));
  }
  return url.toString();
}

async function request<T>(path: string, init?: RequestInit, params?: Params): Promise<T> {
  let response: Response;
  try {
    response = await fetch(buildUrl(path, params), { cache: "no-store", ...init });
  } catch {
    throw new ApiError(
      "network_error",
      `Cannot reach the PredictNOC API at ${API_URL}. Check that the backend is running.`,
    );
  }
  if (!response.ok) {
    let body: { error?: { code?: string; message?: string; details?: unknown } } | null = null;
    try {
      body = await response.json();
    } catch {
      /* non-JSON error body */
    }
    throw new ApiError(
      body?.error?.code ?? "backend_error",
      body?.error?.message ?? `The backend returned an error (HTTP ${response.status}).`,
      response.status,
      body?.error?.details ?? null,
    );
  }
  return (await response.json()) as T;
}

export const apiGet = <T>(path: string, params?: Params) => request<T>(path, undefined, params);

export const apiPost = <T>(path: string, body: unknown) =>
  request<T>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

export function apiUpload<T>(path: string, file: File) {
  const form = new FormData();
  form.append("file", file);
  return request<T>(path, { method: "POST", body: form });
}

/** Absolute URL for a backend download link such as /api/files/<cell>/forecast. */
export const fileUrl = (path: string) => API_URL + path;
