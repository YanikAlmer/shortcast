"""Slip audit: extra checks on predict/'s backtest from the committed labels. usage: python slip_audit.py oof.json [slip.pkl]  (writes nothing)"""
import sys, random, pickle, math
if len(sys.argv) > 2: import pandas
from collections import Counter, defaultdict
from datetime import date
from predict.labels import load_labels
from predict.model import SlipModel, features, form_of, _company_key
from predict.backtest import make_fold_of, substance_groups, brier, auc, FOLDS, fold_of
rows = load_labels()
OOF = sys.argv[1]
d = date.fromisoformat
print("labels", len(rows), "slipped", sum(r["slipped"] for r in rows), "pages", len({r["url"] for r in rows}), "brands", len({r["brand"] for r in rows}))
g = substance_groups(rows); grp = lambda r: g[r.get("brand") or r["url"]]
print("substance groups", len(set(g.values())), "| groups with a slip", len({grp(r) for r in rows if r["slipped"]}), "| companies", len({_company_key(r.get("company")) for r in rows}))
print("t0 dates", Counter(r["t0"][:7] for r in rows), "t1", Counter(r["t1"] for r in rows))
print("outcomes", Counter(r["outcome"] for r in rows))
# out-of-fold predictions captured from predict.backtest.run by slip_oof.py (no refit here)
import json
_o = {(k, st, e): p for _, k, st, e, p in json.load(open(OOF))["oof"]}
fold = make_fold_of(rows); P = {}
for k in range(FOLDS):
    tr = [r for r in rows if fold(r) != k]
    for r in rows:
        if fold(r) == k: P[id(r)] = (_o[(r["key"], r["start"], r["official_end_t0"])], (sum(x["slipped"] for x in tr)+1)/(len(tr)+2))
ps = [P[id(r)][0] for r in rows]; pr = [P[id(r)][1] for r in rows]; ys = [r["slipped"] for r in rows]
print("recomputed: Brier model %.4f base %.4f, AUC %.3f" % (brier(ps,ys), brier(pr,ys), auc(ps,ys)))
# cluster bootstrap by substance group
random.seed(0); byg = defaultdict(list)
for i, r in enumerate(rows): byg[grp(r)].append(i)
keys = list(byg); A, B, F = [], [], []
for _ in range(2000):
    idx = [i for k in random.choices(keys, k=len(keys)) for i in byg[k]]
    y = [ys[i] for i in idx]
    if not any(y) or all(y): continue
    p = [ps[i] for i in idx]; q = [pr[i] for i in idx]
    A.append(auc(p,y)); B.append(1 - brier(p,y)/brier(q,y))
    fl = [yy for pp, yy in zip(p,y) if pp >= .5]; F.append(sum(fl)/len(fl) if fl else float("nan"))
pc = lambda v, a: sorted(x for x in v if x==x)[int(a*len([x for x in v if x==x]))]
print("cluster bootstrap (by substance group) 95%%: AUC [%.3f, %.3f]; Brier skill vs base rate %.3f [%.3f, %.3f]; precision of >=50%% flags [%.2f, %.2f]"
      % (pc(A,.025), pc(A,.975), 1-brier(ps,ys)/brier(pr,ys), pc(B,.025), pc(B,.975), pc(F,.025), pc(F,.975)))
# simple one-feature baselines, out of fold
def oof(fn):
    out = []
    for k in range(FOLDS):
        tr = [r for r in rows if fold(r) != k]
        rate = defaultdict(lambda: [0,0])
        for r in tr: rate[fn(r)][0] += r["slipped"]; rate[fn(r)][1] += 1
        gl = (sum(r["slipped"] for r in tr)+1)/(len(tr)+2)
        for r in rows:
            if fold(r) == k:
                s, n = rate[fn(r)]; out.append((id(r), (s + 4*gl)/(n+4)))
    dd = dict(out); return [dd[id(r)] for r in rows]
for name, fn in (("depot form only", lambda r: form_of(r["product"])=="depot"), ("dosage form only", lambda r: form_of(r["product"])),
                 ("age band only", lambda r: min((d(r["t0"])-d(r["start"])).days//90, 4) if r["start"] else -1)):
    p = oof(fn); print("  baseline %-18s Brier %.4f AUC %.3f" % (name, brier(p,ys), auc(p,ys)))
# is the label a function of where the announced end sits relative to the two captures?
def band(r):
    e, t0, t1 = d(r["official_end_t0"]), d(r["t0"]), d(r["t1"])
    return "end before t0 (already overdue)" if e < t0 else "end between t0 and t1" if e <= t1 else "end after t1"
for b in ("end before t0 (already overdue)", "end between t0 and t1", "end after t1"):
    s = [r for r in rows if band(r)==b]; print("  %-32s n=%3d slipped %3d (%.0f%%) resolved %d mean p %.2f" % (b, len(s), sum(r["slipped"] for r in s), 100*sum(r["slipped"] for r in s)/max(len(s),1), sum(r["outcome"]=="resolved" for r in s), sum(P[id(r)][0] for r in s)/max(len(s),1)))
p = oof(band); print("  baseline 'where the end date sits' Brier %.4f AUC %.3f  (not usable live: it is how the label is observed)" % (brier(p,ys), auc(p,ys)))
# depot concentration
dep = [r for r in rows if form_of(r["product"])=="depot"]
print("depot rows", len(dep), "slipped", sum(r["slipped"] for r in dep), "| substance groups among depot slips:", Counter(grp(r) for r in dep if r["slipped"]).most_common(6))
print("top substance groups by slips:", Counter(grp(r) for r in rows if r["slipped"]).most_common(8))
nd = [i for i, r in enumerate(rows) if form_of(r["product"])!="depot"]
print("AUC without depot rows: %.3f (n=%d, slips %d)" % (auc([ps[i] for i in nd],[ys[i] for i in nd]), len(nd), sum(ys[i] for i in nd)))
# end-date error: what is the 'truth'?
st = [r for r in rows if r["outcome"] in ("slipped","held","earlier")]
print("MAE 'truth' is the end date announced at t1, not a real return: %d rows; of these the t1 end date is still in the future at t1: %d" % (len(st), sum(r["end_t1"] > r["t1"] for r in st)))
# training vs production feature distributions
if len(sys.argv) > 2:
    f18, active, obs, chg = pickle.load(open(sys.argv[2], "rb"))
    T = date(2026,12,3)
    def fx(r):
        prod = f"{r['name']} {r.get('form') or ''}".strip() + (" (rinnakkaistuonti)" if r.get("parallel_import") else "")
        return features(product=prod, start=r.get("shortage_start"), official_end=r["shortage_end"], when=T, n_short_on_page=r.get("n_short_on_page") or 1,
                        alt_interchangeable=r.get("alt_interchangeable"), alt_same_substance=r.get("alt_same_substance"), company_logodds=0.0)
    X1 = [fx(r) for r in active]; X0 = [features(product=r['product'], start=r['start'], official_end=r['official_end_t0'], when=d(r['t0']), n_short_on_page=r.get('n_short_on_page',1), alt_interchangeable=r.get('alt_interchangeable'), alt_same_substance=r.get('alt_same_substance'), company_logodds=0.0) for r in rows]
    print("feature means, training labels (May 2026 pages) vs live register packs (3 Dec):")
    for k in [k for k in X0[0] if k != 'company']:
        print("  %-20s %.2f  %.2f" % (k, sum(x[k] for x in X0)/len(X0), sum(x[k] for x in X1)/len(X1)))
    print("  median age days: train %d, live %d" % (sorted((d(r["t0"])-d(r["start"])).days for r in rows if r["start"])[len(rows)//2], sorted((T-d(r["shortage_start"])).days for r in active if r["shortage_start"])[len(active)//2]))
    print("  live packs whose company has no label: %d of %d; alt_interchangeable=0: train %.2f live %.2f" % (sum(_company_key(r.get("mah")) not in {_company_key(x.get('company')) for x in rows} for r in active), len(active), sum(1 for r in rows if r.get("alt_interchangeable")==0)/len(rows), sum(1 for r in active if not r.get("alt_interchangeable"))/len(active)))
    print("  days from forecast date to announced end: train median %d, live median %d" % (sorted((d(r["official_end_t0"])-d(r["t0"])).days for r in rows)[len(rows)//2], sorted((d(r["shortage_end"])-T).days for r in active)[len(active)//2]))
    lab_obs = obs[obs.source.str.startswith("keenable")]; print("  end_date_observation keenable rows", len(lab_obs), "packs", lab_obs.vnr.nunique(), "| packs with >=2 distinct end dates:", int((lab_obs.dropna(subset=['end_date']).groupby('vnr').end_date.nunique()>=2).sum()))
