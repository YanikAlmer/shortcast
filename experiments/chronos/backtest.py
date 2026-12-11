"""Chronos-2 zero-shot on the surge model's test rows (ARC-28). Rule: docs/DECISIONS.md, 8 Dec 2026.

Run with the Chronos venv (not the main .venv), from the repository root:

    <venv>/Scripts/python -m experiments.chronos.backtest --variant G --country FI
    ... --variant U --country CH
    ... --variant C            # Switzerland, wastewater test cases of experiments/tslm/ww_cases
    ... --device cuda          # only if the CPU is too slow (check nvidia-smi first)

Variants (one forecast call per week t; every input ends at week t):
    U  each series alone (a batch of independent univariate items, cross_learning off)
    G  all series of the country as one multivariate item (primary)
    C  G plus the plant's wastewater as a past covariate: weekly mean of the samples, last week = t-1
       (samples dated on or before t_end - 7 days, what BAG's Wednesday release holds)

Output: <data>/chronos/pred_<variant>_<country>.jsonl, one line per series and week t, with the
10/50/90% quantiles for steps 1-4 (t+1..t+4). Safe to resume: weeks already written are skipped.
Compute numbers go to <data>/chronos/compute_<variant>_<country>.json.
"""
from __future__ import annotations

import argparse
import json
import math
import time
from datetime import date, timedelta
from pathlib import Path
from typing import Callable, Sequence

import numpy as np

from experiments.chronos import rows as R

MODEL_ID = "amazon/chronos-2"
STEPS = 4
QUANTILES = (0.1, 0.5, 0.9)
K = R.m.K

# predict_fn(items, prediction_length) -> one array per item, shape (n_variates, STEPS, len(QUANTILES))
PredictFn = Callable[[list], list]


# ------------------------------------------------------------------ inputs (pure, tested)

def week_range(first: date, last: date) -> list[date]:
    n = (last - first).days // 7
    return [first + timedelta(weeks=i) for i in range(n + 1)]


def first_week(series_map: dict[str, R.m.Series]) -> date:
    return min(min(s) for s in series_map.values() if s)


def context(series: R.m.Series, start: date, t: date) -> np.ndarray:
    """Values for the weeks start..t (missing or None -> NaN). Nothing after t is read."""
    return np.array([np.nan if series.get(w) is None else float(series[w]) for w in week_range(start, t)],
                    dtype=np.float64)


def trim_leading_nan(x: np.ndarray) -> np.ndarray:
    known = np.flatnonzero(~np.isnan(x))
    return x[known[0]:] if known.size else x[:0]


def ww_weekly(samples: dict[date, float], start: date, t: date) -> np.ndarray:
    """Past covariate aligned with context(start, t): mean of the samples dated in each ISO week,
    for weeks up to t-1 only (samples dated <= t_end - 7 days = the Sunday of week t-1); NaN otherwise."""
    cut = t - timedelta(days=1)
    out = []
    for w in week_range(start, t):
        vals = [v for d, v in samples.items() if w <= d <= w + timedelta(days=6) and d <= cut]
        out.append(float(np.mean(vals)) if vals else np.nan)
    return np.array(out, dtype=np.float64)


def items_for_week(variant: str, series_map: dict[str, R.m.Series], keys: Sequence[str], t: date,
                   covariates: Sequence[np.ndarray] | None = None) -> tuple[list, list[list[str]]]:
    """Model inputs for week t and, per item, the series keys its output rows belong to."""
    if variant == "U":
        items, owners = [], []
        for k in keys:
            x = trim_leading_nan(context(series_map[k], first_week({k: series_map[k]}), t))
            if x.size and not np.isnan(x).all():
                items.append(x)
                owners.append([k])
        return items, owners
    start = first_week(series_map)
    group = np.stack([context(series_map[k], start, t) for k in keys])
    if variant == "G":
        return [group], [list(keys)]
    if variant == "C":
        return ([{"target": group, "past_covariates": {"ww": cov}} for cov in covariates],
                [list(keys) for _ in covariates])
    raise ValueError(variant)


def forecast_week(predict: PredictFn, variant: str, series_map: dict[str, R.m.Series], keys: Sequence[str], t: date,
                  covariates: Sequence[np.ndarray] | None = None) -> list[dict[str, np.ndarray]]:
    """Per item: {series key: array (STEPS, len(QUANTILES))}."""
    items, owners = items_for_week(variant, series_map, keys, t, covariates)
    if not items:
        return []
    outs = predict(items)
    return [{k: np.asarray(o[i]) for i, k in enumerate(ks)} for o, ks in zip(outs, owners)]


def to_target(q: Sequence[Sequence[float]], now: float, steps: Sequence[int]) -> dict:
    """q: STEPS x (q10, q50, q90). Medians clipped at 0, summed over `steps` (1-based), surge_model.target's formula.
    Band = sum of the clipped per-step 10% and 90% quantiles (exact only if the steps move together)."""
    pick = [q[s - 1] for s in steps]
    nxt = sum(max(p[1], 0.0) for p in pick)
    return {"y_hat": math.log((nxt + K) / (now + K)), "nxt_hat": nxt,
            "lo": sum(max(p[0], 0.0) for p in pick), "hi": sum(max(p[2], 0.0) for p in pick)}


# ------------------------------------------------------------------ model

class Model:
    """Chronos-2 with timing. Loaded once; deterministic (quantile head, no sampling)."""

    def __init__(self, device: str = "cpu"):
        import torch
        from chronos import Chronos2Pipeline
        self.torch, self.device = torch, device
        t0 = time.perf_counter()
        self.pipe = Chronos2Pipeline.from_pretrained(MODEL_ID, device_map=device)
        self.load_seconds = time.perf_counter() - t0
        self.calls, self.series, self.seconds = 0, 0, 0.0

    def __call__(self, items: list) -> list:
        t0 = time.perf_counter()
        with self.torch.inference_mode():
            qs, _ = self.pipe.predict_quantiles(items, prediction_length=STEPS, quantile_levels=list(QUANTILES),
                                                batch_size=256, cross_learning=False)
        self.seconds += time.perf_counter() - t0
        self.calls += 1
        out = [q.float().cpu().numpy() for q in qs]
        self.series += sum(o.shape[0] for o in out)
        return out


# ------------------------------------------------------------------ runs

def out_dir() -> Path:
    d = R.data_root() / "chronos"
    d.mkdir(parents=True, exist_ok=True)
    return d


def pred_path(variant: str, country: str) -> Path:
    return out_dir() / f"pred_{variant}_{country}.jsonl"


def done_ids(path: Path) -> set[str]:
    if not path.exists():
        return set()
    return {json.loads(l)["id"] for l in path.read_text(encoding="utf-8").splitlines() if l.strip()}


def country_series(country: str) -> dict[str, R.m.Series]:
    return R.fi_series(R.load_fi()) if country == "FI" else R.ch_series(R.load_ch())


def needed_weeks(country: str) -> dict[date, set[str]]:
    """Every week t with a test row at horizon 2 or 4 (rule rows and the rows reported apart),
    plus, in Switzerland, the weeks of the wastewater test cases."""
    out: dict[date, set[str]] = {}
    for h in (2, 4):
        for r in R.test_rows(country, h):
            out.setdefault(r.t, set()).add(r.key)
    if country == "CH":
        for c in ww_test_cases():
            out.setdefault(date.fromisoformat(c["day_end"]) - timedelta(days=6), set()).add(ww_key(c))
    return out


def ww_key(case: dict) -> str:
    return f"{case['cases_region']}:{case['pathogen']}"


def ww_test_cases() -> list[dict]:
    """experiments/tslm/ww_cases' test split, the usable cases (in season, no recent method change)."""
    f = R.data_root() / "tslm" / "ww" / "test_all.jsonl"
    cases = [json.loads(l) for l in f.read_text(encoding="utf-8").splitlines() if l.strip()]
    return [c for c in cases if c["in_season"] and not c["method_change_recent"]]


def _row(pid: str, country: str, key: str, t: date, variant: str, q: np.ndarray, **extra) -> dict:
    return {"id": pid, "country": country, "key": key, "t": t.isoformat(), "variant": variant,
            "q10": [round(float(v), 4) for v in q[:, 0]], "q50": [round(float(v), 4) for v in q[:, 1]],
            "q90": [round(float(v), 4) for v in q[:, 2]], **extra}


def run(variant: str, country: str, device: str = "cpu", limit: int | None = None) -> dict:
    import psutil
    proc = psutil.Process()
    t_start = time.perf_counter()
    series_map = country_series(country)
    keys = sorted(series_map)
    path = pred_path(variant, country)
    have = done_ids(path)
    model = Model(device)
    peak_rss = proc.memory_info().rss
    weeks = needed_weeks(country)
    written = 0
    with path.open("a", encoding="utf-8") as f:
        if variant in ("U", "G"):
            todo = [t for t in sorted(weeks) if any(f"{country}|{k}|{t.isoformat()}" not in have for k in weeks[t])]
            for t in todo[:limit]:
                res = forecast_week(model, variant, series_map, keys, t)
                for item in res:
                    for k, q in item.items():
                        if k in weeks[t]:
                            f.write(json.dumps(_row(f"{country}|{k}|{t.isoformat()}", country, k, t, variant, q)) + "\n")
                            written += 1
                f.flush()
                peak_rss = max(peak_rss, proc.memory_info().rss)
        elif variant == "C":
            plants = __import__("experiments.tslm.fetch_ww", fromlist=["load"]).load(R.idd_dir())
            by_week: dict[date, list[dict]] = {}
            for c in ww_test_cases():
                if c["id"] not in have:
                    by_week.setdefault(date.fromisoformat(c["day_end"]) - timedelta(days=6), []).append(c)
            start = first_week(series_map)
            for t in sorted(by_week)[:limit]:
                cases = by_week[t]
                covs = [ww_weekly(_plant(plants, c).value, start, t) for c in cases]
                res = forecast_week(model, "C", series_map, keys, t, covs)
                for c, item in zip(cases, res):
                    k = ww_key(c)
                    f.write(json.dumps(_row(c["id"], country, k, t, variant, item[k], case=c["id"])) + "\n")
                    written += 1
                f.flush()
                peak_rss = max(peak_rss, proc.memory_info().rss)
    compute = {"variant": variant, "country": country, "device": device, "load_seconds": round(model.load_seconds, 2),
               "calls": model.calls, "series_forecast": model.series, "model_seconds": round(model.seconds, 2),
               "seconds_per_call": round(model.seconds / max(model.calls, 1), 4),
               "seconds_per_series": round(model.seconds / max(model.series, 1), 5),
               "rows_written": written, "total_seconds": round(time.perf_counter() - t_start, 1),
               "peak_rss_mb": round(peak_rss / 2**20), "n_series_in_group": len(keys),
               "torch_threads": model.torch.get_num_threads()}
    if device.startswith("cuda"):
        compute["peak_gpu_mb"] = round(model.torch.cuda.max_memory_allocated() / 2**20)
    (out_dir() / f"compute_{variant}_{country}_{device.split(':')[0]}.json").write_text(json.dumps(compute, indent=2), encoding="utf-8")
    return compute


def _plant(plants: dict, case: dict):
    virus = {v: k for k, v in __import__("experiments.tslm.fetch_ww", fromlist=["SHORT"]).SHORT.items()}[case["virus"]]
    return plants[(case["plant"], virus)]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--variant", choices=("U", "G", "C"), required=True)
    ap.add_argument("--country", choices=("FI", "CH"), default="CH")
    ap.add_argument("--device", default="cpu")
    ap.add_argument("--limit", type=int, help="at most this many weeks (smoke test)")
    a = ap.parse_args()
    if a.variant == "C" and a.country != "CH":
        ap.error("C is Switzerland only")
    print(json.dumps(run(a.variant, a.country, a.device, a.limit), indent=2))


if __name__ == "__main__":
    main()
