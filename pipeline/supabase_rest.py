"""Minimal Supabase (PostgREST) client for the engine job. Standard library only.

The job authenticates with the project's service role key, which is read from the
environment (GitHub Actions secret). It is never printed or written to disk.
"""
from __future__ import annotations

import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request


class SupabaseError(RuntimeError):
    pass


class Supabase:
    def __init__(self, url: str | None = None, key: str | None = None):
        self.url = (url or os.environ.get("SUPABASE_URL", "")).rstrip("/")
        self.key = key or os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
        if not self.url or not self.key:
            raise SupabaseError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set")

    def _request(self, method: str, path: str, body=None, params: dict | None = None,
                 prefer: str | None = None, retries: int = 3):
        url = f"{self.url}/rest/v1/{path}"
        if params:
            url += "?" + urllib.parse.urlencode(params, safe=",.()*:")
        data = None if body is None else json.dumps(body, allow_nan=False, default=str).encode("utf-8")
        headers = {"apikey": self.key, "Authorization": f"Bearer {self.key}", "Content-Type": "application/json",
                   "Accept": "application/json"}
        if prefer:
            headers["Prefer"] = prefer
        last = None
        for attempt in range(retries):
            req = urllib.request.Request(url, data=data, method=method, headers=headers)
            try:
                with urllib.request.urlopen(req, timeout=120) as resp:
                    raw = resp.read()
                    return json.loads(raw) if raw else None
            except urllib.error.HTTPError as exc:
                detail = exc.read().decode("utf-8", "replace")[:800]
                if exc.code < 500:
                    raise SupabaseError(f"{method} {path}: HTTP {exc.code} {detail}") from None
                last = f"HTTP {exc.code} {detail}"
            except urllib.error.URLError as exc:
                last = str(exc.reason)
            time.sleep(2 * (attempt + 1))
        raise SupabaseError(f"{method} {path} failed: {last}")

    def rpc(self, fn: str, args: dict | None = None):
        return self._request("POST", f"rpc/{fn}", args or {})

    def select(self, table: str, params: dict):
        rows, offset = [], 0
        while True:
            page = self._request("GET", table, params={**params, "limit": 1000, "offset": offset})
            rows.extend(page or [])
            if not page or len(page) < 1000:
                return rows
            offset += 1000

    def upsert(self, table: str, rows: list[dict], on_conflict: str, chunk: int = 500):
        for i in range(0, len(rows), chunk):
            self._request("POST", table, rows[i:i + chunk], params={"on_conflict": on_conflict},
                          prefer="resolution=merge-duplicates,return=minimal")

    def update(self, table: str, filters: dict, values: dict):
        self._request("PATCH", table, values, params=filters, prefer="return=minimal")

    def delete(self, table: str, filters: dict):
        self._request("DELETE", table, params=filters, prefer="return=minimal")
