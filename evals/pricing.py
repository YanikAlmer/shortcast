"""US dollars per million tokens, Anthropic list prices (Nov 2026). Cache writes at 1.25x input, reads at the listed rate."""
from __future__ import annotations

PRICES = {
    "claude-opus-5-5": {"input": 4.0, "output": 20.0, "cache_read": 0.20, "cache_write": 5.0},
    "claude-sonnet-5-5": {"input": 2.0, "output": 10.0, "cache_read": 0.10, "cache_write": 2.5},
    "claude-haiku-5-5": {"input": 0.10, "output": 0.50, "cache_read": 0.01, "cache_write": 0.125},
}


def cost(model: str, tokens: dict) -> float | None:
    p = PRICES.get(model)
    if p is None:
        return None
    return (tokens.get("input", 0) * p["input"] + tokens.get("output", 0) * p["output"]
            + tokens.get("cache_read", 0) * p["cache_read"] + tokens.get("cache_write", 0) * p["cache_write"]) / 1e6
