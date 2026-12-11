"""Minimal Keenable REST client (stdlib only).

Uses KEENABLE_API_KEY when set; otherwise falls back to the keyless /public
endpoints, which need an X-Keenable-Title header (KEENABLE_APP_TITLE, default
"Shortcast"). Keyless limits: 1,000 requests/hour and 10/s per IP.
"""
from __future__ import annotations

import json
import os
import time
import urllib.error
import urllib.request

BASE = os.environ.get("KEENABLE_API_URL", "https://api.keenable.ai").rstrip("/")
TITLE = os.environ.get("KEENABLE_APP_TITLE", "Shortcast")


def _load_dotenv() -> None:
    """Read KEY=VALUE lines from the repo's .env without overriding the environment."""
    path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".env")
    if not os.path.exists(path):
        return
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            line = line.split("#", 1)[0].strip()
            if "=" in line:
                k, v = line.split("=", 1)
                if v.strip():
                    os.environ.setdefault(k.strip(), v.strip())


_load_dotenv()


def _key() -> str | None:
    return os.environ.get("KEENABLE_API_KEY") or None


def _post(path: str, body: dict, retries: int = 3) -> dict:
    key = _key()
    url = f"{BASE}{path}" if key else f"{BASE}{path}/public"
    headers = {"Content-Type": "application/json"}
    if key:
        headers["X-API-Key"] = key
    else:
        headers["X-Keenable-Title"] = TITLE
    data = json.dumps(body).encode()
    for attempt in range(retries + 1):
        req = urllib.request.Request(url, data=data, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=90) as resp:
                return json.loads(resp.read())
        except urllib.error.HTTPError as e:
            if e.code == 429 and attempt < retries:
                wait = float(e.headers.get("Retry-After") or 2 ** attempt)
                time.sleep(min(wait, 60))
                continue
            raise RuntimeError(f"Keenable {path} HTTP {e.code}: {e.read()[:300]!r}") from e
        except (urllib.error.URLError, TimeoutError):
            if attempt < retries:
                time.sleep(2 ** attempt)
                continue
            raise
    raise RuntimeError("unreachable")


def search(query: str, **params) -> list[dict]:
    """POST /v1/search. Returns results with title, url, snippet, acquired_at."""
    return _post("/v1/search", {"query": query, **params}).get("results", [])


def fetch(urls: list[str], max_age_hours: int | None = None, **content) -> list[dict]:
    """POST /v1/fetch. max_age_hours: 0 = live, -1 = Keenable's stored copy only."""
    batch = 20 if _key() else 10
    out: list[dict] = []
    for i in range(0, len(urls), batch):
        body: dict = {"urls": urls[i : i + batch]}
        if content:
            body["content"] = content
        if max_age_hours is not None:
            body["retrieval"] = {"max_age_hours": max_age_hours}
        out.extend(_post("/v1/fetch", body).get("results", []))
    return out
