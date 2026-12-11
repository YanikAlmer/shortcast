"""Onset audit: recompute main's forecast_onset.py backtest offline from a read-only dump, plus the checks behind ARC-19/20/21.
usage: python onset_audit.py <pipeline dir> <dump.pkl>     (writes nothing)"""
import sys, pickle, warnings, json
warnings.filterwarnings("ignore")
sys.path.insert(0, sys.argv[1])
import numpy as np, pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score, average_precision_score
import forecast_onset as fo
packs, short, sig, via, fc = pickle.load(open(sys.argv[2], "rb"))
H, FE = fo.H, fo.FEATURES
BASE = [f for f in FE if not f.startswith("sig90")]
TODAY = pd.Timestamp("2026-12-03")   # date of the only Fimea snapshot in the database
D = lambda n: pd.Timedelta(days=n)
cache = {}
def feat(T):
    if T not in cache: cache[T] = fo.features(packs, short, sig, T)
    return cache[T]
def elig(T):
    f = feat(T); return f[f["eligible"]]
def main_model(seed=0): return HistGradientBoostingClassifier(max_iter=300, learning_rate=0.05, max_leaf_nodes=15, class_weight="balanced", random_state=seed)
def live_model(seed=0): return HistGradientBoostingClassifier(max_iter=300, learning_rate=0.1, max_leaf_nodes=7, class_weight="balanced", random_state=seed)
def base(te): return te["short_same_substance"]*1000 + te["short_same_atc4"]*10 + te["new30_same_mah"]
def hits(y, s, n=100): return int(y[np.argsort(-s, kind="stable")[:n]].sum())
def lead(te, s, n=100):
    top = te.iloc[np.argsort(-np.asarray(s), kind="stable")[:n]]; c = top[top["label"]==1]
    return float((c["notified_date"]-c["T"]).dt.days.median()) if len(c) else None
def run(T, make, cols, hist=3, seeds=(0,)):
    tr = pd.concat([elig(T - D(H + 14*j)) for j in range(hist)]); te = elig(T)
    sc = np.mean([make(s).fit(tr[cols], tr["label"]).predict_proba(te[cols])[:,1] for s in seeds], axis=0)
    return tr, te, sc

print("== A. main's forecast_onset.py as written, test cutoff 2026-10-22 (the live run's cutoff)")
T = TODAY - D(H)
tr, te, sc = run(T, main_model, FE)
y = te["label"].to_numpy(); b = base(te).to_numpy()
print(dict(train_rows=len(tr), train_pos=int(tr.label.sum()), test_rows=len(te), positives=int(y.sum()), base_rate=round(y.mean(),4),
           auc=round(roc_auc_score(y,sc),3), auc_base=round(roc_auc_score(y,b),3), ap=round(average_precision_score(y,sc),3),
           ap_base=round(average_precision_score(y,b),3), top100=hits(y,sc), top100_base=hits(y,b), lead_model=lead(te,sc), lead_base=lead(te,b)))
pos = te[te.label==1]; allpos_lead = (pos["notified_date"]-pos["T"]).dt.days
rng = np.random.default_rng(0)
rl = [lead(te, rng.random(len(te)), 100) for _ in range(3000)]; rl = [x for x in rl if x is not None]
print("lead time of ALL %d positives: median %.1f, IQR %s; random top-100 lists: median of medians %.1f (5-95%%: %s); expected random hits %.2f"
      % (len(pos), allpos_lead.median(), allpos_lead.quantile([.25,.75]).tolist(), np.median(rl), np.percentile(rl,[5,95]).tolist(), 100*y.mean()))
# any ranking restricted to positives: lead by rank deciles of model score
print("== A2. without Keenable signal features (same model)")
_, _, sc0 = run(T, main_model, BASE)
print(dict(auc=round(roc_auc_score(y,sc0),3), ap=round(average_precision_score(y,sc0),3), top100=hits(y,sc0), lead=lead(te,sc0)))

print("== B. seed sensitivity at 2026-10-22")
for name, make, cols, hist in (("main config (all features, 3 cutoffs)", main_model, FE, 3), ("live config (lr0.1 l7, no Keenable, 10 cutoffs)", live_model, BASE, 10)):
    per = []
    trh = pd.concat([elig(T - D(H + 14*j)) for j in range(hist)])
    scs = []
    for s in range(10):
        p = make(s).fit(trh[cols], trh["label"]).predict_proba(te[cols])[:,1]; scs.append(p); per.append((hits(y,p), round(roc_auc_score(y,p),3)))
    ens = np.mean(scs, axis=0)
    print(name, "| train rows", len(trh), "pos", int(trh.label.sum()), "| per-seed (hits, auc):", per, "| 10-seed ensemble:", hits(y,ens), round(roc_auc_score(y,ens),3), "lead", lead(te,ens))
    if "live" in name: live_sc = ens

print("== C. rolling origins, weekly, main config single seed and base features 10-seed ensemble")
rows = []
for k in range(0, 13):
    Tk = T - D(7*k)
    trk, tek, _ = run(Tk, main_model, FE)
    yk = tek["label"].to_numpy(); bk = base(tek).to_numpy()
    s_all = main_model(0).fit(trk[FE], trk["label"]).predict_proba(tek[FE])[:,1]
    s_b = np.mean([main_model(s).fit(trk[BASE], trk["label"]).predict_proba(tek[BASE])[:,1] for s in range(5)], axis=0)
    rows.append(dict(cutoff=str(Tk.date()), n=len(tek), pos=int(yk.sum()), exp_random=round(100*yk.mean(),1),
                     hits_all=hits(yk,s_all), hits_nosig5=hits(yk,s_b), hits_base=hits(yk,bk),
                     auc_all=round(roc_auc_score(yk,s_all),3), auc_nosig=round(roc_auc_score(yk,s_b),3), auc_base=round(roc_auc_score(yk,bk),3),
                     lead_all=lead(tek,s_all), lead_base=lead(tek,bk), lead_allpos=float((tek[tek.label==1]["notified_date"]-Tk).dt.days.median())))
r = pd.DataFrame(rows); print(r.to_string(index=False))
print("mean over origins:", r[["pos","hits_all","hits_nosig5","hits_base","exp_random","auc_all","auc_nosig","auc_base","lead_all","lead_base","lead_allpos"]].mean().round(2).to_dict())

print("== D. paired bootstrap at 2026-10-22, main config: model minus baseline")
rng = np.random.default_rng(1); dh, da, hh = [], [], []
N = len(y)
for _ in range(2000):
    i = rng.integers(0, N, N)
    if y[i].sum()==0: continue
    hm, hb = hits(y[i], sc[i]), hits(y[i], b[i]); dh.append(hm-hb); hh.append(hm); da.append(roc_auc_score(y[i],sc[i])-roc_auc_score(y[i],b[i]))
print("hits 95%%: %s ; hits diff 95%%: %s ; AUC diff 95%%: %s" % (np.percentile(hh,[2.5,97.5]).tolist(), np.percentile(dh,[2.5,97.5]).tolist(), np.round(np.percentile(da,[2.5,97.5]),3).tolist()))

print("== E. label vs claim at 2026-10-22")
s = short.copy()
e = te[["vnr","label"]].merge(s, on="vnr", how="left")
notified_in = e[(e.notified_date > T) & (e.notified_date <= T + D(H))]
print("eligible packs with a Fimea notice in (T, T+42]:", len(notified_in), "| of these labelled positive:", int(notified_in.label.sum()),
      "| labelled negative:", int((notified_in.label==0).sum()))
neg = notified_in[notified_in.label==0]
print("  negatives: started before T (already short, unannounced):", int((neg.start_date < T).sum()), "| start after T+42:", int((neg.start_date >= T+D(H)).sum()))
allneg = e[(e.label==0) & e.notified_date.notna()]
print("eligible negatives that have ANY shortage row today:", len(allneg), "| started before T:", int((allneg.start_date < T).sum()),
      "| notice after T+42:", int((allneg.notified_date > T+D(H)).sum()))
p = e[e.label==1]; gap = (p.notified_date - p.start_date).dt.days
print("positives: notice minus start, days: median %.0f, share notified on/after start %.2f, share notified >=7d before start %.2f" % (gap.median(), (gap>=0).mean(), (gap<=-7).mean()))

print("== F. shortages in today's file by start month (survivorship: Fimea drops ended shortages)")
st = short.assign(m=short.start_date.dt.to_period("M")).groupby("m").agg(n=("vnr","size"), ended_before_today=("end_date", lambda x: int((x < TODAY).sum())))
print(st.tail(14).T.to_string())
dur = (short.end_date - short.start_date).dt.days
print("announced duration (end-start) of rows in today's file: quartiles", dur.quantile([.1,.25,.5,.75]).tolist(), "| rows with end before snapshot date:", int((short.end_date < TODAY).sum()))
recent = short[(short.start_date >= TODAY - D(42)) & (short.start_date < TODAY)]
print("shortages starting in the last 42 days still in file:", len(recent), "| of those with announced duration < 42d:", int(((recent.end_date-recent.start_date).dt.days < 42).sum()))
for lo, hi in ((0,42),(42,84),(84,126),(126,168)):
    w = short[(short.start_date >= TODAY - D(hi)) & (short.start_date < TODAY - D(lo))]
    print("  starts %d-%d days ago: %d rows, announced duration <42d: %d, <84d: %d" % (lo, hi, len(w), int(((w.end_date-w.start_date).dt.days<42).sum()), int(((w.end_date-w.start_date).dt.days<84).sum())))

print("== G. Keenable signals and the label (ARC-21)")
v = sig.merge(via, on="id")
print("signals with a date:", len(v), v.via.value_counts().to_dict(), "| linked to a substance:", int(v.substance_id.notna().sum()))
short_now = packs[packs.vnr.isin(short[short.active].vnr)]
short_subs = set(i for ids in short_now.substance_ids for i in ids)
vs = v.dropna(subset=["substance_id"])
print("substances with any signal:", vs.substance_id.nunique(), "| of them short today:", len(set(vs.substance_id.astype(int)) & short_subs),
      "| share of substance-linked signals on substances short today: %.2f" % vs.substance_id.astype(int).isin(short_subs).mean())
te2 = te.assign(has_sig=(te.sig90_substance>0).astype(int))
print("test packs with sig90_substance>0: %d of %d; positive rate with signal %.4f vs without %.4f" % (te2.has_sig.sum(), len(te2), te2[te2.has_sig==1].label.mean(), te2[te2.has_sig==0].label.mean()))
print("AUC of sig90_substance alone:", round(roc_auc_score(y, te.sig90_substance),3))
pub_after = v[(v.published_at > T)]
print("signals published after the test cutoff (excluded by the date filter):", len(pub_after), "| published <= cutoff:", int((v.published_at<=T).sum()),
      "of which via search (today's index, today's snippet):", int(((v.published_at<=T)&(v.via=="search")).sum()))

print("== H. is the published probability calibrated? Emulate the publish step one horizon earlier")
T0 = T - D(H)   # 'test' window 2026-09-10, then 'now' = 2026-10-22 whose outcome is known
tr0, te0, sc0h = run(T0, main_model, FE)
full = pd.concat([tr0, te0[tr0.columns.intersection(te0.columns)]])
mdl = main_model(0).fit(full[FE], full["label"]); now = elig(T); raw = mdl.predict_proba(now[FE])[:,1]
lg = lambda x: np.log(np.clip(x,1e-6,1-1e-6)/(1-np.clip(x,1e-6,1-1e-6)))
pl = LogisticRegression().fit(lg(sc0h).reshape(-1,1), te0["label"])
pr = np.clip(pl.predict_proba(lg(raw).reshape(-1,1))[:,1], 0.0005, 0.99); yn = now["label"].to_numpy()
print("published-style probabilities at 2026-10-22: sum %.1f vs observed %d; AUC %.3f; top100 %d" % (pr.sum(), yn.sum(), roc_auc_score(yn,pr), hits(yn,pr)))
for name, lo, hi in (("Low <3.5%",0,.035),("Watch 3.5-6%",.035,.06),("High >=6%",.06,1.01),("of which >=12%",.12,1.01)):
    m_ = (pr>=lo)&(pr<hi); print("  %-14s n=%5d mean predicted %.3f observed %.3f (%d went short)" % (name, m_.sum(), pr[m_].mean() if m_.any() else float('nan'), yn[m_].mean() if m_.any() else float('nan'), yn[m_].sum()))
print("== I. live run 17 forecast bands (as of 2026-12-03)")
p17 = fc.probability.to_numpy()
for name, lo, hi in (("Low <3.5%",0,.035),("Watch 3.5-6%",.035,.06),("High >=6%",.06,1.01),("of which >=12%",.12,1.01)):
    m_ = (p17>=lo)&(p17<hi); print("  %-14s n=%5d share %.3f mean p %.3f" % (name, m_.sum(), m_.mean(), p17[m_].mean()))
print("  sum of probabilities %.1f over %d packs" % (p17.sum(), len(p17)))
