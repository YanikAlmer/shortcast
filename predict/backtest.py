"""Rerunnable backtest: our slip forecast vs simple baselines.

Runs from the committed labels only (no API key, no network):

    python -m predict.backtest

10-fold cross-validation grouped by active substance: brands that list each
other as alternatives (e.g. Ketipinor, Biquetan, Seroquel Prolong) share a
fold, so a forecast never learns from the same upstream shortage. Each forecast is made "as of"
the stored capture date t0 and compared with what the live page showed at t1.

Compared:
  model            logistic slip model on notice features (model.py)  <- used in the product
  age x company    the simpler empirical-Bayes estimator (estimator.py)
  base rate        the training folds' slip rate, same for every notice
  trust the date   0% chance of slipping

Caveat printed with the result: labels come from one pair of captures, so a
company's "track record" is concurrent with the forecast, not strictly earlier.
"""
from __future__ import annotations

import json
import re
import sys
import zlib
from datetime import date, timedelta

from .estimator import SLIP_DECISION, SlipEstimator
from .labels import _alternatives_t0, load_labels, summary
from .model import SlipModel

FOLDS = 10
# "BIQUETAN depottabletti": an all-caps name, then a lowercase dosage form
PRODUCT_LINE = re.compile(r"^([A-ZÅÄÖ0-9][A-ZÅÄÖ0-9-]+)\s+[a-zåäö]")


def brier(ps: list[float], ys: list[bool]) -> float:
    return sum((p - y) ** 2 for p, y in zip(ps, ys)) / len(ys)


def auc(ps: list[float], ys: list[bool]) -> float:
    pos = [p for p, y in zip(ps, ys) if y]
    neg = [p for p, y in zip(ps, ys) if not y]
    return sum((a > b) + 0.5 * (a == b) for a in pos for b in neg) / (len(pos) * len(neg))


def substance_groups(rows: list[dict]) -> dict[str, str]:
    """Link brands that list each other as alternatives (same active substance).

    Pharmaca Fennica lists interchangeable and same-substance products next to a
    shortage, so KETIPINOR, BIQUETAN, SEROQUEL and QUETIAPIN end up in one group.
    Returns brand -> group id.
    """
    parent: dict[str, str] = {}

    def find(a: str) -> str:
        parent.setdefault(a, a)
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    def union(a: str, b: str) -> None:
        parent[find(a)] = find(b)

    for r in rows:
        find(r.get("brand") or r["url"])
    alts = _alternatives_t0()
    for r in rows:
        a = alts.get(r["url"])
        if not a:
            continue
        for ln in a["text"].splitlines():
            m = PRODUCT_LINE.match(ln.strip())
            if m:
                union(r.get("brand") or r["url"], m.group(1))
    return {b: find(b) for b in parent}


def make_fold_of(rows: list[dict]):
    groups = substance_groups(rows)
    return lambda r: zlib.crc32(groups[r.get("brand") or r["url"]].encode()) % FOLDS


def fold_of(r: dict) -> int:
    """Brand-only grouping (kept for comparison)."""
    return zlib.crc32((r.get("brand") or r["url"]).encode()) % FOLDS


def calibration(ps: list[float], ys: list[bool]) -> list[dict]:
    out = []
    for lo, hi in ((0, .15), (.15, .3), (.3, .5), (.5, .7), (.7, 1.01)):
        g = [(p, y) for p, y in zip(ps, ys) if lo <= p < hi]
        if g:
            out.append({"predicted": f"{lo:.0%}-{min(hi, 1):.0%}", "n": len(g),
                        "mean_predicted": round(sum(p for p, _ in g) / len(g), 2),
                        "observed": round(sum(y for _, y in g) / len(g), 2)})
    return out


def run(rows: list[dict]) -> dict:
    fold = make_fold_of(rows)
    ys, p_model, p_est, p_rate = [], [], [], []
    err_model, err_base = [], []
    false_delay = resolved_n = 0
    for k in range(FOLDS):
        train = [r for r in rows if fold(r) != k]
        test = [r for r in rows if fold(r) == k]
        if not test:
            continue
        mdl, est = SlipModel(train), SlipEstimator(train)
        rate = (sum(r["slipped"] for r in train) + 1) / (len(train) + 2)
        for r in test:
            pm = mdl.predict_row(r)
            f = est.predict(product=r["product"], package=r["package"], official_end=r["official_end_t0"],
                            company=r["company"], brand=r["brand"], today=date.fromisoformat(r["t0"]),
                            start=r["start"])
            ys.append(r["slipped"])
            p_model.append(pm)
            p_est.append(f.slip_probability)
            p_rate.append(rate)
            oe = date.fromisoformat(r["official_end_t0"])
            realistic = oe + timedelta(days=f.expected_slip_days) if pm >= SLIP_DECISION else oe
            if r["outcome"] in ("slipped", "held", "earlier"):  # same notice still listed: current end known
                truth = date.fromisoformat(r["end_t1"])
                err_model.append(abs((truth - realistic).days))
                err_base.append(abs((truth - oe).days))
            elif r["outcome"] == "resolved":
                resolved_n += 1
                if realistic.isoformat() > r["t1"]:
                    false_delay += 1  # we pushed the date past t1 but it had already ended

    flagged = [y for p, y in zip(p_model, ys) if p >= SLIP_DECISION]
    mae = lambda xs: round(sum(xs) / len(xs)) if xs else None
    full = SlipModel(rows)
    return {
        "validation": f"{FOLDS}-fold cross-validation grouped by active substance",
        "measured": summary(rows),
        "slip_probability": {
            "model": {"brier": round(brier(p_model, ys), 4), "auc": round(auc(p_model, ys), 3)},
            "age_x_company_estimator": {"brier": round(brier(p_est, ys), 4), "auc": round(auc(p_est, ys), 3)},
            "constant_base_rate": {"brier": round(brier(p_rate, ys), 4), "auc": 0.5},
            "trust_official_date": {"brier": round(brier([0.0] * len(ys), ys), 4), "auc": 0.5},
            "flagged_likely_to_slip": len(flagged),
            "precision_of_flags": round(sum(flagged) / len(flagged), 3) if flagged else None,
            "recall_of_flags": round(sum(flagged) / sum(ys), 3) if sum(ys) else None,
            "calibration": calibration(p_model, ys),
        },
        "end_date_error_days_on_still_short": {
            "n": len(err_model), "model_mae": mae(err_model), "trust_official_date_mae": mae(err_base),
        },
        "resolved_but_model_pushed_past_t1": f"{false_delay} of {resolved_n}",
        "model_weights_standardised": {k: round(w, 2) for k, w in full.weights()},
    }


def main() -> None:
    rows = load_labels()
    if not rows:
        sys.exit("no labels: run python -m predict.collect && python -m predict.labels")
    res = run(rows)
    m, s, e = res["measured"], res["slip_probability"], res["end_date_error_days_on_still_short"]
    print(json.dumps(res, indent=2))
    print()
    print(f"MEASURED: {m['slipped']} of {m['packages']} announced end dates slipped "
          f"(median {m['median_slip_months']} months, {m['pages']} products, Fimea data via Pharmaca Fennica, "
          f"Keenable stored vs live).")
    print(f"MEASURED: {m['official_end_passed_still_short']} of {m['official_end_passed']} packages whose "
          f"official end date had passed were still short.")
    print(f"BACKTEST ({res['validation']}): Brier / AUC  model {s['model']['brier']} / {s['model']['auc']}  |  "
          f"age x company {s['age_x_company_estimator']['brier']} / {s['age_x_company_estimator']['auc']}  |  "
          f"base rate {s['constant_base_rate']['brier']}  |  trust the date {s['trust_official_date']['brier']}. "
          f"Brier: lower is better; AUC: 0.5 = coin flip.")
    print(f"BACKTEST: of {s['flagged_likely_to_slip']} packs flagged 'likely to slip', "
          f"{s['precision_of_flags']:.0%} did; they cover {s['recall_of_flags']:.0%} of all slips.")
    if e["n"]:
        print(f"BACKTEST: end-date error on {e['n']} still-short packages: {e['model_mae']} days (model) "
              f"vs {e['trust_official_date_mae']} days (trust the date); but "
              f"{res['resolved_but_model_pushed_past_t1']} resolved packages were pushed past today.")
    print(f"NOTE: slips are measured over a {m['capture_gap_days'][0]}-{m['capture_gap_days'][-1]} day "
          f"capture gap, so slip sizes are bounded by that window.")
    print("CAVEATS: one before/after capture pair per page, so track records are concurrent, not strictly "
          "earlier; a shortage that slipped and then ended before today counts as 'resolved', not slipped "
          "(slip rate is a lower bound); sampled pages are those Keenable had stored, not a random sample of all notices.")


if __name__ == "__main__":
    main()
