"""Settings for the CREEM dev tools: .env loading and the test-mode base URL.

Secrets come only from the environment or the repo's gitignored .env.
"""
from __future__ import annotations

import os

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# Test mode only. Live (api.creem.io) is refused in billing.creem.
TEST_API = "https://test-api.creem.io"


def _load_dotenv() -> None:
    """Read KEY=VALUE lines from the repo's .env without overriding the environment."""
    path = os.path.join(REPO, ".env")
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


def api_key() -> str | None:
    return os.environ.get("CREEM_API_KEY") or None


def var_dir() -> str:
    d = os.environ.get("BILLING_VAR_DIR") or os.path.join(REPO, "var")
    os.makedirs(d, exist_ok=True)
    return d
