"""Model calls through Claude Code's print mode (`claude -p`), on the Claude subscription.

The same call the early-warning scout and the TSLM readers make (experiments/tslm/README.md): JSON output
forced by a schema, no tools, no MCP servers, no settings, no session saved, in an empty temporary directory,
with ANTHROPIC_API_KEY and ANTHROPIC_AUTH_TOKEN removed from the subprocess so nothing is billed to the API.
The prompt goes in on stdin (Windows caps a command line at 32,767 characters; five chunks can exceed it).

Every call is counted in `LOG` (seconds, tokens), so a run can report what it used.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import tempfile
import threading

ANSWER_MODEL = os.environ.get("RAG_ANSWER_MODEL", "claude-sonnet-5-5")
SELECT_MODEL = os.environ.get("RAG_SELECT_MODEL", "claude-haiku-5-5")     # picks the sources (picker.py)
REVIEW_MODEL = os.environ.get("RAG_REVIEW_MODEL", "claude-sonnet-5-5")   # the condition check (review.py)
JUDGE_MODEL = os.environ.get("RAG_JUDGE_MODEL", "claude-opus-5-5")
USAGE_KEYS = ("input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens", "output_tokens")
LIMIT_ERROR = re.compile(r"rate.?limit|usage limit|limit reached|too many requests|\b429\b|overloaded", re.I)
LOG: list[dict] = []
_lock = threading.Lock()


class RateLimited(RuntimeError):
    """The subscription's limit was reached: stop, do not retry in a loop."""


def clean_env() -> dict[str, str]:
    return {k: v for k, v in os.environ.items() if k not in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN")}


def call(prompt: str, schema: dict, system: str, model: str = ANSWER_MODEL, timeout: float = 300,
         purpose: str = "") -> dict:
    """One call. Returns {"output": the structured output, "seconds", "tokens": {...}, "model"}."""
    exe = shutil.which("claude")
    if not exe:
        raise RuntimeError("the `claude` command (Claude Code) is not on the PATH")
    cmd = [exe, "-p", "--model", model, "--output-format", "json", "--system-prompt", system, "--tools", "",
           "--strict-mcp-config", "--no-session-persistence", "--setting-sources", "",
           "--json-schema", json.dumps(schema)]
    with tempfile.TemporaryDirectory(prefix="rag-claude-") as cwd:
        p = subprocess.run(cmd, input=prompt, capture_output=True, text=True, encoding="utf-8",
                           env=clean_env(), cwd=cwd, timeout=timeout)
    try:
        out = json.loads(p.stdout)
    except json.JSONDecodeError:
        text = (p.stdout.strip() or p.stderr.strip())[:300]
        raise (RateLimited if LIMIT_ERROR.search(text) else RuntimeError)(f"exit {p.returncode}: {text!r}")
    if out.get("is_error") or out.get("subtype") != "success":
        text = f"{out.get('subtype')} {out.get('api_error_status')} {str(out.get('result'))[:300]}"
        raise (RateLimited if LIMIT_ERROR.search(text) or out.get("api_error_status") == 429 else RuntimeError)(text)
    so = out.get("structured_output")
    if not isinstance(so, dict):
        raise RuntimeError(f"no structured output: {str(out.get('result'))[:200]}")
    usage = out.get("usage") or {}
    rec = {"purpose": purpose, "model": model, "seconds": round((out.get("duration_ms") or 0) / 1000, 3),
           "tokens": {k: int(usage.get(k) or 0) for k in USAGE_KEYS}}
    with _lock:
        LOG.append(rec)
    return {"output": so, **rec}


def usage(res: dict) -> dict:
    """What one call used, for the `calls` list of an answer."""
    return {"purpose": res.get("purpose"), "model": res.get("model"), "seconds": res.get("seconds"),
            "tokens": res.get("tokens")}


def totals(log: list[dict] | None = None) -> dict:
    """Calls, seconds and tokens of the calls made so far (or of the given records)."""
    log = LOG if log is None else log
    tokens = {k: sum(r["tokens"].get(k, 0) for r in log) for k in USAGE_KEYS}
    return {"calls": len(log), "seconds": round(sum(r["seconds"] for r in log), 1), "tokens": tokens,
            "tokens_total": sum(tokens.values())}
