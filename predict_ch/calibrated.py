"""BWL's own announced end, read with its track record: the forecast the app shows (ARC-86).

For a pack with an open BWL report, the question is the same as in duration.py: is it still short 30 and 90
days from now? The answer is a table, not a model. Every past report-week is put in one of three buckets by
what BWL's date said on that day:

  after   the announced end lies more than h days ahead
  before  it lies within h days, or has already passed
  none    BWL gives no end date (in the data so far every such report is a withdrawal)

and the table gives, for "after" and "before", the share of reports still short h days later. Each report
counts once in total (rows weighted 1 / rows of that report), exactly as the "announced" baseline in
duration.fit_predict. "none" is not given as a share: a withdrawal is stated as a fact.

The model audit (docs/course/model-audit-switzerland.md, section 2) found that the logistic model in
duration.py does not beat this table on the reports that were new in the window; the model stays in
duration.py as a tested alternative.

Labels. "today" is duration.rows() as it is. Two variants test the label choice, fixed before the run
(predict_ch/README.md, docs/DECISIONS.md, 8 Dec 2026): a report is back only if it closed with an
`available` remark; the other closures and the reports that left the cube without closing are dropped
(variant "drop") or counted as still short (variant "short"). If a share moves by more than 10 points
between today's labels and either variant, the app shows the range.

Run: .venv/Scripts/python -m predict_ch.calibrated      # prints the sensitivity table; writes nothing
"""
from __future__ import annotations

import datetime as dt
import sys

import numpy as np
import pandas as pd

from predict_ch import duration as D

VARIANTS = ("today", "drop", "short")
VARIANT_LABEL = {"today": "today's labels", "drop": "variant 1 (dropped)", "short": "variant 2 (still short)"}
BUCKETS = ("after", "before", "none")
SEED = 20261206
N_BOOT = 2000
MOVE = 0.10           # reading rule: a move of more than 10 points between label variants shows a range


# ───────────────────────── labels ─────────────────────────

def closing_kind(d: pd.DataFrame) -> pd.Series:
    """The remark kind (duration.remark_of) on each closed report's first closed row."""
    cl = d[d.status == "closed"].groupby("rid").head(1).set_index("rid")
    return cl.remark.fillna("").map(D.remark_of)


def doubtful(d: pd.DataFrame) -> dict[str, set]:
    """Reports whose "back" label the variants question: closures without an `available` remark (not
    withdrawals), and reports that left the cube without a closing row."""
    o = D.outcomes(d)
    kind = closing_kind(d).reindex(o.index)
    closed = o.closed_on.notna()
    not_available = closed & ~o.withdrawn & (kind != "available")
    vanished = ~closed & (o.last_seen < d.validFrom.max())
    return {"not_available": set(o.index[not_available]), "vanished": set(o.index[vanished])}


def relabel(d: pd.DataFrame, df: pd.DataFrame, variant: str) -> pd.DataFrame:
    """duration.rows() output under one label variant."""
    if variant == "today":
        return df
    odd = set().union(*doubtful(d).values())
    m = df.rid.isin(odd).values
    if variant == "drop":
        return df[~m].reset_index(drop=True)
    if variant != "short":
        raise ValueError(variant)
    df = df.copy()
    last = d.validFrom.max()
    for h in D.HORIZONS:
        known = (df.validFrom + pd.Timedelta(days=h) <= last).values
        df.loc[m, f"y{h}"] = np.where(known[m], 1.0, np.nan)
    return df


# ───────────────────────── the table ─────────────────────────

def bucket(df: pd.DataFrame, h: int) -> np.ndarray:
    """The same three buckets as duration.fit_predict's "announced" baseline."""
    after = (df.ann_left > h).fillna(False).values
    return np.where(df.no_date.values == 1, "none", np.where(after, "after", "before"))


def _sums(df: pd.DataFrame, h: int) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Per report and bucket: weighted still-short count and weight (each report sums to 1 over its buckets)."""
    x = df[df[f"y{h}"].notna()]
    w = D.w_of(x)
    t = pd.DataFrame({"rid": x.rid.values, "b": bucket(x, h), "w": w, "wy": w * x[f"y{h}"].values})
    g = t.groupby(["rid", "b"])[["w", "wy"]].sum().unstack("b").fillna(0.0)
    W = g["w"].reindex(columns=BUCKETS, fill_value=0.0)
    WY = g["wy"].reindex(columns=BUCKETS, fill_value=0.0)
    return W, WY


def rates(df: pd.DataFrame, h: int, ci: bool = True) -> dict:
    """{bucket: {share, still_short, reports, distinct, low, high}}: reports = weight (each report counts
    once in total), distinct = reports with at least one week in the bucket, low/high = 90% bootstrap over
    reports."""
    W, WY = _sums(df, h)
    out = {}
    boot = None
    if ci and len(W):
        rng = np.random.default_rng(SEED)
        idx = rng.integers(0, len(W), size=(N_BOOT, len(W)))
        with np.errstate(invalid="ignore", divide="ignore"):
            boot = WY.values[idx].sum(axis=1) / W.values[idx].sum(axis=1)       # (N_BOOT, 3)
    for j, b in enumerate(BUCKETS):
        n = float(W[b].sum())
        s = float(WY[b].sum() / n) if n > 0 else float("nan")
        r = {"share": s, "still_short": float(WY[b].sum()), "reports": n, "distinct": int((W[b] > 0).sum())}
        if boot is not None and n > 0:
            col = boot[:, j][~np.isnan(boot[:, j])]
            r["low"], r["high"] = (float(np.percentile(col, 5)), float(np.percentile(col, 95))) if len(col) else (None, None)
        out[b] = r
    return out


def sensitivity(d: pd.DataFrame) -> dict:
    """The table under today's labels and both variants, at 30 and 90 days, with the reading rule applied."""
    df = D.rows(d)
    odd = doubtful(d)
    out = {"snapshot": f"{d.validFrom.max():%Y-%m-%d}", "not_available": len(odd["not_available"]),
           "vanished": len(odd["vanished"]), "tables": {}, "moves": {}}
    for v in VARIANTS:
        x = relabel(d, df, v)
        out["tables"][v] = {h: rates(x, h) for h in D.HORIZONS}
    for h in D.HORIZONS:
        for b in ("after", "before"):
            base = out["tables"]["today"][h][b]["share"]
            mv = max(abs(out["tables"][v][h][b]["share"] - base) for v in VARIANTS[1:])
            out["moves"][f"{h}_{b}"] = {"max_move": mv, "range": bool(mv > MOVE)}
    return out


def current(d: pd.DataFrame) -> dict:
    """What the app shows: today's shares, counts, and the variants' range where the reading rule asks for it.
    {"snapshot": "YYYY-MM-DD", 30: {"after": {...}, "before": {...}, "none": {...}}, 90: {...}}"""
    df = D.rows(d)
    tabs = {v: {h: rates(relabel(d, df, v), h, ci=False) for h in D.HORIZONS} for v in VARIANTS}
    out = {"snapshot": f"{d.validFrom.max():%Y-%m-%d}"}
    for h in D.HORIZONS:
        out[h] = {}
        for b in BUCKETS:
            r = dict(tabs["today"][h][b])
            shares = [tabs[v][h][b]["share"] for v in VARIANTS if not np.isnan(tabs[v][h][b]["share"])]
            r["range"] = (bool(shares) and not np.isnan(r["share"])
                          and max(abs(s - r["share"]) for s in shares) > MOVE)
            r["low"], r["high"] = (min(shares), max(shares)) if shares else (None, None)
            out[h][b] = r
    return out


# ───────────────────────── one report, in words ─────────────────────────

def state(expected, remark: str | None, t: pd.Timestamp) -> tuple[str, dict[int, str]]:
    """('withdrawn' | 'no_date' | 'dated', {h: 'after' | 'before'}) for an open report on day t."""
    if D.WITHDRAWN.search(remark or ""):
        return "withdrawn", {}
    if expected is None or pd.isna(expected):
        return "no_date", {}
    left = (pd.Timestamp(expected) - pd.Timestamp(t)).days
    return "dated", {h: ("after" if left > h else "before") for h in D.HORIZONS}


WITHDRAWN_TEXT = "BWL's remark says the product is withdrawn from the market; no return is announced."
NO_DATE_TEXT = "No return is announced."


def _pct(p: float) -> str:
    return f"{round(100 * p)}%"


def horizon_text(h: int, b: str, r: dict) -> str:
    where = f"more than {h} days away" if b == "after" else f"within {h} days or already past"
    m = round(r["reports"])
    if not m or np.isnan(r["share"]):
        return f"BWL's date is {where}: too few past reports to give a share."
    n = round(r["share"] * m)
    if r.get("range"):
        return (f"BWL's date is {where}: in the reports so far, between {_pct(r['low'])} and {_pct(r['high'])} of "
                f"such packs were still short after {h} days, depending on which closures count as back in supply "
                f"(about {n} of {m} with the labels used).")
    return f"BWL's date is {where}: in the reports so far, about {n} of {m} such packs were still short after {h} days."


def describe(table: dict, expected, remark: str | None, t: pd.Timestamp) -> dict:
    """The forecast for one open report: status, the two horizons with their counts, and one English text
    built from fixed templates (web/lib/ch-de.ts renders it in German)."""
    st, buckets = state(expected, remark, t)
    if st == "withdrawn":
        return {"status": st, "horizons": [], "text": WITHDRAWN_TEXT}
    if st == "no_date":
        return {"status": st, "horizons": [], "text": NO_DATE_TEXT}
    hz, texts = [], []
    for h in D.HORIZONS:
        b = buckets[h]
        r = table[h][b]
        m = round(r["reports"])
        ok = bool(m) and not np.isnan(r["share"])
        hz.append({"days": h, "bwl_date": b, "reports": m,
                   "still_short": round(r["share"] * m) if ok else None,
                   "share": round(r["share"], 2) if ok else None,
                   "range": [round(r["low"], 2), round(r["high"], 2)] if ok and r.get("range") else None})
        texts.append(horizon_text(h, b, r))
    return {"status": st, "horizons": hz, "text": " ".join(texts)}


# ───────────────────────── accuracy on new reports ─────────────────────────

def new_report_scores(d: pd.DataFrame) -> dict:
    """Brier scores on the reports that were new in the window (first seen after the first snapshot), at the
    first week each was seen: this table, BWL's date read as written, and duration.py's logistic model.
    Out-of-fold, five folds with chemical subgroups kept apart (as duration.grouped_cv)."""
    from sklearn.model_selection import GroupKFold
    df = D.rows(d)
    first = d.validFrom.min()
    fs = d.groupby("rid").validFrom.min()
    out = {"snapshot": f"{d.validFrom.max():%Y-%m-%d}"}
    for h in D.HORIZONS:
        x = df[df[f"y{h}"].notna()].reset_index(drop=True)
        g = x["atc"].fillna("?").str[:5]
        if x.rid.nunique() < 10 or g.nunique() < 5:
            continue
        preds = {k: np.zeros(len(x)) for k in ("announced_raw", "announced", "model")}
        for tr, te in GroupKFold(n_splits=5).split(x, groups=g):
            p = D.fit_predict(x.iloc[tr], x.iloc[te], h)
            for k in preds:
                preds[k][te] = p[k]
        idx = x.groupby("rid").validFrom.idxmin().values
        idx = idx[(x.loc[idx, "rid"].map(fs) > first).values]
        if not len(idx):
            continue
        y = x[f"y{h}"].values[idx]
        out[h] = {"reports": int(len(idx)), "still_short": int(y.sum()),
                  **{k: round(float(np.mean((v[idx] - y) ** 2)), 3) for k, v in preds.items()}}
    return out


def accuracy_text(s: dict | None) -> str:
    """The plan page's accuracy sentence, from new_report_scores()."""
    if not s or not any(h in s for h in D.HORIZONS):
        return "Too few new reports to test this table yet."
    parts = [f"Tested on BWL's reports to {s['snapshot']}: the reports that were new in that time, each at the "
             f"first week it was seen (cross-validation with chemical subgroups kept apart)."]
    for h in D.HORIZONS:
        if h in s:
            r = s[h]
            parts.append(f"{h} days, {r['reports']} reports: error score {r['announced']:.3f} for this table, "
                         f"{r['announced_raw']:.3f} for BWL's date read as written and {r['model']:.3f} for a "
                         f"small model (Brier score, lower is better).")
    better = [h for h in D.HORIZONS if h in s and s[h]["model"] < s[h]["announced"]]
    if better:
        parts.append(f"A small model (logistic regression) was also tested; it scored lower at "
                     f"{' and '.join(str(h) for h in better)} days, on too few reports to replace this table.")
    else:
        parts.append("A small model (logistic regression) was also tested and did not beat this table, so the "
                     "table is shown.")
    parts.append("Six months of data; every interval is wide.")
    return " ".join(parts)


# ───────────────────────── report ─────────────────────────

def _fmt(r: dict) -> str:
    if not r["reports"] or np.isnan(r["share"]):
        return "–"
    ci = f" ({100 * r['low']:.0f}–{100 * r['high']:.0f})" if r.get("low") is not None else ""
    return f"{100 * r['share']:.0f}%{ci}, {r['reports']:.0f} rep."


def main() -> None:
    d = D.load()
    s = sensitivity(d)
    print(f"BWL snapshots to {s['snapshot']}; closures without an 'available' remark: {s['not_available']}; "
          f"vanished without closing: {s['vanished']}")
    print("| Still short after | BWL's date | " + " | ".join(VARIANT_LABEL[v] for v in VARIANTS) + " | Largest move | Range? |")
    print("|---|---|" + "---|" * (len(VARIANTS) + 2))
    for h in D.HORIZONS:
        for b in ("after", "before"):
            cells = [_fmt(s["tables"][v][h][b]) for v in VARIANTS]
            mv = s["moves"][f"{h}_{b}"]
            print(f"| {h} days | {b} | " + " | ".join(cells) + f" | {100 * mv['max_move']:.1f} pts | {'yes' if mv['range'] else 'no'} |")
        for v in VARIANTS:
            r = s["tables"][v][h]["none"]
            print(f"   {h} days, no date ({VARIANT_LABEL[v]}): {r['still_short']:.1f} of {r['reports']:.1f} still short, "
                  f"{r['distinct']} reports")
    print("new reports:", new_report_scores(d))


if __name__ == "__main__":
    sys.exit(main())
