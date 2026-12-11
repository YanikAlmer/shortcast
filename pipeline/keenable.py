"""Small Keenable REST client (search, fetch, time machine, monitors) with the documented retry policy:
retry 408/429/5xx with backoff honouring Retry-After; never retry other 4xx; 402 stops the run."""
from __future__ import annotations

import os
import time
from typing import Any

import httpx

from db import ROOT  # noqa: F401  (loads .env)

BASE = os.environ.get("KEENABLE_API_URL", "https://api.keenable.ai")


class KeenableError(Exception):
    def __init__(self, status: int, body: dict):
        self.status, self.body = status, body
        super().__init__(f"{status} {body.get('code')}: {body.get('fix') or body.get('message')}")


class Keenable:
    def __init__(self, session_id: str = "shortcast-pipeline"):
        key = os.environ.get("KEENABLE_API_KEY")
        if not key:
            raise SystemExit("KEENABLE_API_KEY is not set in .env")
        self.http = httpx.Client(base_url=BASE, timeout=60,
                                 headers={"X-API-Key": key, "X-Keenable-Session-Id": session_id})
        self.calls = 0

    def _req(self, method: str, path: str, **kw) -> Any:
        for attempt in range(5):
            r = self.http.request(method, path, **kw)
            self.calls += 1
            if r.status_code < 300:
                return r.json() if r.content else None
            try:
                body = r.json()
            except ValueError:
                body = {"code": "non_json", "message": r.text[:200]}
            if r.status_code in (408, 429) or r.status_code >= 500:
                wait = float(r.headers.get("Retry-After") or body.get("retry_after_seconds") or 2 ** attempt)
                time.sleep(min(wait, 60))
                continue
            raise KeenableError(r.status_code, body)
        raise KeenableError(r.status_code, body)

    def search(self, query: str, **params) -> list[dict]:
        return self._req("POST", "/v1/search", json={"query": query, **params}).get("results", [])

    def fetch(self, urls: list[str], max_age_hours: float | None = None, prompt: str | None = None,
              schema: dict | None = None, max_chars: int | None = None) -> list[dict]:
        content: dict = {}
        if prompt:
            content["prompt"] = prompt
        if schema:
            content["schema"] = schema
        if max_chars:
            content["max_chars"] = max_chars
        body: dict = {"urls": urls}
        if content:
            body["content"] = content
        if max_age_hours is not None:
            body["retrieval"] = {"max_age_hours": max_age_hours}
        return self._req("POST", "/v1/fetch", json=body).get("results", [])

    def versions(self, url: str, collapse: str = "day", since: str | None = None) -> list[str]:
        """Time Machine: capture times of one URL (free in early access). Returns acquired_at strings, oldest first."""
        out, cursor = [], None
        while True:
            body: dict = {"url": url, "collapse": collapse, "limit": 1000}
            if since:
                body["from"] = since
            if cursor:
                body["cursor"] = cursor
            r = self._req("POST", "/v1/time-machine/versions", json=body)
            out += [v["acquired_at"] for v in r.get("versions", [])]
            cursor = r.get("next_cursor")
            if not r.get("has_more") or not cursor:
                return sorted(out)

    def tm_fetch(self, urls: list[str], as_of: str, max_chars: int | None = None) -> list[dict]:
        """Time Machine: pages as Keenable stored them at or before as_of. status: ok | not_captured | no_content | failed."""
        body: dict = {"urls": urls, "as_of": as_of}
        if max_chars:
            body["content"] = {"max_chars": max_chars}
        return self._req("POST", "/v1/time-machine/fetch", json=body).get("results", [])

    def tm_search(self, query: str, as_of: str, **params) -> list[dict]:
        """Time Machine: search the web as of a past moment. Nothing published or edited later can appear."""
        return self._req("POST", "/v1/time-machine/search", json={"query": query, "as_of": as_of, **params}).get("results", [])

    def monitors(self) -> list[dict]:
        r = self._req("GET", "/v1/monitors")
        return r.get("data") or r.get("monitors") or []

    def create_monitor(self, name: str, query: str, webhook_url: str | None = None, **search) -> dict:
        body: dict = {"name": name, "search": {"query": query, **search}}
        if webhook_url:
            body["webhook"] = {"url": webhook_url}
        return self._req("POST", "/v1/monitors", json=body, headers={"Idempotency-Key": f"shortcast-{name}"})

    def monitor_results(self, monitor_id: str, cursor: str | None = None, limit: int = 100) -> dict:
        """GET /v1/monitors/{id}/results → {data: [...], has_more, next_cursor}."""
        params: dict = {"limit": limit}
        if cursor:
            params["cursor"] = cursor
        return self._req("GET", f"/v1/monitors/{monitor_id}/results", params=params)
