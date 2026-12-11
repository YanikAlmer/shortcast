"""Sentinella consultations as an input to the Swiss flu forecast (ARC-87, part C). Rule: README.md here.

    <main>/.venv/Scripts/python -m experiments.sentinella.run [--idd <dir>] [--vintages <dir>] [--out <json>]

Reads BAG's IDD exports (`experiments/tslm/fetch_idd.load`), imports `pipeline/surge_model.py`
unchanged, and prints the national and regional tables. Writes nothing unless --out is given.

Variants (README): 0 the surge model as it is (pooled flu, COVID and RSV training rows, as the Swiss
backtest); 1 adds the consultations' growth term g_c; 2 uses g_c in place of the case growth term.
Variants 1 and 2 train only on rows that have g_c (flu rows with consultations), as the rule says.
"""
from __future__ import annotations

import argparse
import dataclasses
import json
import sys
import time
from datetime import date, timedelta
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "pipeline"))
import surge_model as m  # noqa: E402  (pipeline/ is not a package; imported, never edited)

from experiments.tslm import fetch_idd  # noqa: E402

HORIZON = 2
FIRST_SEASON = 2019
N_BOOT = 2000
SEED = 20261206
RIDGE = 1.0
# BAG's Sentinella regions as we know them; not confirmed on a BAG page (README).
REGION_CANTONS = {
    "region_1": ("GE", "NE", "VD", "VS"),
    "region_2": ("BE", "FR", "JU"),
    "region_3": ("AG", "BL", "BS", "SO"),
    "region_4": ("LU", "NW", "OW", "SZ", "UR", "ZG"),
    "region_5": ("AI", "AR", "GL", "SG", "SH", "TG", "ZH"),
    "region_6": ("GR", "TI"),
}
VARIANTS = ("v0", "v1", "v2")


@dataclasses.dataclass
class Item:
    region: str
    row: m.Row
    gc: float | None          # consultations' growth term at t (None: not known)


def consult_growth(series: m.Series, t: date, lag: int = 0) -> float | None:
    """g_c: the case growth term's form on consultations, weeks t-lag-3 .. t-lag only."""
    return m.growth(series, t - timedelta(weeks=lag))


def items(cases: dict[str, m.Series], consult: dict[str, m.Series], lag: int = 0) -> list[Item]:
    """Flu rows per region (surge_model.rows, pandemic season dropped) with their g_c."""
    out = []
    for region, series in cases.items():
        for r in m.rows({"flu": series}, HORIZON):
            if m.usable(r):
                out.append(Item(region, r, consult_growth(consult.get(region, {}), r.t, lag)))
    return out


def other_rows(data: dict[str, m.Series]) -> list[m.Row]:
    """COVID and RSV rows: part of the surge model's pooled training set (variant 0 only)."""
    return [r for r in m.rows({p: s for p, s in data.items() if p != "flu"}, HORIZON) if m.usable(r)]


def ridge(x: np.ndarray, y: np.ndarray, lam: float = RIDGE) -> np.ndarray:
    """No-intercept ridge least squares, the closed form surge_model.fit uses, for any number of terms."""
    return np.linalg.solve(x.T @ x + lam * np.eye(x.shape[1]), x.T @ y)


def fit(variant: str, train: list[Item], extra: list[m.Row]) -> np.ndarray:
    if variant == "v0":
        return np.array(m.fit([it.row for it in train] + extra))
    use = [it for it in train if it.gc is not None]
    y = np.array([it.row.y for it in use])
    if variant == "v1":
        x = np.array([[it.row.g, it.row.s, it.gc] for it in use])
    else:
        x = np.array([[it.gc, it.row.s] for it in use])
    return ridge(x, y)


def predict(variant: str, coef: np.ndarray, it: Item) -> float:
    gc = 0.0 if it.gc is None else it.gc     # a test row without consultations: no information
    if variant == "v0":
        return m.predict(list(coef), it.row)
    if variant == "v1":
        return float(coef[0] * it.row.g + coef[1] * it.row.s + coef[2] * gc)
    return float(coef[0] * gc + coef[1] * it.row.s)


def walk(its: list[Item], extra: list[m.Row] = (), variants=VARIANTS) -> dict:
    """Walk-forward by season like surge_model.backtest. Returns {variant: {(region, t): (y, y_hat)}}."""
    extra = list(extra)
    out = {v: {} for v in variants}
    last = max(m.season_of(it.row.t) for it in its)
    for season in range(FIRST_SEASON, last + 1):
        if season == m.PANDEMIC_SEASON:
            continue
        start = date.fromisocalendar(season, 27, 1)
        ok = lambda r: r.y is not None and r.t + timedelta(weeks=HORIZON) < start   # noqa: E731
        train = [it for it in its if ok(it.row)]
        ex = [r for r in extra if ok(r)]
        if len(train) + len(ex) < 50:
            continue
        test = [it for it in its if m.season_of(it.row.t) == season and it.row.y is not None and m.in_season(it.row.t)]
        for v in variants:
            coef = fit(v, train, ex)
            for it in test:
                out[v][(it.region, it.row.t)] = (it.row.y, predict(v, coef, it))
    return out


def mae(pred: dict, keys=None) -> float:
    keys = list(pred) if keys is None else keys
    return float(np.mean([abs(pred[k][0] - pred[k][1]) for k in keys]))


def boot(a: dict, b: dict, keys=None, n: int = N_BOOT, seed: int = SEED) -> dict:
    """MAE(a) - MAE(b), paired, ISO weeks (forecast dates t) as blocks; 2.5-97.5 percentile interval."""
    keys = sorted(a if keys is None else keys)
    weeks = sorted({t for _, t in keys})
    wi = {t: i for i, t in enumerate(weeks)}
    dsum, cnt = np.zeros(len(weeks)), np.zeros(len(weeks))
    for k in keys:
        dsum[wi[k[1]]] += abs(a[k][0] - a[k][1]) - abs(b[k][0] - b[k][1])
        cnt[wi[k[1]]] += 1
    rng = np.random.default_rng(seed)
    pick = rng.integers(0, len(weeks), size=(n, len(weeks)))
    res = dsum[pick].sum(1) / cnt[pick].sum(1)
    lo, hi = np.percentile(res, [2.5, 97.5])
    return {"rows": len(keys), "weeks": len(weeks), "diff": round(float(dsum.sum() / cnt.sum()), 4),
            "lo": round(float(lo), 4), "hi": round(float(hi), 4), "below_zero": bool(hi < 0)}


def region_cases(cantons: dict[str, m.Series], members: tuple[str, ...]) -> m.Series:
    """Sum of the cantons' weekly cases; a week counts only if every canton has a value."""
    out: m.Series = {}
    for wk in set().union(*(cantons.get(c, {}).keys() for c in members)):
        vals = [cantons.get(c, {}).get(wk) for c in members]
        out[wk] = None if any(v is None for v in vals) else float(sum(vals))
    return out


def by_season(pred: dict) -> dict:
    s = {}
    for (_, t), (y, yh) in pred.items():
        s.setdefault(m.season_of(t), []).append(abs(y - yh))
    return {k: (len(v), round(float(np.mean(v)), 3)) for k, v in sorted(s.items())}


def revisions(final: m.Series, vintages: Path) -> list[dict]:
    """Newest consultation week in each stored release against the value in the final file."""
    out = []
    for v in sorted(p for p in vintages.iterdir() if (p / "INFLUENZA_sentinella.csv").exists()):
        text = (v / "INFLUENZA_sentinella.csv").read_text(encoding="utf-8")
        old = fetch_idd.parse_export("INFLUENZA_sentinella", text)["CH"]["flu_consult"]
        wk = max(k for k, x in old.items() if x is not None)
        out.append({"release": v.name, "week": f"{wk:%G-W%V}", "then": old[wk], "now": final.get(wk),
                    "change": round(final[wk] / old[wk] - 1, 3) if final.get(wk) else None})
    return out


def run(idd: Path, vintages: Path | None = None) -> dict:
    t0 = time.perf_counter()
    data = fetch_idd.load(idd)
    nat = data["CH"]
    res: dict = {"data_version": fetch_idd.data_version(idd)}

    # national: the rule's comparison
    its = items({"CH": nat["flu"]}, {"CH": nat["flu_consult"]})
    extra = other_rows({p: s for p, s in nat.items() if p in ("covid", "rsv")})
    p = walk(its, extra)
    ref = m.backtest({p_: s for p_, s in nat.items() if p_ in ("flu", "covid", "rsv")}, horizon=HORIZON)
    assert len(p["v0"]) == ref["model_by_pathogen"]["flu"]["n"], "test rows differ from the Swiss backtest"
    assert round(mae(p["v0"]), 3) == ref["model_by_pathogen"]["flu"]["mae_log_ratio"], "variant 0 is not the surge model"
    with_gc = [k for k in p["v0"] if next(it.gc for it in its if it.row.t == k[1]) is not None]
    nat_res = {"rows": len(p["v0"]), "mae": {v: round(mae(p[v]), 4) for v in VARIANTS},
               "no_change": round(float(np.mean([abs(y) for y, _ in p["v0"].values()])), 4),
               "v1_minus_v0": boot(p["v1"], p["v0"]), "v2_minus_v0": boot(p["v2"], p["v0"]),
               "rows_with_gc": {"rows": len(with_gc), "mae": {v: round(mae(p[v], with_gc), 4) for v in VARIANTS},
                                "v1_minus_v0": boot(p["v1"], p["v0"], with_gc)},
               "by_season": {v: by_season(p[v]) for v in VARIANTS}}
    # not pre-registered: variant 0 fitted on the same flu rows as variant 1, to separate the term from
    # the change of training set (variants 1 and 2 cannot use the COVID and RSV rows)
    f0 = walk(its, (), ("v0",))["v0"]
    nat_res["diagnostic_v0_flu_only"] = {"mae": round(mae(f0), 4), "v1_minus_it": boot(p["v1"], f0)}
    # sensitivity: consultations one week older than the cases
    lag = walk(items({"CH": nat["flu"]}, {"CH": nat["flu_consult"]}, lag=1), extra, ("v0", "v1"))
    nat_res["lag1"] = {"mae_v1": round(mae(lag["v1"]), 4), "v1_minus_v0": boot(lag["v1"], lag["v0"])}
    res["national"] = nat_res

    # regional: pooled over the six Sentinella regions, reported apart
    cases = {r: region_cases({c: data.get(c, {}).get("flu", {}) for c in cs}, cs) for r, cs in REGION_CANTONS.items()}
    consult = {r: data[r]["flu_consult"] for r in REGION_CANTONS}
    rp = walk(items(cases, consult))
    res["regional"] = {"rows": len(rp["v0"]), "mae": {v: round(mae(rp[v]), 4) for v in VARIANTS},
                       "no_change": round(float(np.mean([abs(y) for y, _ in rp["v0"].values()])), 4),
                       "v1_minus_v0": boot(rp["v1"], rp["v0"]), "v2_minus_v0": boot(rp["v2"], rp["v0"]),
                       "per_region": {r: {v: round(mae({k: x for k, x in rp[v].items() if k[0] == r}), 4)
                                          for v in VARIANTS} for r in REGION_CANTONS},
                       "median_two_week_cases_in_season": {r: float(np.median([it.row.now for it in items({r: cases[r]}, {})
                                                                               if m.in_season(it.row.t)])) for r in REGION_CANTONS}}
    if vintages is not None and vintages.exists():
        res["revisions_newest_consult_week"] = revisions(nat["flu_consult"], vintages)
    res["runtime_seconds"] = round(time.perf_counter() - t0, 2)
    res["decision"] = "pursue" if nat_res["v1_minus_v0"]["below_zero"] else "do not pursue"
    return res


def show(res: dict) -> None:
    n = res["national"]
    print(f"BAG IDD data version {res['data_version']}; national flu rows {n['rows']}")
    print(f"MAE: v0 {n['mae']['v0']:.3f}  v1 {n['mae']['v1']:.3f}  v2 {n['mae']['v2']:.3f}  no change {n['no_change']:.3f}")
    for k in ("v1_minus_v0", "v2_minus_v0"):
        b = n[k]
        print(f"  {k}: {b['diff']:+.4f} (95% {b['lo']:+.4f} to {b['hi']:+.4f}), {b['weeks']} week blocks")
    print("  rows with g_c:", n["rows_with_gc"])
    print("  diagnostic, v0 fit on flu rows only:", n["diagnostic_v0_flu_only"])
    print("  lag 1:", n["lag1"])
    for v in ("v0", "v1"):
        print(f"  by season {v}: {n['by_season'][v]}")
    r = res["regional"]
    print(f"Regional rows {r['rows']}: MAE {r['mae']}, no change {r['no_change']}")
    print(f"  v1-v0 {r['v1_minus_v0']}\n  v2-v0 {r['v2_minus_v0']}\n  per region {r['per_region']}")
    print(f"  median in-season two-week cases {r['median_two_week_cases_in_season']}")
    for x in res.get("revisions_newest_consult_week", []):
        print("  revision", x)
    print(f"Decision (pre-registered rule): {res['decision']}. Run time {res['runtime_seconds']} s")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--idd", type=Path, default=fetch_idd.IDD_DIR)
    ap.add_argument("--vintages", type=Path, default=None)
    ap.add_argument("--out", type=Path, default=None)
    a = ap.parse_args()
    out = run(a.idd, a.vintages)
    show(out)
    if a.out:
        a.out.write_text(json.dumps(out, indent=1, default=str), encoding="utf-8")
