"""Return-date slip forecast: will the currently announced end date of a shortage move later?

Labels come only from observed history (end_date_observation): Keenable Time Machine versions and stored copies of
the Pharmaca Fennica pages, Keenable live reads, and our nightly copies of Fimea's file. For every observation i of a
shortage episode (same pack, same start date) we ask: did a reading of that episode at least 21 days later show an end
date more than 7 days later than end_i (label 1)? It is 0 if such a later reading kept the date, or if a full read of the
page listed the pack as available again by end_i + 7 days (ended on time; without these only shortages still running
would get labels, inflating the slip rate). A new shortage of the same pack is a new episode, not a slip.

Features at observation time t_i (no lookahead):
  days_in_shortage, days_announced_remaining, revisions_before (end-date changes already seen), slipped_days_before,
  eu_critical, mandatory_reserve, group_available (interchangeable packs not short), company_slip_rate (other packs of
  the same company, earlier observations only), foreign_later_end (an official external signal for the substance
  states an expected end later than end_i, published before t_i).

Evaluation: grouped 5-fold CV by product (no product in train and test), AUC vs a baseline "already revised before".
If there are too few labelled pairs, the run records that and publishes no forecast.

Run: .venv/bin/python pipeline/forecast_slip.py
"""
from __future__ import annotations

import datetime as dt
import json

import numpy as np
import pandas as pd
from psycopg.types.json import Jsonb
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score
from sklearn.model_selection import GroupKFold
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from db import connect, log

MIN_GAP_DAYS, SLIP_DAYS, MIN_LABELS = 21, 7, 40
FEATURES = ["days_in_shortage", "days_announced_remaining", "revisions_before", "slipped_days_before", "eu_critical",
            "mandatory_reserve", "group_available", "company_slip_rate", "foreign_later_end"]


def load(conn):
    obs = pd.read_sql("""select o.vnr, o.product_id, o.observed_at, o.start_date, o.end_date, o.source
                         from end_date_observation o where o.end_date is not null""", conn)
    obs["observed_at"] = pd.to_datetime(obs["observed_at"], utc=True).dt.tz_localize(None).dt.normalize()
    back = pd.read_sql("select vnr, observed_at from end_date_observation where end_date is null", conn)
    back["observed_at"] = pd.to_datetime(back["observed_at"], utc=True).dt.tz_localize(None).dt.normalize()
    obs["end_date"] = pd.to_datetime(obs["end_date"])
    obs["start_date"] = pd.to_datetime(obs["start_date"])
    # One observation per pack per day (latest end date seen that day).
    obs = obs.sort_values("observed_at").groupby(["vnr", "start_date", "observed_at"], as_index=False, dropna=False).agg(
        product_id=("product_id", "last"), end_date=("end_date", "max"), source=("source", "last"))
    packs = pd.read_sql("""select vnr, mah, substitution_group, substance_ids, eu_critical, mandatory_reserve
                           from pack_index""", conn)
    avail = pd.read_sql("""select substitution_group, count(*) n from pack_index
                           where on_market and not coalesce(shortage_active,false) and substitution_group is not null
                           group by 1""", conn)
    sig = pd.read_sql("""select substance_id, expected_end, published_at from signal
                         where official and expected_end is not null and published_at is not null""", conn)
    sig["published_at"] = pd.to_datetime(sig["published_at"], utc=True).dt.tz_localize(None)
    sig["expected_end"] = pd.to_datetime(sig["expected_end"])
    return obs, packs, avail, sig, back


def build(obs, packs, avail, sig, back):
    seen_back = {v: g["observed_at"].sort_values().to_numpy() for v, g in back.groupby("vnr")}
    p = packs.set_index("vnr")
    grp = avail.set_index("substitution_group")["n"]
    rows = []
    for (vnr, _start), g in obs.groupby(["vnr", "start_date"], dropna=False):
        g = g.sort_values("observed_at").reset_index(drop=True)
        for i, o in g.iterrows():
            before = g.iloc[:i]
            later = g[g["observed_at"] >= o["observed_at"] + pd.Timedelta(days=MIN_GAP_DAYS)]
            label = None
            if len(later):
                label = int((later["end_date"] > o["end_date"] + pd.Timedelta(days=SLIP_DAYS)).any())
            if label != 1:
                b = seen_back.get(vnr)
                if b is not None and ((b > o["observed_at"].to_datetime64()) &
                                      (b <= (o["end_date"] + pd.Timedelta(days=SLIP_DAYS)).to_datetime64())).any():
                    label = 0
            changes = (before["end_date"].diff().dt.days.fillna(0) != 0).sum() if len(before) else 0
            first_end = before["end_date"].iloc[0] if len(before) else o["end_date"]
            info = p.loc[vnr] if vnr in p.index else None
            sids = list(info["substance_ids"]) if info is not None else []
            s = sig[(sig["substance_id"].isin(sids)) & (sig["published_at"] <= o["observed_at"])]
            rows.append({
                "vnr": vnr, "start": o["start_date"], "product_id": o["product_id"], "t": o["observed_at"], "end": o["end_date"], "label": label,
                "mah": info["mah"] if info is not None else None,
                "days_in_shortage": (o["observed_at"] - o["start_date"]).days if pd.notna(o["start_date"]) else 0,
                "days_announced_remaining": (o["end_date"] - o["observed_at"]).days,
                "revisions_before": int(changes),
                "slipped_days_before": max(0, (o["end_date"] - first_end).days),
                "eu_critical": int(bool(info["eu_critical"])) if info is not None else 0,
                "mandatory_reserve": int(bool(info["mandatory_reserve"])) if info is not None else 0,
                "group_available": int(grp.get(info["substitution_group"], 0)) if info is not None and info["substitution_group"] else 0,
                "foreign_later_end": int((s["expected_end"] > o["end_date"]).any()),
                "foreign_end": s["expected_end"].max() if len(s) else pd.NaT,
            })
    df = pd.DataFrame(rows)
    # Company slip rate from other packs' labelled observations strictly earlier in time (no lookahead, no self).
    lab = df.dropna(subset=["label"])
    rates = []
    for _, r in df.iterrows():
        prior = lab[(lab["mah"] == r["mah"]) & (lab["vnr"] != r["vnr"]) & (lab["t"] < r["t"])]
        rates.append(prior["label"].mean() if len(prior) >= 3 else np.nan)
    df["company_slip_rate"] = pd.Series(rates).fillna(lab["label"].mean() if len(lab) else 0.5).to_numpy()
    return df


def main() -> None:
    today = pd.Timestamp(dt.date.today())
    with connect() as conn:
        obs, packs, avail, sig, back = load(conn)
        df = build(obs, packs, avail, sig, back)
        lab = df.dropna(subset=["label"])
        metrics: dict = {"observations": int(len(obs)), "packs_with_history": int(obs["vnr"].nunique()),
                         "labelled_pairs": int(len(lab)), "available_readings": int(len(back)), "slipped": int(lab["label"].sum()) if len(lab) else 0,
                         "sources": obs["source"].value_counts().to_dict(),
                         "definition": f"end date moved > {SLIP_DAYS} days later within observations ≥ {MIN_GAP_DAYS} days apart"}
        if len(lab) < MIN_LABELS or lab["label"].nunique() < 2:
            metrics["status"] = "insufficient_history"
            conn.execute("insert into model_run (kind, as_of, params, metrics) values ('slip', %s, %s, %s)",
                         (today.date(), Jsonb({"features": FEATURES}), Jsonb(metrics)))
            log(conn, "forecast", f"Slip model: {len(lab)} labelled pairs so far, need {MIN_LABELS}; no forecast published")
            print(json.dumps(metrics, indent=1, default=str))
            return

        model = make_pipeline(StandardScaler(), LogisticRegression(class_weight="balanced", max_iter=1000))
        groups = lab["product_id"].fillna(lab["vnr"])
        folds = min(5, groups.nunique())
        oof = np.zeros(len(lab))
        for tr, te in GroupKFold(folds).split(lab, lab["label"], groups):
            model.fit(lab.iloc[tr][FEATURES], lab.iloc[tr]["label"])
            oof[te] = model.predict_proba(lab.iloc[te][FEATURES])[:, 1]
        metrics.update({
            "status": "ok", "cv": f"GroupKFold({folds}) by product",
            "auc": round(roc_auc_score(lab["label"], oof), 3),
            "auc_baseline_revised_before": round(roc_auc_score(lab["label"], lab["revisions_before"]), 3)
            if lab["revisions_before"].nunique() > 1 else None,
            "base_rate": round(float(lab["label"].mean()), 3),
            "median_slip_days": float(np.median([
                (later - e).days for e, later in _slip_amounts(df)])) if any(True for _ in _slip_amounts(df)) else None,
        })
        model.fit(lab[FEATURES], lab["label"])
        coefs = dict(zip(FEATURES, model[-1].coef_[0].round(3).tolist()))
        metrics["coefficients"] = coefs

        # Forecast for every pack that is short today, from its latest observation.
        short = pd.read_sql("select vnr from shortage_current where active", conn)["vnr"]
        latest = df[df["vnr"].isin(short)].sort_values("t").groupby("vnr").tail(1)
        latest = latest[latest["end"] >= today]
        prob = model.predict_proba(latest[FEATURES])[:, 1]
        slip_days = metrics["median_slip_days"] or 60
        run_id = conn.execute("insert into model_run (kind, as_of, params, metrics) values ('slip', %s, %s, %s) returning id",
                              (today.date(), Jsonb({"features": FEATURES, "model": "logistic regression"}), Jsonb(metrics))).fetchone()[0]
        rows = []
        for (_, r), pr in zip(latest.iterrows(), prob):
            predicted = r["end"]
            if pr >= 0.5:
                predicted = r["end"] + pd.Timedelta(days=slip_days)
            if pd.notna(r["foreign_end"]) and r["foreign_end"] > predicted:
                predicted = r["foreign_end"]
            contrib = {f: round(coefs[f] * float(r[f]), 3) for f in FEATURES}
            drivers = [{"feature": f, "value": float(r[f])} for f, c in sorted(contrib.items(), key=lambda x: -x[1])[:3] if c > 0]
            rows.append((run_id, r["vnr"], "slip", float(pr), int((r["end"] - today).days), predicted.date(), False, Jsonb(drivers)))
        with conn.cursor() as cur:
            cur.executemany("insert into forecast (run_id, vnr, kind, probability, horizon_days, predicted_end, abstained, drivers) "
                            "values (%s,%s,%s,%s,%s,%s,%s,%s)", rows)
        log(conn, "forecast", f"Slip model run {run_id}: AUC {metrics['auc']} on {len(lab)} labelled pairs; {len(rows)} shortages scored")
    print(json.dumps(metrics, indent=1, default=str))


def _slip_amounts(df):
    for _, g in df.groupby(["vnr", "start"], dropna=False):
        g = g.sort_values("t")
        for i in range(len(g) - 1):
            e, later = g["end"].iloc[i], g["end"].iloc[i + 1:].max()
            if later > e + pd.Timedelta(days=SLIP_DAYS):
                yield e, later


if __name__ == "__main__":
    main()
