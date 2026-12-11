"""How long will this Swiss shortage really last? Labels, baselines, model and backtest.

Data: BWL's daily snapshots of reports for vital human medicines (predict_ch/fetch_bwl.py).

Unit: one open report on one weekly forecast date t (every 7th day from the first snapshot).
Question: is the pack still unavailable h days later (h = 30 and 90)?

  - "Back" means the report closed with a remark that is not a withdrawal ("Wieder lieferbar",
    "Bei anderen Anbietern beziehen", ...). Label 0 if back on or before t + h.
  - A report that closed because the product left the market ("Marktrückzug",
    "Vertriebseinstellung") never comes back: label 1.
  - Still open at t + h: label 1.
  - t + h after the last snapshot: unknown, the row is dropped (administrative censoring;
    keeping only resolved rows would bias the labels towards short shortages).

Every feature is known on day t: age of the shortage, the announced end as it stood on t,
how often that date had moved by t, BWL's remark on t (stockpile release, foreign pack,
under clarification, ...), the dosage form from the product name, and how many other
reports for the same chemical subgroup (ATC level 4, first 5 characters of the code) were open on t.

Baselines, all fitted on the training fold only:
  base      the overall share still short
  announced "trust the announced date": share still short when the date is after t + h,
            when it is before, and when there is none (three rates)
  age       share still short per age band (0-30, 30-90, 90-180, 180-365, 365+ days)
  model     L2 logistic regression on the features below

Validation: 5-fold cross-validation with chemical subgroups (ATC level 4) kept on one side,
and a time split (train on dates whose labels were known before the test period starts).
Each report counts once: rows are weighted 1 / (rows of that report), in training and
in the scores. A cluster bootstrap over reports gives a 90% interval for the Brier gain.

Run: .venv/Scripts/python -m predict_ch.duration
"""
from __future__ import annotations

import json
import re
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score
from sklearn.model_selection import GroupKFold
from sklearn.preprocessing import StandardScaler

from predict_ch.bwl_data import bwl_dir

ROOT = Path(__file__).resolve().parent.parent
DATA = bwl_dir()  # frozen 6 Dec 2026 copy unless BWL_DATA says otherwise (predict_ch/bwl_data.py)
HORIZONS = (30, 90)
WITHDRAWN = re.compile(r"marktr.ckzug|vertriebseinstellung|retir. du march|arr.t de la distribution", re.I)
AGE_BANDS = [0, 30, 90, 180, 365, 10_000]
C = 0.3  # inverse L2 strength; 0.1, 0.3, 1 and 3 were tried in the grouped CV (see report)

REMARKS = {  # first matching pattern wins; order matters
    "withdrawal": WITHDRAWN,
    "stockpile": re.compile(r"pflichtlager", re.I),
    "foreign_pack": re.compile(r"ausl.ndischer aufmachung", re.I),
    "clarifying": re.compile(r"in abkl.rung", re.I),
    "other_supplier": re.compile(r"anderen anbietern", re.I),
    "limited": re.compile(r"beschr.nkt lieferbar|kurzem verfall|andere dosierung", re.I),
    "available": re.compile(r"aktuell lieferbar|wieder lieferbar", re.I),
}
FORMS = {
    "injection": re.compile(r"\b(inj|inf|durchstf|i\.v\.|amp|fertspr|trockensub|ampulle)", re.I),
    "tablet": re.compile(r"tabl", re.I),
    "capsule": re.compile(r"kaps", re.I),
    "liquid": re.compile(r"susp|l.s\b|sirup|tropf|gtt", re.I),
}


def remark_of(text: str) -> str:
    for k, rx in REMARKS.items():
        if rx.search(text or ""):
            return k
    return "other"


def form_of(name: str) -> str:
    for k, rx in FORMS.items():
        if rx.search(name or ""):
            return k
    return "other"


# ───────────────────────── data ─────────────────────────

def load(data: Path | None = None) -> pd.DataFrame:
    """BWL's observations from `data` (default: DATA, the frozen copy unless BWL_DATA says otherwise)."""
    DATA_ = data or DATA
    d = pd.read_csv(DATA_ / "supply_disruptions.csv", dtype=str)
    d["status"] = d["status"].str.rsplit("/", n=1).str[-1]
    d["rid"] = d["product"].str.rsplit("/", n=1).str[-1]
    for c in ("validFrom", "start", "expected", "pub", "updated"):
        d[c] = pd.to_datetime(d[c], errors="coerce")
    names = pd.read_csv(DATA_ / "products.csv", dtype=str).set_index("rid")["name_de"]
    d["name"] = d["rid"].map(names).fillna("")
    return d.sort_values(["rid", "validFrom"]).reset_index(drop=True)


def outcomes(d: pd.DataFrame) -> pd.DataFrame:
    """Per report: when it closed, and whether that was 'back' or 'withdrawn'."""
    closed = d[d.status == "closed"].groupby("rid").head(1).set_index("rid")
    out = pd.DataFrame(index=d.rid.unique())
    out["closed_on"] = closed["validFrom"]
    out["withdrawn"] = closed["remark"].fillna("").map(lambda r: bool(WITHDRAWN.search(r)))
    # a withdrawal announced while open also means it never comes back
    ever_wd = d[d.status == "open"].groupby("rid")["remark"].apply(lambda s: s.fillna("").str.contains(WITHDRAWN).any())
    out["withdrawn"] = out["withdrawn"].fillna(False).astype(bool) | ever_wd.reindex(out.index).fillna(False)
    out["last_seen"] = d.groupby("rid")["validFrom"].max()
    return out


def rows(d: pd.DataFrame) -> pd.DataFrame:
    """One row per open report per weekly forecast date, with features known on that date."""
    last_snapshot = d.validFrom.max()
    grid = pd.date_range(d.validFrom.min(), last_snapshot, freq="7D")
    out = outcomes(d)

    # announced-date moves up to each snapshot
    d = d.copy()
    d["exp_key"] = d["expected"].dt.strftime("%Y-%m-%d").fillna("none")
    d["moves"] = d.groupby("rid")["exp_key"].transform(lambda s: (s != s.shift()).cumsum() - 1)

    op = d[(d.status == "open") & d.validFrom.isin(grid)].copy()
    op["atc5"] = op["atc"].fillna("?").str[:5]
    n_same = op.groupby(["validFrom", "atc5"]).rid.transform("count") - 1
    op["same_group_open"] = n_same.clip(upper=3)

    t = op.validFrom
    op["age"] = (t - op.start).dt.days
    op["not_started"] = (op.age < 0).astype(int)
    op["log_age"] = np.log1p(op.age.clip(lower=0))
    op["ann_left"] = (op.expected - t).dt.days
    op["no_date"] = op.expected.isna().astype(int)
    op["date_passed"] = (op.ann_left < 0).fillna(False).astype(int)
    op["placeholder_date"] = (op.expected.dt.year >= 2029).fillna(False).astype(int)
    op["log_ann_left"] = np.log1p(op.ann_left.clip(lower=0).fillna(0))
    op["moves"] = op["moves"].clip(upper=3)
    op["remark_k"] = op["remark"].fillna("").map(remark_of)
    op["form"] = op["name"].map(form_of)

    o = out.reindex(op.rid)
    for h in HORIZONS:
        horizon = t + pd.Timedelta(days=h)
        back = o.closed_on.notna().values & ~o.withdrawn.values & (o.closed_on.values <= horizon.values)
        # Only rows whose whole horizon lies inside the data. Keeping rows that resolved early
        # but dropping those still open would bias the labels towards short shortages.
        known = horizon.values <= last_snapshot
        # a report that vanished from the cube without closing is unknown after it was last seen
        vanished = o.closed_on.isna().values & (o.last_seen.values < last_snapshot) & (o.last_seen.values < horizon.values)
        known &= ~vanished
        op[f"y{h}"] = np.where(known, (~back).astype(float), np.nan)
    return op.reset_index(drop=True)


def design(df: pd.DataFrame) -> pd.DataFrame:
    X = df[["log_age", "not_started", "no_date", "date_passed", "placeholder_date", "log_ann_left",
            "moves", "same_group_open"]].astype(float).copy()
    for k in list(REMARKS) + ["other"]:
        if k != "other":
            X[f"remark_{k}"] = (df.remark_k == k).astype(float)
    for k in FORMS:
        X[f"form_{k}"] = (df.form == k).astype(float)
    return X


# ───────────────────────── predictors ─────────────────────────

def w_of(df: pd.DataFrame) -> np.ndarray:
    return (1.0 / df.groupby("rid").rid.transform("count")).values


def wmean(y, w):
    return float(np.sum(y * w) / np.sum(w)) if np.sum(w) > 0 else np.nan


def fit_predict(train: pd.DataFrame, test: pd.DataFrame, h: int) -> dict[str, np.ndarray]:
    y, w = train[f"y{h}"].values, w_of(train)
    p = {}
    base = wmean(y, w)
    p["base"] = np.full(len(test), base)

    def ann_bucket(df):
        after = (df.ann_left > h).fillna(False)
        return np.where(df.no_date == 1, "none", np.where(after, "after", "before"))
    tb, sb = ann_bucket(train), ann_bucket(test)
    rate = {b: wmean(y[tb == b], w[tb == b]) for b in ("none", "after", "before")}
    p["announced"] = np.array([rate[b] if not np.isnan(rate[b]) else base for b in sb])
    # what a pharmacist reads off the list: short until the announced date; no date = coin flip
    p["announced_raw"] = np.select([sb == "after", sb == "before"], [1.0, 0.0], 0.5)

    band = lambda df: np.digitize(df.age.clip(lower=0), AGE_BANDS[1:-1])
    trb, teb = band(train), band(test)
    # shrink each band to the overall rate (4 pseudo-reports) so thin bands don't swing
    brate = {b: (np.sum(y[trb == b] * w[trb == b]) + 4 * base) / (np.sum(w[trb == b]) + 4) for b in range(len(AGE_BANDS) - 1)}
    p["age"] = np.array([brate[b] for b in teb])

    Xtr, Xte = design(train), design(test)
    sc = StandardScaler().fit(Xtr, sample_weight=w)
    m = LogisticRegression(C=C, max_iter=2000).fit(sc.transform(Xtr), y, sample_weight=w * len(w) / w.sum())
    p["model"] = m.predict_proba(sc.transform(Xte))[:, 1]
    return p


def scores(y, p, w) -> dict:
    brier = wmean((p - y) ** 2, w)
    try:
        auc = roc_auc_score(y, p, sample_weight=w)
    except ValueError:
        auc = np.nan
    return {"brier": round(brier, 4), "auc": round(float(auc), 3)}


def cluster_boot(df: pd.DataFrame, y, pa, pb, w, n=2000, seed=7) -> tuple[float, float]:
    """90% interval of Brier(a) - Brier(b), resampling whole reports."""
    rng = np.random.default_rng(seed)
    ids = df.rid.values
    uniq = np.unique(ids)
    idx = {r: np.flatnonzero(ids == r) for r in uniq}
    la, lb = (pa - y) ** 2 * w, (pb - y) ** 2 * w
    sa = {r: la[i].sum() for r, i in idx.items()}
    sb = {r: lb[i].sum() for r, i in idx.items()}
    sw = {r: w[i].sum() for r, i in idx.items()}
    diffs = []
    for _ in range(n):
        pick = rng.choice(uniq, len(uniq))
        W = sum(sw[r] for r in pick)
        diffs.append((sum(sa[r] for r in pick) - sum(sb[r] for r in pick)) / W)
    return tuple(np.round(np.percentile(diffs, [5, 95]), 4))


def calibration(y, p, w, bins=(0, .5, .8, 1.01)) -> list:
    out = []
    for lo, hi in zip(bins[:-1], bins[1:]):
        m = (p >= lo) & (p < hi)
        if m.any():
            out.append({"band": f"{lo:.1f}-{min(hi, 1):.1f}", "reports": round(float(w[m].sum()), 1),
                        "predicted": round(wmean(p[m], w[m]), 3), "observed": round(wmean(y[m], w[m]), 3)})
    return out


# ───────────────────────── backtests ─────────────────────────

def grouped_cv(df: pd.DataFrame, h: int, folds=5) -> dict:
    df = df[df[f"y{h}"].notna()].reset_index(drop=True)
    preds = {k: np.zeros(len(df)) for k in ("base", "announced_raw", "announced", "age", "model")}
    groups = df["atc"].fillna("?").str[:5]
    for tr, te in GroupKFold(n_splits=folds).split(df, groups=groups):
        p = fit_predict(df.iloc[tr], df.iloc[te], h)
        for k in preds:
            preds[k][te] = p[k]
    y, w = df[f"y{h}"].values, w_of(df)
    res = {"rows": len(df), "reports": int(df.rid.nunique()), "share_still_short": round(wmean(y, w), 3),
           "scores": {k: scores(y, v, w) for k, v in preds.items()}}
    best_base = min(("base", "announced", "age"), key=lambda k: res["scores"][k]["brier"])
    res["best_baseline"] = best_base
    res["brier_gain_vs_best_baseline_90ci"] = cluster_boot(df, y, preds[best_base], preds["model"], w)
    res["calibration_model"] = calibration(y, preds["model"], w)
    return res


def time_split(df: pd.DataFrame, h: int, test_from: str) -> dict:
    df = df[df[f"y{h}"].notna()]
    cut = pd.Timestamp(test_from)
    train = df[df.validFrom + pd.Timedelta(days=h) <= cut]  # labels known before the test period
    test = df[df.validFrom >= cut]
    if train.rid.nunique() < 30 or test.rid.nunique() < 20:
        return {"skipped": f"too few reports (train {train.rid.nunique()}, test {test.rid.nunique()})"}
    p = fit_predict(train, test, h)
    y, w = test[f"y{h}"].values, w_of(test)
    return {"train_reports": int(train.rid.nunique()), "test_reports": int(test.rid.nunique()),
            "test_dates": f"{test.validFrom.min():%Y-%m-%d}..{test.validFrom.max():%Y-%m-%d}",
            "scores": {k: scores(y, v, w) for k, v in p.items()},
            "brier_gain_vs_age_90ci": cluster_boot(test.reset_index(drop=True), y, p["age"], p["model"], w),
            "brier_gain_vs_announced_90ci": cluster_boot(test.reset_index(drop=True), y, p["announced"], p["model"], w)}


def weights(df: pd.DataFrame, h: int) -> dict:
    df = df[df[f"y{h}"].notna()]
    X, w = design(df), w_of(df)
    sc = StandardScaler().fit(X, sample_weight=w)
    m = LogisticRegression(C=C, max_iter=2000).fit(sc.transform(X), df[f"y{h}"].values, sample_weight=w * len(w) / w.sum())
    return dict(sorted(zip(X.columns, np.round(m.coef_[0], 2)), key=lambda kv: -abs(kv[1])))


def main() -> None:
    d = load()
    df = rows(d)
    o = outcomes(d)
    report = {
        "data": {"snapshots": int(d.validFrom.nunique()), "first": f"{d.validFrom.min():%Y-%m-%d}",
                 "last": f"{d.validFrom.max():%Y-%m-%d}", "reports": int(d.rid.nunique()),
                 "closed_back": int((o.closed_on.notna() & ~o.withdrawn).sum()),
                 "withdrawn": int(o.withdrawn.sum()), "open_now": int(o.closed_on.isna().sum()),
                 "forecast_rows": len(df)},
        "C_tried": {},
    }
    for c in (0.1, 0.3, 1.0, 3.0):
        global C
        C = c
        report["C_tried"][c] = {h: grouped_cv(df, h)["scores"]["model"]["brier"] for h in HORIZONS}
    C = 0.3
    for h in HORIZONS:
        report[f"h{h}_grouped_cv"] = grouped_cv(df, h)
        report[f"h{h}_weights"] = weights(df, h)
    report["h30_time_split"] = time_split(df, 30, "2026-09-15")
    out = ROOT / "data" / "ch" / "duration_backtest.json"
    out.write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
    print(json.dumps(report, indent=2, default=str))


if __name__ == "__main__":
    main()
