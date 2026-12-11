"""Minimal CREEM REST client for TEST MODE only (stdlib only).

Base URL https://test-api.creem.io, auth header `x-api-key`. The live host
api.creem.io is refused. Retries 429 and 5xx (and network errors) with a short
backoff so a webhook handler stays inside CREEM's 15 s delivery timeout.

Used by products as code (billing/catalog.py). Run against CREEM test mode on 3 Dec 2026.
"""
from __future__ import annotations

import json
import time
import urllib.error
import urllib.parse
import urllib.request

from . import config

LIVE_HOSTS = {"api.creem.io"}


class CreemError(RuntimeError):
    def __init__(self, status: int, code: str | None, message: str, body: object = None):
        super().__init__(f"CREEM HTTP {status} {code or ''}: {message}".strip())
        self.status, self.code, self.message, self.body = status, code, message, body


def _error_code(body: object) -> tuple[str | None, str]:
    """Customer-credits errors are `{"error": {"code": ..., "message": ...}}` (docs: CustomerCreditsErrorResponseDto).
    Other endpoints: shape not verified, so fall back to top-level `code` / `message`."""
    if isinstance(body, dict):
        err = body.get("error")
        if isinstance(err, dict):
            return err.get("code"), str(err.get("message") or err)
        msg = body.get("message")
        if isinstance(msg, list):
            msg = "; ".join(map(str, msg))
        return body.get("code"), str(msg or err or body)
    return None, str(body)[:300]


class Client:
    def __init__(self, api_key: str | None = None, base_url: str | None = None,
                 timeout: float = 4.0, retries: int = 2, max_backoff: float = 1.0):
        self.api_key = api_key or config.api_key()
        if not self.api_key:
            raise ValueError("CREEM_API_KEY is not set (billing runs offline without it)")
        base = (base_url or config.TEST_API).rstrip("/")
        host = urllib.parse.urlparse(base).hostname or ""
        if host in LIVE_HOSTS:
            raise ValueError("Refusing the live CREEM API; billing only talks to test-api.creem.io")
        self.base, self.timeout, self.retries, self.max_backoff = base, timeout, retries, max_backoff

    # -- transport ---------------------------------------------------------
    def request(self, method: str, path: str, body: dict | None = None,
                query: dict | None = None) -> tuple[dict, dict]:
        """Returns (json_body, headers with lower-case names). Raises CreemError."""
        url = self.base + path
        if query:
            url += "?" + urllib.parse.urlencode({k: v for k, v in query.items() if v is not None})
        data = json.dumps(body).encode() if body is not None else None
        # Cloudflare in front of test-api.creem.io bans the default "Python-urllib" agent (error 1010).
        headers = {"x-api-key": self.api_key, "Accept": "application/json", "User-Agent": "shortcast-billing/0.1"}
        if data is not None:
            headers["Content-Type"] = "application/json"
        for attempt in range(self.retries + 1):
            req = urllib.request.Request(url, data=data, headers=headers, method=method)
            try:
                with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                    raw = resp.read()
                    hdrs = {k.lower(): v for k, v in resp.headers.items()}
                    return (json.loads(raw) if raw else {}), hdrs
            except urllib.error.HTTPError as e:
                raw = e.read()
                try:
                    parsed: object = json.loads(raw)
                except ValueError:
                    parsed = raw.decode("utf-8", "replace")
                if (e.code == 429 or e.code >= 500) and attempt < self.retries:
                    wait = e.headers.get("Retry-After") if e.headers else None
                    time.sleep(min(float(wait) if wait and wait.replace(".", "", 1).isdigit()
                                   else 0.25 * 2 ** attempt, self.max_backoff))
                    continue
                code, msg = _error_code(parsed)
                raise CreemError(e.code, code, msg, parsed) from e
            except (urllib.error.URLError, TimeoutError) as e:
                if attempt < self.retries:
                    time.sleep(min(0.25 * 2 ** attempt, self.max_backoff))
                    continue
                raise CreemError(0, "network", str(e)) from e
        raise AssertionError("unreachable")

    # -- checkouts (verified: POST /v1/checkouts -> checkout_url) ------------
    def create_checkout(self, product_id: str, *, request_id: str | None = None,
                        success_url: str | None = None, units: int | None = None,
                        email: str | None = None, metadata: dict | None = None) -> dict:
        body: dict = {"product_id": product_id}
        if request_id:
            body["request_id"] = request_id
        if success_url:
            body["success_url"] = success_url
        if units:
            body["units"] = units
        if email:
            body["customer"] = {"email": email}
        if metadata:
            body["metadata"] = metadata
        return self.request("POST", "/v1/checkouts", body)[0]

    # -- products as code (verified: upsert by external_id, ?dry_run=true) ---
    def upsert_product(self, body: dict, dry_run: bool = False) -> dict:
        return self.request("POST", "/v1/products", body, {"dry_run": "true"} if dry_run else None)[0]
