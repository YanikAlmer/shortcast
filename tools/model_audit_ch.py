"""Reproduces the numbers in docs/course/model-audit-switzerland.md (ARC-83). Read-only: prints, writes nothing.

Run from a checkout or worktree with the main checkout's data (data/ is not in git):

    <main>/.venv/Scripts/python tools/model_audit_ch.py <main checkout> [duration|layer1|illness]

It reads <main>/data/ch/bwl/frozen-2026-12-06 (the copy as of 6 Dec 2026) and <main>/data/ch/idd, and refuses BWL data later than 6 Dec 2026,
so that no week of the pre-registered layer 2b test is looked at.
"""
import datetime as dt
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

WT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(WT))
sys.path.insert(0, str(WT / "pipeline"))
MAIN = Path(sys.argv[1]) if len(sys.argv) > 1 else WT
from predict_ch.bwl_data import frozen_dir  # noqa: E402  the 6 Dec 2026 copy, never the running one


def duration():
    import numpy as np, pandas as pd
    from predict_ch import duration as D
    D.DATA = frozen_dir(MAIN / "data")
    d = D.load(); assert d.validFrom.max() <= pd.Timestamp("2026-12-06"), "BWL data after 6 Dec 2026"
    df = D.rows(d); o = D.outcomes(d)
    first = d.validFrom.min(); last = d.validFrom.max()
    print("snapshots", d.validFrom.nunique(), first.date(), last.date(), "reports", d.rid.nunique(), "rows", len(df))
    # disjoint outcome categories
    closed = o.closed_on.notna()
    print("closed&back", int((closed & ~o.withdrawn).sum()), "closed&withdrawn", int((closed & o.withdrawn).sum()),
          "open&withdrawal-remark", int((~closed & o.withdrawn).sum()), "open other", int((~closed & ~o.withdrawn).sum()))
    vanished = (~closed) & (o.last_seen < last)
    print("vanished without closing", int(vanished.sum()))
    fs = d.groupby("rid").validFrom.min()
    print("in first snapshot", int((fs == first).sum()), "new after", int((fs > first).sum()))
    # reopened?
    st = d.sort_values(["rid", "validFrom"])
    re_open = st.groupby("rid").status.apply(lambda s: ((s.shift() == "closed") & (s == "open")).any()).sum()
    print("reports reopened after closed", int(re_open))
    # closing remarks
    cl = d[d.status == "closed"].groupby("rid").head(1)
    cl = cl.assign(k=cl.remark.fillna("").map(D.remark_of))
    print("closing remark kinds:", cl.k.value_counts().to_dict())
    print("sample 'other' closing remarks:", cl[cl.k == "other"].remark.fillna("").str[:90].value_counts().head(8).to_dict())
    # snapshot gaps
    days = pd.Series(sorted(d.validFrom.unique())); gaps = days.diff().dt.days
    print("gaps >1 day:", [(str(days[i-1].date()), str(days[i].date()), int(g)) for i, g in gaps.items() if g and g > 1])

    res = {}
    def show(tag, r):
        s = r["scores"]; print(f"{tag}: reports {r.get('reports', r.get('test_reports'))}", {k: (v['brier'], v['auc']) for k, v in s.items()})
    for h in D.HORIZONS:
        r = D.grouped_cv(df, h); res[f"h{h}"] = r; show(f"CV h{h} all", r); print("  gain vs best 90ci", r["brier_gain_vs_best_baseline_90ci"], "share short", r["share_still_short"], "calib", r["calibration_model"])
        # no withdrawals
        nw = df[~df.rid.map(o.withdrawn).values]
        r = D.grouped_cv(nw, h); res[f"h{h}_nowd"] = r; show(f"CV h{h} no withdrawals", r); print("  gain vs best 90ci", r["brier_gain_vs_best_baseline_90ci"], "share short", r["share_still_short"])
    ts = D.time_split(df, 30, "2026-09-15"); res["ts30"] = ts; print("time split 30:", json.dumps(ts, default=str))

    # report-level composition of labels
    for h in D.HORIZONS:
        x = df[df[f"y{h}"].notna()]
        w = D.w_of(x)
        per = x.groupby("rid")[f"y{h}"].agg(["mean", "count"])
        wd = o.withdrawn.reindex(per.index).values
        print(f"h{h}: reports {len(per)} rows {len(x)}; reports always-1 {(per['mean']==1).sum()}, always-0 {(per['mean']==0).sum()}, mixed {((per['mean']>0)&(per['mean']<1)).sum()}; withdrawn reports {int(wd.sum())}; in first snapshot {int((fs.reindex(per.index)==first).sum())}; rows/report median {per['count'].median()}")
        # effective positives/negatives in report units
        print("   weighted positives", round(float((x[f'y{h}']*w).sum()),1), "negatives", round(float(((1-x[f'y{h}'])*w).sum()),1))

    # CV restricted variants: predictions out-of-fold, then different evaluation slices
    def oof(dfh, h):
        dfh = dfh[dfh[f"y{h}"].notna()].reset_index(drop=True)
        from sklearn.model_selection import GroupKFold
        preds = {k: np.zeros(len(dfh)) for k in ("base", "announced_raw", "announced", "age", "model")}
        g = dfh["atc"].fillna("?").str[:5]
        for tr, te in GroupKFold(n_splits=5).split(dfh, groups=g):
            p = D.fit_predict(dfh.iloc[tr], dfh.iloc[te], h)
            for k in preds: preds[k][te] = p[k]
        return dfh, preds
    for h in D.HORIZONS:
        x, p = oof(df, h); y = x[f"y{h}"].values
        # (a) first forecast row per report only (the moment a pharmacist first sees it)
        idx = x.groupby("rid").validFrom.idxmin().values
        isnew = (x.loc[idx, "rid"].map(fs) > first).values
        for tag, ii in (("first row per report, all", idx), ("first row, reports new after 12 Jun", idx[isnew])):
            w1 = np.ones(len(ii))
            print(f"h{h} {tag}: n={len(ii)} pos={int(y[ii].sum())}", {k: (D.scores(y[ii], v[ii], w1)['brier'], D.scores(y[ii], v[ii], w1)['auc']) for k, v in p.items()})
        # (b) rows of reports new after first snapshot (no left truncation)
        m = (x.rid.map(fs) > first).values
        xm = x[m]; wm = D.w_of(xm)
        print(f"h{h} new reports only, all rows: reports {xm.rid.nunique()}", {k: (D.scores(y[m], v[m], wm)['brier'], D.scores(y[m], v[m], wm)['auc']) for k, v in p.items()},
              "gain vs announced 90ci", D.cluster_boot(xm.reset_index(drop=True), y[m], p["announced"][m], p["model"][m], wm))
        # (c) announced bucket rates (whole data, for the plain table)
        b = np.where(x.no_date == 1, "none", np.where((x.ann_left > h).fillna(False), "after", "before")); w = D.w_of(x)
        print(f"h{h} bucket rates:", {k: (round(D.wmean(y[b == k], w[b == k]), 3), round(float(w[b == k].sum()), 1)) for k in ("after", "none", "before")})
        # same on non-withdrawn
        nwm = ~x.rid.map(o.withdrawn).values
        print(f"h{h} bucket rates, no withdrawals:", {k: (round(D.wmean(y[(b == k)&nwm], w[(b == k)&nwm]), 3), round(float(w[(b == k)&nwm].sum()), 1)) for k in ("after", "none", "before")})
        # withdrawal-remark rows: tautology share
        wr = (x.remark_k == "withdrawal").values
        print(f"h{h} rows with withdrawal remark on t: weight {round(float(w[wr].sum()),1)} mean y {round(D.wmean(y[wr], w[wr]),3)}; no_date & withdrawn overlap weight {round(float(w[(b=='none') & ~nwm].sum()),1)} of none {round(float(w[b=='none'].sum()),1)}")

    # time split with disjoint reports: test only reports first seen on/after cut
    cut = pd.Timestamp("2026-09-15"); x = df[df.y30.notna()]
    train = x[x.validFrom + pd.Timedelta(days=30) <= cut]; test = x[x.validFrom >= cut]
    shared = set(train.rid) & set(test.rid)
    print("time split: train reports", train.rid.nunique(), "test reports", test.rid.nunique(), "in both", len(shared))
    p = D.fit_predict(train, test, 30)
    for tag, m in (("test reports also in train", test.rid.isin(shared).values), ("test reports not in train", ~test.rid.isin(shared).values)):
        t2 = test[m]; y = t2.y30.values; w = D.w_of(t2)
        print("  ", tag, t2.rid.nunique(), "share short", round(D.wmean(y, w), 3), {k: (D.scores(y, v[m], w)['brier'], D.scores(y, v[m], w)['auc']) for k, v in p.items()})
        if t2.rid.nunique() > 5: print("     gain vs announced 90ci", D.cluster_boot(t2.reset_index(drop=True), y, p["announced"][m], p["model"][m], w))
    # "date as written", read the way a pharmacist would: a withdrawal remark means it never comes back
    for h in D.HORIZONS:
        x, p = oof(df, h); y = x[f"y{h}"].values; w = D.w_of(x)
        smart = np.where((x.remark_k == "withdrawal").values, 1.0, p["announced_raw"])
        print(f"h{h} date as written + withdrawal remark read as 'stays short':", D.scores(y, smart, w))



def layer1():
    import numpy as np, pandas as pd
    from predict_ch import duration as D
    D.DATA = frozen_dir(MAIN / "data")
    from early_warning import panel as P, substances
    from early_warning.score import rank_all
    d = D.load()
    assert d.validFrom.max() <= pd.Timestamp("2026-12-06")
    units = [u["atc"] for u in substances.load()]
    print("section2:", P.section2_check(d))
    pan = P.build(d, units)
    rep = P.reports(d); new = rep[rep.new].copy()
    new["open_before"] = P.open_before(d, new)
    print("units", len(units), "weeks", pan.t.nunique(), "new reports", len(new), "fresh (no open report before)", int((~new.open_before).sum()),
          "label rows", int(pan.label.sum()), "distinct substances with new report", new.atc.nunique(), "new reports whose atc not in units", int((~new.atc.isin(units)).sum()))
    ranked, lifts = rank_all(pan, P.FLAGS)
    print("last-week lifts", {k: round(v, 2) for k, v in lifts[max(lifts)].items()})
    top = ranked[ranked["rank"] <= 30]
    print("weekly hits top30, 26 weeks:", int(top.label.sum()), "of", len(top))
    c = ranked[ranked.complete]
    print("closed weeks", c.t.nunique())
    for name, lo, hi in (("1-10", 1, 10), ("11-30", 11, 30), ("31-60", 31, 60), ("61+", 61, 9999), ("all", 1, 9999)):
        b = c[(c["rank"] >= lo) & (c["rank"] <= hi)]
        # cluster bootstrap over substances for the rate
        rng = np.random.default_rng(7); g = b.groupby("atc").label.agg(["sum", "count"]); idx = np.arange(len(g)); rates = []
        for _ in range(2000):
            pk = rng.choice(idx, len(idx)); rates.append(g["sum"].values[pk].sum() / g["count"].values[pk].sum())
        hitsubs = b[b.label].atc.nunique()
        print(f"  rank {name}: rows {len(b)} hits {int(b.label.sum())} rate {b.label.mean():.3f}  distinct substances in band {b.atc.nunique()}, with a hit {hitsubs}; 90% CI (substance bootstrap) {np.percentile(rates,5):.3f}-{np.percentile(rates,95):.3f}")
    # first half vs second half of closed weeks for the top-10 rate (stability)
    ws = sorted(c.t.unique()); half = ws[len(ws)//2]
    for tag, m in (("first 10 closed weeks", c.t < half), ("last 10 closed weeks", c.t >= half)):
        for lo, hi in ((1, 10), (11, 30)):
            b = c[m & (c["rank"] >= lo) & (c["rank"] <= hi)]; print(f"  {tag} rank {lo}-{hi}: {int(b.label.sum())}/{len(b)} = {b.label.mean():.3f}")
    # weeks before any label known (first 6): hits there
    early = top[top.t < sorted(pan.t.unique())[6]]
    print("hits in the first 6 weeks (no lifts yet):", int(early.label.sum()), "of", len(early))
    # reports caught
    tops = {t: set(g.atc) for t, g in top.groupby("t")}
    wk = sorted(tops)
    def caught(r, last_only):
        prior = [t for t in wk if t < r.first_seen and t >= r.first_seen - pd.Timedelta(days=42)]
        if not prior: return False
        prior = prior[-1:] if last_only else prior
        return any(r.atc in tops[t] for t in prior)
    new["any"] = [caught(r, False) for r in new.itertuples()]
    new["last"] = [caught(r, True) for r in new.itertuples()]
    print("reports caught any list:", int(new["any"].sum()), "last list:", int(new["last"].sum()), "of", len(new))
    fresh = new[~new.open_before]
    print("fresh caught any:", int(fresh["any"].sum()), "last:", int(fresh["last"].sum()), "of", len(fresh))
    print("caught(any) that had an open report before:", int((new["any"] & new.open_before).sum()))
    # deterministic simple baselines: rank by n_sib_90 then recency then atc (no lifts)
    def simple(cols, asc):
        r = pan.sort_values(["t"] + cols, ascending=[True] + asc).copy()
        r["rank"] = r.groupby("t").cumcount() + 1
        return r
    pan2 = pan.assign(_rec=-pan.days_since)
    for tag, cols, asc in (("count of reports in 90 days, then recency", ["n_sib_90", "_rec", "atc"], [False, False, True]),
                           ("recency of last new report", ["_rec", "n_sib_90", "atc"], [False, False, True])):
        r = pan2.sort_values(["t"] + cols, ascending=[True] + asc); r = r.assign(rank=r.groupby("t").cumcount() + 1)
        t30 = r[r["rank"] <= 30]; cc = r[r.complete]
        tp = {t: set(g.atc) for t, g in t30.groupby("t")}
        last = sum(any(x.atc in tp[t] for t in [u for u in wk if u < x.first_seen and u >= x.first_seen - pd.Timedelta(days=42)][-1:]) for x in new.itertuples())
        print(f"baseline [{tag}]: weekly hits top30 {int(t30.label.sum())}; caught by last list {last}; top10 closed {int(cc[cc['rank']<=10].label.sum())}/{len(cc[cc['rank']<=10])}; 11-30 {int(cc[(cc['rank']>10)&(cc['rank']<=30)].label.sum())}/{len(cc[(cc['rank']>10)&(cc['rank']<=30)])}")
    # who sits in the top 10
    t10 = ranked[ranked["rank"] <= 10]
    print("distinct substances ever in top 10:", t10.atc.nunique(), "; weeks in top10 per substance (top):", t10.atc.value_counts().head(8).to_dict())
    print("hits in top10 by substance:", t10[t10.label].atc.value_counts().to_dict())
    # reports per substance concentration
    print("new reports per substance (top):", new.atc.value_counts().head(8).to_dict(), "ATC J share:", int(new.atc.str.startswith('J').sum()))
    # today's list (6 Dec): how many score>0


def illness():
    import math
    from experiments.tslm import fetch_idd as f
    import forecast_surge as fs, surge_model as m
    from experiments.tslm import fetch_idd as f
    f.IDD_DIR = MAIN / "data" / "ch" / "idd"
    import forecast_surge as fs, surge_model as m
    IDD = MAIN / "data" / "ch" / "idd"
    version = f.data_version(IDD)
    def pick(raw): return {r: {p: s for p, s in by_p.items() if p in fs.BAG_PATHOGENS} for r, by_p in raw.items()}
    data = {r: d for r, d in pick(f.load(IDD)).items() if d}
    nat = data["CH"]
    print("version", version, "regions", len(data))
    print("coverage", json.dumps(fs.coverage(nat)))
    for h in (2, 4):
        bt = m.backtest(nat, horizon=h)
        print(f"h{h}", json.dumps(fs._horizon_summary(bt)))
        print("   seasons", bt["seasons"], "coefs", bt["coefficients_by_season"], "unvalidated", bt["unvalidated"])
    # per season error, flu+covid only (the validated ones) at 2 weeks
    bt = m.backtest(nat, pathogens=("flu", "covid"), horizon=2)
    print("flu+covid h2", json.dumps(bt["scores"]))
    # per season
    rows = [r for r in m.rows(nat, 2) if m.usable(r)]
    import math
    from collections import defaultdict
    agg = defaultdict(lambda: [0, 0.0, 0.0])
    last = max(m.season_of(r.t) for r in rows)
    for season in range(2019, last + 1):
        if season == m.PANDEMIC_SEASON: continue
        start = dt.date.fromisocalendar(season, 27, 1)
        train = [r for r in rows if r.y is not None and r.t + dt.timedelta(weeks=2) < start]
        if len(train) < 50: continue
        coef = m.fit(train)
        for r in rows:
            if m.season_of(r.t) != season or r.y is None or not m.in_season(r.t) or r.pathogen not in ("flu", "covid"): continue
            a = agg[(season, r.pathogen)]; a[0] += 1; a[1] += abs(r.y - m.predict(coef, r)); a[2] += abs(r.y)
    for k in sorted(agg): n, e, p = agg[k]; print("  season", k, "n", n, "model", round(e / n, 3), "no change", round(p / n, 3))
    today = dt.date(2026, 12, 6)
    for h in (2, 4):
        for r in m.nowcast(nat, today, coef=m.fit_now(nat, today, h), horizon=h, unit=fs.BAG_UNIT, validated_for=fs.BAG_VALIDATED):
            print(f"nowcast h{h}", r["pathogen"], r["predicted_ratio"], r["ratio_used"], r["validated"], r["cases_prev_2w"], r["cases_last_2w"], r["last_complete_week"])

    # revisions: what did each stored vintage show for its newest weeks, against the final file?
    import math
    for v in sorted((IDD / "vintages").iterdir()):
        try:
            old = pick(f._load(v, "value")).get("CH", {})
        except Exception as e:
            print("vintage", v.name, "unreadable:", str(e)[:80]); continue
        for p in ("flu", "covid"):
            if p not in old: continue
            ks = sorted(k for k, x in old[p].items() if x is not None)[-4:]
            print("vintage", v.name, p, [(f"{k:%G-W%V}", old[p][k], nat[p].get(k)) for k in ks])
    def nat(d):
        out = {}
        for name, p in (("INFLUENZA_oblig", "flu"), ("COVID19_oblig", "covid")):
            out[p] = f.parse_export(name, (d / f"{name}.csv").read_text(encoding="utf-8"), "value")["CH"][p]
        return out
    final = nat(IDD)
    for v in sorted((IDD / "vintages").iterdir()):
        old = nat(v)
        for p in ("flu", "covid"):
            ks = sorted(k for k, x in old[p].items() if x is not None)
            last = ks[-1]
            # growth as seen then vs as known now, at the vintage's last complete week (and one before)
            for t in ks[-2:]:
                g_then, g_now = m.growth(old[p], t), m.growth(final[p], t)
                print(v.name, p, f"{t:%G-W%V}", "count then/now", old[p][t], final[p].get(t), "growth then/now", None if g_then is None else round(g_then, 3), None if g_now is None else round(g_now, 3))


if __name__ == "__main__":
    parts = {"duration": duration, "layer1": layer1, "illness": illness}
    for name in sys.argv[2:] or list(parts):
        print("===== " + name + " =====")
        parts[name]()
