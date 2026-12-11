"""Onset forecast: will a pack that is fine today appear on Fimea's shortage list within the next 6 weeks?

Everything is computed "as of" a cutoff date T, using only what was knowable at T:
  - register features (Fimea): EU-critical, mandatory reserve, sole supplier, parallel import, ...
  - contagion features (Fimea history): packs of the same substance / company / substitution group already short at T,
    and new shortages for them in the 30 days before T
  - external signals (Keenable): signals published before T for the same substance or company

Backtest (rolling origin, no lookahead):
  train cutoffs T-84, T-70, T-56 days  → labels in [T, T+42)
  test cutoff  today-42                → labels in [today-42, today)
Baseline: rank by "same substance already short at T" (what a pharmacist would guess).
Headline: share of new shortages caught in our top-N list, and how many days before Fimea's notice we flagged them.

Known label limitation: Fimea's file drops shortages once they end, so very short shortages that started and ended
inside a window are missing. We therefore only use the last 84 days, where this effect is small, and say so in the app.

Run: .venv/bin/python pipeline/forecast_onset.py             dry run: reads the database read-only, prints, writes nothing
     .venv/bin/python pipeline/forecast_onset.py --publish   writes one onset model_run and its forecasts
Publishing is opt-in because the app shows the newest onset run, and the live one (run 17) came from forecast_heavy.py,
a different model (ARC-103). A plain call or a make target must not replace it by accident.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os

# Gradient boosting takes every core through OpenMP unless capped, and this machine crashes under an all-core load
# (ARC-115). Set before numpy and sklearn load; an explicit OMP_NUM_THREADS in the environment still wins.
os.environ.setdefault("OMP_NUM_THREADS", "2")

import numpy as np
import pandas as pd
from psycopg.types.json import Jsonb
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, roc_auc_score

from db import connect, log

H = 42  # horizon in days
TOP_N = 100
# Split as on PR #4 (Adrien, origin/shortcast-data-fixes) so forecast_heavy.py can compare the model with and
# without Keenable signals. FEATURES itself is unchanged: same names, same order.
BASE_FEATURES = [  # everything known without Keenable
    "eu_critical", "mandatory_reserve", "parallel_import", "biological", "special_permit", "injectable",
    "n_active", "years_on_market", "group_size_available", "substance_mahs", "mah_products",
    "short_same_group", "short_same_substance", "short_same_mah", "short_same_atc4",
    "new30_same_substance", "new30_same_mah", "new30_same_atc4",
]
SIGNALS = ["sig90_substance", "sig90_mah", "sig90_foreign_shortage"]
FEATURES = BASE_FEATURES + SIGNALS


def load(conn):
    packs = pd.read_sql("""select vnr, product_id, name, strength, form, route, atc, substitution_group, substance_ids,
                                  substance_names, mah, eu_critical, mandatory_reserve, parallel_import, biological,
                                  special_permit, on_market, market_start
                           from pack_index where human""", conn)
    short = pd.read_sql("select vnr, start_date, end_date, notified_date, active from shortage_current", conn)
    sig = pd.read_sql("""select s.id, s.kind, s.published_at, s.substance_id, s.company, s.country, s.via from signal s
                         where s.published_at is not null""", conn)
    for col in ("start_date", "end_date", "notified_date"):
        short[col] = pd.to_datetime(short[col])
    packs["market_start"] = pd.to_datetime(packs["market_start"])
    sig["published_at"] = pd.to_datetime(sig["published_at"], utc=True).dt.tz_localize(None)
    packs["substance_key"] = packs["substance_ids"].apply(lambda x: ",".join(map(str, x)))
    packs["atc4"] = packs["atc"].str[:5]
    return packs, short, sig


def features(packs: pd.DataFrame, short: pd.DataFrame, sig: pd.DataFrame, T: pd.Timestamp) -> pd.DataFrame:
    p = packs.copy()
    s = short.merge(p[["vnr", "substitution_group", "substance_key", "mah", "atc4"]], on="vnr", how="inner")
    # A shortage is known at T only if Fimea had published it by T.
    known = s[s["notified_date"] <= T]
    short_at_T = known[(known["start_date"] <= T) & (known["end_date"].isna() | (known["end_date"] > T))]
    new30 = known[(known["start_date"] > T - pd.Timedelta(days=30)) & (known["start_date"] <= T)]

    def count(df, key):
        return p[key].map(df.groupby(key).size()).fillna(0)

    p["short_same_group"] = count(short_at_T[short_at_T["substitution_group"].notna()], "substitution_group")
    p["short_same_substance"] = count(short_at_T, "substance_key")
    p["short_same_mah"] = count(short_at_T, "mah")
    p["short_same_atc4"] = count(short_at_T, "atc4")
    p["new30_same_substance"] = count(new30, "substance_key")
    p["new30_same_mah"] = count(new30, "mah")
    p["new30_same_atc4"] = count(new30, "atc4")

    # Supply structure at T: available interchangeable packs, companies per substance, company size.
    avail = p[p["on_market"] & ~p["vnr"].isin(short_at_T["vnr"])]
    grp = avail[avail["substitution_group"].notna()].groupby("substitution_group")["product_id"].nunique()
    p["group_size_available"] = p["substitution_group"].map(grp).fillna(0)
    p["substance_mahs"] = p["substance_key"].map(avail.groupby("substance_key")["mah"].nunique()).fillna(0)
    p["mah_products"] = p["mah"].map(p.groupby("mah")["product_id"].nunique()).fillna(0)

    p["injectable"] = p["form"].fillna("").str.contains("inj|infuusio", case=False).astype(int)
    p["n_active"] = p["substance_ids"].apply(len)
    p["years_on_market"] = ((T - p["market_start"]).dt.days / 365.25).fillna(-1)
    for c in ("eu_critical", "mandatory_reserve", "parallel_import", "biological", "special_permit"):
        p[c] = p[c].fillna(False).astype(int)

    # External signals from Keenable, published in the 90 days before T.
    s90 = sig[(sig["published_at"] <= T) & (sig["published_at"] > T - pd.Timedelta(days=90))]
    sub_counts: dict[int, int] = s90.dropna(subset=["substance_id"]).groupby("substance_id").size().to_dict()
    foreign = s90[s90["kind"] == "foreign_shortage"].dropna(subset=["substance_id"]).groupby("substance_id").size().to_dict()
    p["sig90_substance"] = p["substance_ids"].apply(lambda ids: sum(sub_counts.get(i, 0) for i in ids))
    p["sig90_foreign_shortage"] = p["substance_ids"].apply(lambda ids: sum(foreign.get(i, 0) for i in ids))
    # Signals naming the pack's company (substring match either way). Counted once per distinct company over a plain
    # list: same numbers as looping over the signal column for every pack, without iterating a pandas string array
    # millions of times inside parallel workers, where that loop crashed the interpreter (ARC-91).
    companies = s90["company"].dropna().str.lower().tolist()
    mah = p["mah"].fillna("").str.lower()
    per_mah = {m: sum(1 for c in companies if c in m or m in c) if m else 0 for m in mah.unique().tolist()}
    p["sig90_mah"] = mah.map(per_mah).astype("int64")

    # Eligible at T: marketed, not short, and no Fimea notice published yet.
    notified_by_T = set(known["vnr"])
    started = p["market_start"].isna() | (p["market_start"] <= T)
    p["eligible"] = p["on_market"] & started & ~p["vnr"].isin(notified_by_T)
    future = s[(s["start_date"] >= T) & (s["start_date"] < T + pd.Timedelta(days=H)) & (s["notified_date"] > T)]
    p["label"] = p["vnr"].isin(future["vnr"]).astype(int)
    p = p.merge(future[["vnr", "notified_date", "start_date"]], on="vnr", how="left")
    p["T"] = T
    return p


def topn_stats(df: pd.DataFrame, score: str, n: int) -> dict:
    d = df.sort_values(score, ascending=False)
    top = d.head(n)
    pos = df["label"].sum()
    caught = top[top["label"] == 1]
    lead = (caught["notified_date"] - caught["T"]).dt.days
    return {
        "positives": int(pos), "top_n": n, "caught": int(len(caught)),
        "recall_at_n": round(len(caught) / pos, 3) if pos else None,
        "precision_at_n": round(len(caught) / n, 3),
        "median_days_before_fimea_notice": float(lead.median()) if len(lead) else None,
    }


def compute(packs: pd.DataFrame, short: pd.DataFrame, sig: pd.DataFrame, today: pd.Timestamp):
    """Backtest metrics, today's eligible packs with their calibrated probability, and the drivers' z-scores."""
    test_T = today - pd.Timedelta(days=H)
    train = pd.concat([features(packs, short, sig, test_T - pd.Timedelta(days=k)) for k in (H, H + 14, H + 28)])
    test = features(packs, short, sig, test_T)
    train, test = train[train["eligible"]], test[test["eligible"]]

    model = HistGradientBoostingClassifier(max_iter=300, learning_rate=0.05, max_leaf_nodes=15,
                                           class_weight="balanced", random_state=0)
    model.fit(train[FEATURES], train["label"])
    test = test.assign(score=model.predict_proba(test[FEATURES])[:, 1])
    # Baseline: same substance already short, then same ATC group (ties broken by company activity).
    test = test.assign(baseline=test["short_same_substance"] * 1000 + test["short_same_atc4"] * 10 + test["new30_same_mah"])

    metrics = {
        "horizon_days": H, "test_cutoff": str(test_T.date()), "train_rows": int(len(train)),
        "train_positives": int(train["label"].sum()), "test_rows": int(len(test)),
        "auc": round(roc_auc_score(test["label"], test["score"]), 3),
        "auc_baseline": round(roc_auc_score(test["label"], test["baseline"]), 3),
        "avg_precision": round(average_precision_score(test["label"], test["score"]), 3),
        "avg_precision_baseline": round(average_precision_score(test["label"], test["baseline"]), 3),
        "base_rate": round(float(test["label"].mean()), 4),
        "model": topn_stats(test, "score", TOP_N), "baseline": topn_stats(test, "baseline", TOP_N),
        "signals_available": int(len(sig)),
        "limitation": "Fimea drops ended shortages from its file; short-lived shortages inside a window are missing from labels.",
    }
    # Calibration: deciles of predicted probability vs observed rate (scores are class-weighted, so we
    # recalibrate with the decile observed rate when publishing probabilities).
    test["decile"] = pd.qcut(test["score"].rank(method="first"), 10, labels=False)
    calib = test.groupby("decile").agg(pred=("score", "mean"), observed=("label", "mean"), n=("label", "size"))
    metrics["calibration"] = [{"decile": int(i), "score": round(r.pred, 3), "observed": round(r.observed, 4), "n": int(r.n)}
                              for i, r in calib.iterrows()]

    # Final model: retrain including the latest labelled window, then forecast from today.
    full = pd.concat([train, test[train.columns.intersection(test.columns)]])
    model.fit(full[FEATURES], full["label"])
    now = features(packs, short, sig, today)
    now = now[now["eligible"]].copy()
    raw = model.predict_proba(now[FEATURES])[:, 1]
    # Platt scaling on the held-out test window: maps class-weighted scores to real probabilities, keeps the ranking.
    logit = lambda x: np.log(np.clip(x, 1e-6, 1 - 1e-6) / (1 - np.clip(x, 1e-6, 1 - 1e-6)))
    platt = LogisticRegression().fit(logit(test["score"].to_numpy()).reshape(-1, 1), test["label"])
    now["probability"] = np.clip(platt.predict_proba(logit(raw).reshape(-1, 1))[:, 1], 0.0005, 0.99)
    metrics["calibration_method"] = "Platt scaling on the held-out window"
    now["raw"] = raw

    # Drivers: features that differ most from the population, weighted by permutation-free proxy (z-score).
    mu, sd = full[FEATURES].mean(), full[FEATURES].std().replace(0, 1)
    z = (now[FEATURES] - mu) / sd
    return metrics, now, z


def publish(conn, today: pd.Timestamp, metrics: dict, now: pd.DataFrame, z: pd.DataFrame) -> int:
    """The only database write: one onset model_run, its forecasts and an event_log line. Reached only with --publish."""
    run_id = conn.execute("insert into model_run (kind, as_of, params, metrics) values ('onset', %s, %s, %s) returning id",
                          (today.date(), Jsonb({"features": FEATURES, "horizon_days": H, "model": "HistGradientBoosting"}),
                           Jsonb(metrics))).fetchone()[0]
    rows = []
    for i, r in now.iterrows():
        top = z.loc[i].sort_values(ascending=False).head(3)
        drivers = [{"feature": f, "value": float(now.at[i, f])} for f, v in top.items() if v > 0.5]
        evidence = r["short_same_substance"] + r["short_same_mah"] + r["new30_same_substance"] + r["sig90_substance"] \
            + r["eu_critical"] + (r["group_size_available"] <= 1)
        abstain = bool(r["probability"] >= 2 * metrics["base_rate"] and evidence == 0)  # R8: elevated score, no supporting signal
        rows.append((run_id, r["vnr"], "onset", float(r["probability"]), H, None, abstain, Jsonb(drivers)))
    with conn.cursor() as cur:
        cur.executemany("insert into forecast (run_id, vnr, kind, probability, horizon_days, predicted_end, abstained, drivers) "
                        "values (%s,%s,%s,%s,%s,%s,%s,%s)", rows)
    m, b = metrics["model"], metrics["baseline"]
    log(conn, "forecast", f"Onset model run {run_id}: AUC {metrics['auc']} vs baseline {metrics['auc_baseline']}; "
                          f"top-{TOP_N} caught {m['caught']}/{m['positives']} (baseline {b['caught']}), "
                          f"median {m['median_days_before_fimea_notice']} days before Fimea's notice",
        {"run_id": run_id})
    return run_id


def main(argv: list[str] | None = None) -> dict:
    ap = argparse.ArgumentParser(description="Onset forecast (laptop version). Dry run unless --publish is given.")
    ap.add_argument("--publish", action="store_true",
                    help="write one onset model_run and its forecasts; the app then shows this run instead of run 17")
    ap.add_argument("--today", help="as-of date YYYY-MM-DD (default: today)")
    args = ap.parse_args(argv)
    today = pd.Timestamp(args.today or dt.date.today())
    if args.publish:
        with connect() as conn:
            packs, short, sig = load(conn)
            metrics, now, z = compute(packs, short, sig, today)
            publish(conn, today, metrics, now, z)
    else:
        # Dry run: the data is read in a read-only session, so nothing here can write.
        with connect() as ro:
            ro.execute("set default_transaction_read_only = on")
            packs, short, sig = load(ro)
        metrics, now, z = compute(packs, short, sig, today)
        print(f"Dry run: would publish one onset model_run as of {today.date()} with {len(now)} forecasts. "
              "Nothing written; add --publish to write it.")
    print(json.dumps(metrics, indent=1, default=str))
    return metrics


if __name__ == "__main__":
    main()
