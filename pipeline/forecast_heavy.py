"""Onset forecast, full-compute version (runs on a Verda CPU instance; works anywhere, just slower).

Same features, labels and output as forecast_onset.py, but with the compute a laptop run skips:
  1. Rolling-origin backtest over several weekly test windows (not one), each trained only on earlier windows.
  2. Model selection over a grid (gradient boosting, random forest, logistic regression) on the OLDER windows only;
     the chosen model is then scored once on the latest window, so the reported number is not tuned on itself.
  3. Seed ensemble (10 seeds) for the published forecast.
  4. Uncertainty: bootstrap 95% intervals for AUC and top-100 hits, plus the random-list expectation and the
     probability that a random list does as well (hypergeometric), so "caught 12 of 160" can be read honestly.

With --publish it writes one model_run (kind 'onset') and its forecasts; the app shows whichever run is newest. Without
--publish it is a dry run: it reads the database read-only, prints the metrics and writes nothing (ARC-103).

Run: .venv/bin/python pipeline/forecast_heavy.py [--jobs N] [--boot 2000] [--publish]
--jobs defaults to 2 because this machine crashes under an all-core load (ARC-115); pass --jobs -1 on a Verda instance.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import pickle
import platform
import time
from contextlib import nullcontext
from itertools import product

os.environ.setdefault("OMP_NUM_THREADS", "2")  # as in forecast_onset.py, before numpy and sklearn load

import numpy as np
import pandas as pd
from joblib import Parallel, delayed
from psycopg.types.json import Jsonb
from scipy.stats import hypergeom
from sklearn.ensemble import HistGradientBoostingClassifier, RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, roc_auc_score
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from db import connect, log
from forecast_onset import BASE_FEATURES, FEATURES, H, TOP_N, features, load, topn_stats

JOBS = 2             # parallel fits by default (ARC-115)
ORIGINS = 4          # weekly test windows: latest (reported) + 3 older (model selection)
SEEDS = 10
HISTORY = (3, 6, 10)  # how many fortnightly training cutoffs to use (older labels are less complete: Fimea drops ended shortages)
SETS = {"all": FEATURES, "no_keenable": BASE_FEATURES}


def candidates() -> dict[str, callable]:
    c = {}
    for lr, leaves, it in product((0.03, 0.1), (7, 15, 31), (300,)):
        c[f"hgb_lr{lr}_l{leaves}_i{it}"] = lambda s, lr=lr, leaves=leaves, it=it: HistGradientBoostingClassifier(
            learning_rate=lr, max_leaf_nodes=leaves, max_iter=it, class_weight="balanced", random_state=s)
    for depth, leaf in ((10, 20), (None, 20)):
        c[f"rf_d{depth}_m{leaf}"] = lambda s, depth=depth, leaf=leaf: RandomForestClassifier(
            n_estimators=400, max_depth=depth, min_samples_leaf=leaf, class_weight="balanced_subsample", n_jobs=1, random_state=s)
    c["logreg_C1.0"] = lambda s: make_pipeline(StandardScaler(), LogisticRegression(C=1.0, class_weight="balanced", max_iter=2000))
    return c


def window(cache: dict, T: pd.Timestamp, hist: int) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Train on `hist` fortnightly cutoffs whose label windows close before T; test at T."""
    tr = pd.concat([cache[T - pd.Timedelta(days=H + 14 * j)] for j in range(hist)])
    return tr[tr["eligible"]], cache[T][cache[T]["eligible"]]


def arrays(tr: pd.DataFrame, te: pd.DataFrame, cols: list[str]):
    """Only what a fit needs, so parallel workers get small numpy arrays instead of whole frames."""
    return tr[cols].to_numpy(float), tr["label"].to_numpy(), te[cols].to_numpy(float)


def score(make, Xtr: np.ndarray, ytr: np.ndarray, Xte: np.ndarray, seed: int = 0) -> np.ndarray:
    return make(seed).fit(Xtr, ytr).predict_proba(Xte)[:, 1]


def evaluate(y: np.ndarray, s: np.ndarray) -> dict:
    top = np.argsort(-s, kind="stable")[:TOP_N]
    return {"auc": roc_auc_score(y, s), "ap": average_precision_score(y, s), "hits": int(y[top].sum())}


def bootstrap(y: np.ndarray, model: np.ndarray, base: np.ndarray, n: int, seed: int = 0) -> dict:
    """Resample test packs with replacement; top-k hits are scaled to the original list share (k/N)."""
    rng = np.random.default_rng(seed)
    N, out = len(y), {"auc": [], "auc_baseline": [], "hits": [], "hits_baseline": []}
    for _ in range(n):
        i = rng.integers(0, N, N)
        if y[i].sum() == 0:
            continue
        out["auc"].append(roc_auc_score(y[i], model[i]))
        out["auc_baseline"].append(roc_auc_score(y[i], base[i]))
        out["hits"].append(y[i][np.argsort(-model[i], kind="stable")[:TOP_N]].sum())
        out["hits_baseline"].append(y[i][np.argsort(-base[i], kind="stable")[:TOP_N]].sum())
    return {k: [round(float(np.percentile(v, 2.5)), 3), round(float(np.percentile(v, 97.5)), 3)] for k, v in out.items()}


def load_inputs(conn, dump: str | None) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """The three frames load() reads. From a pickle dump when given, else from the database. Without a write
    connection (dry run) the database is read in its own read-only session, so a dry run cannot write."""
    if dump:
        with open(dump, "rb") as f:
            return tuple(pickle.load(f)[:3])
    if conn is not None:
        return load(conn)
    with connect() as ro:
        ro.execute("set default_transaction_read_only = on")
        return load(ro)


def main(argv: list[str] | None = None) -> dict:
    ap = argparse.ArgumentParser()
    ap.add_argument("--jobs", type=int, default=JOBS)
    ap.add_argument("--boot", type=int, default=2000)
    ap.add_argument("--publish", action="store_true", help="write the onset model_run and its forecasts (default: dry run)")
    ap.add_argument("--dry-run", action="store_true", help="print metrics, write nothing (the default; kept so older commands work)")
    ap.add_argument("--today", help="as-of date YYYY-MM-DD (default: today); 2026-12-03 reproduces run 17")
    ap.add_argument("--dump", help="pickle of (packs, short, sig, ...) to read instead of the database; implies --dry-run")
    ap.add_argument("--forecast-csv", help="dry run: also save the forecasts it would publish (vnr, probability) to this local file")
    ap.add_argument("--no-headline", action="store_true", help="skip the 13-date seed-averaged headline (about a minute)")
    args = ap.parse_args(argv)
    if args.publish and (args.dry_run or args.dump):
        ap.error("--publish cannot be combined with --dry-run or --dump")
    # Writing is opt-in (ARC-103): a plain call must not replace the onset run the app shows.
    args.dry_run = not args.publish
    t0 = time.time()
    today = pd.Timestamp(args.today or dt.date.today())
    latest = today - pd.Timedelta(days=H)
    origins = [latest - pd.Timedelta(days=7 * j) for j in range(ORIGINS)]

    # Dry run: no connection that could write is ever opened (conn stays None).
    with (nullcontext() if args.dry_run else connect()) as conn:
        packs, short, sig = load_inputs(conn, args.dump)
        cutoffs = sorted({T - pd.Timedelta(days=d) for T in origins for d in [0] + [H + 14 * j for j in range(max(HISTORY))]} | {today})
        built = Parallel(n_jobs=args.jobs)(delayed(features)(packs, short, sig, T) for T in cutoffs)
        cache = dict(zip(cutoffs, built))
        t_feat = time.time() - t0

        # 1–2. Selection on the older windows only (mean average precision): model × feature set × history length.
        cands = candidates()
        older = origins[1:]
        wins = {(T, h): window(cache, T, h) for T in origins for h in HISTORY}
        jobs = [(n, fs, h, T) for n in cands for fs in SETS for h in HISTORY for T in older]
        scores = Parallel(n_jobs=args.jobs)(delayed(score)(cands[n], *arrays(*wins[(T, h)], SETS[fs])) for n, fs, h, T in jobs)
        grid = pd.DataFrame([{"model": n, "features": fs, "history": h, "T": str(T.date()),
                              **evaluate(wins[(T, h)][1]["label"].to_numpy(), sc)} for (n, fs, h, T), sc in zip(jobs, scores)])
        summary = grid.groupby(["model", "features", "history"])[["auc", "ap", "hits"]].mean().sort_values("ap", ascending=False)
        best, best_fs, best_h = summary.index[0]
        cols = SETS[best_fs]

        # Latest window: chosen configuration (seed ensemble) vs baseline vs random, scored once.
        tr, te = wins[(latest, best_h)]
        seeds = Parallel(n_jobs=args.jobs)(delayed(score)(cands[best], *arrays(tr, te, cols), s) for s in range(SEEDS))
        te = te.assign(score=np.mean(seeds, axis=0))
        te = te.assign(baseline=te["short_same_substance"] * 1000 + te["short_same_atc4"] * 10 + te["new30_same_mah"])
        y = te["label"].to_numpy()
        N, pos = len(te), int(y.sum())
        m, b = topn_stats(te, "score", TOP_N), topn_stats(te, "baseline", TOP_N)
        rv = hypergeom(N, pos, TOP_N)

        # What Keenable adds: the same model and history with and without the signal features, on the latest window.
        # "covered" = packs whose substance we have searched (any signal on file): inside that group, having signals
        # cannot simply mean "we looked", so it is the fairer comparison.
        searched = set(sig["substance_id"].dropna().astype(int))
        covered = te["substance_ids"].apply(lambda ids: any(i in searched for i in ids)).to_numpy()
        ablation = {}
        for fs in SETS:
            sc = np.mean(Parallel(n_jobs=args.jobs)(delayed(score)(cands[best], *arrays(tr, te, SETS[fs]), s) for s in range(SEEDS)), axis=0)
            e = evaluate(y, sc)
            ablation[fs] = {"auc": round(e["auc"], 3), "avg_precision": round(e["ap"], 3), "top100_caught": e["hits"],
                            "auc_covered_substances": round(roc_auc_score(y[covered], sc[covered]), 3) if y[covered].sum() else None}
        ablation["covered_packs"] = int(covered.sum())
        ablation["covered_positives"] = int(y[covered].sum())

        per_origin = []
        for T in origins:  # the chosen configuration on every window, for stability (older ones were used for selection)
            a, t = wins[(T, best_h)]
            r = evaluate(t["label"].to_numpy(), score(cands[best], *arrays(a, t, cols)))
            per_origin.append({"test_cutoff": str(T.date()), "auc": round(r["auc"], 3), "ap": round(r["ap"], 3), "hits": r["hits"],
                               "positives": int(t["label"].sum()), "selection_window": T != latest})

        metrics = {
            "horizon_days": H, "test_cutoff": str(latest.date()), "train_rows": int(len(tr)),
            "train_positives": int(tr["label"].sum()), "train_cutoffs": best_h, "test_rows": N,
            "auc": round(roc_auc_score(y, te["score"]), 3), "auc_baseline": round(roc_auc_score(y, te["baseline"]), 3),
            "avg_precision": round(average_precision_score(y, te["score"]), 3),
            "avg_precision_baseline": round(average_precision_score(y, te["baseline"]), 3),
            "base_rate": round(float(y.mean()), 4), "model": m, "baseline": b,
            "random": {"expected_caught": round(TOP_N * pos / N, 2), "p_random_at_least_model": float(rv.sf(m["caught"] - 1)),
                       "p_random_at_least_baseline": float(rv.sf(b["caught"] - 1))},
            "ci95": bootstrap(y, te["score"].to_numpy(), te["baseline"].to_numpy(), args.boot),
            "keenable_ablation": ablation,
            "selection": {"chosen": {"model": best, "features": best_fs, "history": int(best_h)}, "configurations": len(summary),
                          "selection_windows": [str(T.date()) for T in older],
                          "top5": [{"model": i[0], "features": i[1], "history": int(i[2]), **{k: round(float(v), 3) for k, v in r.items()}}
                                   for i, r in summary.head(5).iterrows()]},
            "per_origin": per_origin, "seeds": SEEDS, "signals_available": int(len(sig)),
            "signals_timemachine": int((sig["via"] == "timemachine").sum()), "features": len(cols),
            "limitation": "Fimea drops ended shortages from its file; short-lived shortages inside a window are missing from labels.",
        }
        te["decile"] = pd.qcut(te["score"].rank(method="first"), 10, labels=False)
        calib = te.groupby("decile").agg(pred=("score", "mean"), observed=("label", "mean"), n=("label", "size"))
        metrics["calibration"] = [{"decile": int(i), "score": round(r.pred, 3), "observed": round(r.observed, 4), "n": int(r.n)}
                                  for i, r in calib.iterrows()]

        # Publish: retrain the chosen model on all labelled windows (seed ensemble), Platt-calibrate on the latest window.
        full = pd.concat([tr, te[tr.columns.intersection(te.columns)]])
        now = cache[today][cache[today]["eligible"]].copy()
        raw = np.mean(Parallel(n_jobs=args.jobs)(delayed(score)(cands[best], *arrays(full, now, cols), s) for s in range(SEEDS)), axis=0)
        logit = lambda x: np.log(np.clip(x, 1e-6, 1 - 1e-6) / (1 - np.clip(x, 1e-6, 1 - 1e-6)))
        platt = LogisticRegression().fit(logit(te["score"].to_numpy()).reshape(-1, 1), te["label"])
        now["probability"] = np.clip(platt.predict_proba(logit(raw).reshape(-1, 1))[:, 1], 0.0005, 0.99)
        metrics["calibration_method"] = "Platt scaling on the held-out window"
        # Headline that does not move with the seed (ARC-90, docs/course/onset-headline.md): the chosen configuration,
        # seed-averaged, over 13 weekly test dates, with bootstrap ranges. The single-date numbers above stay as they were.
        if not args.no_headline:
            from onset_headline import headline, score_dates, test_dates
            metrics["headline"] = headline(score_dates(packs, short, sig, test_dates(today), cands[best], cols,
                                                       seeds=tuple(range(SEEDS)), history=best_h, jobs=args.jobs))
        metrics["compute"] = {"host": os.environ.get("COMPUTE_HOST", platform.node()), "cpus": os.cpu_count(),
                              "seconds": round(time.time() - t0, 1), "feature_seconds": round(t_feat, 1),
                              "fits": len(jobs) + SEEDS * 4 + ORIGINS, "bootstrap": args.boot}

        # numpy numbers (int64, float64) are not JSON: convert once, so the dry run and the database write see the same thing
        metrics = json.loads(json.dumps(metrics, default=lambda o: o.item() if hasattr(o, "item") else str(o)))
        if args.dry_run:
            if args.forecast_csv:
                now[["vnr", "probability"]].to_csv(args.forecast_csv, index=False)
            print(json.dumps({k: v for k, v in metrics.items() if k != "calibration"}, indent=1, default=str))
            print(f"Dry run: would publish one onset model_run as of {today.date()} with {len(now)} forecasts. "
                  "Nothing written; add --publish to write it.")
            return metrics
        mu, sd = full[cols].mean(), full[cols].std().replace(0, 1)
        z = (now[cols] - mu) / sd
        run_id = conn.execute("insert into model_run (kind, as_of, params, metrics) values ('onset', %s, %s, %s) returning id",
                              (today.date(), Jsonb({"features": cols, "horizon_days": H, "model": str(best), "history": int(best_h), "seeds": SEEDS,
                                                    "script": "forecast_heavy.py"}), Jsonb(metrics))).fetchone()[0]
        rows = []
        for i, r in now.iterrows():
            top = z.loc[i].sort_values(ascending=False).head(3)
            drivers = [{"feature": f, "value": round(float(now.at[i, f]), 1)} for f, v in top.items() if v > 0.5]
            evidence = r["short_same_substance"] + r["short_same_mah"] + r["new30_same_substance"] + r["sig90_substance"] \
                + r["eu_critical"] + (r["group_size_available"] <= 1)
            abstain = bool(r["probability"] >= 2 * metrics["base_rate"] and evidence == 0)  # R8
            rows.append((run_id, r["vnr"], "onset", float(r["probability"]), H, None, abstain, Jsonb(drivers)))
        with conn.cursor() as cur:
            cur.executemany("insert into forecast (run_id, vnr, kind, probability, horizon_days, predicted_end, abstained, drivers) "
                            "values (%s,%s,%s,%s,%s,%s,%s,%s)", rows)
        log(conn, "forecast", f"Onset run {run_id} on {metrics['compute']['host']} ({os.cpu_count()} CPUs, "
                              f"{metrics['compute']['seconds']} s): {best} / {best_fs} / {best_h} cutoffs, AUC {metrics['auc']} {metrics['ci95']['auc']} vs "
                              f"baseline {metrics['auc_baseline']}; top-{TOP_N} caught {m['caught']}/{m['positives']} "
                              f"(baseline {b['caught']}, random {metrics['random']['expected_caught']})", {"run_id": run_id})
    print(json.dumps({k: v for k, v in metrics.items() if k != "calibration"}, indent=1, default=str))
    return metrics


if __name__ == "__main__":
    main()
