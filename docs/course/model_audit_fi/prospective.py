"""Prospective check: the forecasts published on 2026-12-03 against Fimea's shortage file downloaded on 2026-12-08.
usage: python prospective.py <pipeline dir> <onset.pkl> <slip.pkl> <Saatavuushairiot.txt>   (writes nothing)"""
import sys, pickle, warnings
warnings.filterwarnings("ignore")
sys.path.insert(0, sys.argv[1])
import numpy as np, pandas as pd
from sklearn.metrics import roc_auc_score
import forecast_onset as fo
packs, short, sig, via, fc = pickle.load(open(sys.argv[2], "rb"))
f18, active, obs, chg = pickle.load(open(sys.argv[3], "rb"))
new = pd.read_csv(sys.argv[4], sep=";", dtype=str, encoding="utf-8-sig")
new.columns = ["vnr","active","start","end","notified","modified","company"]
for c in ("start","end","notified","modified"): new[c] = pd.to_datetime(new[c])
new["vnr"] = new.vnr.str.strip()
T = pd.Timestamp("2026-12-03"); NOW = pd.Timestamp("2026-12-08")
old = short.copy()
print("rows 3 Dec: %d, rows 8 Dec: %d" % (len(old), len(new)))
gone = old[~old.vnr.isin(new.vnr)]; added = new[~new.vnr.isin(old.vnr)]
print("dropped from the file in 5 days: %d (%.1f%% of rows); their announced end: before 8 Dec %d, later %d; had started within 42 days before 3 Dec: %d"
      % (len(gone), 100*len(gone)/len(old), int((gone.end_date < NOW).sum()), int((gone.end_date >= NOW).sum()), int((gone.start_date >= T - pd.Timedelta(days=42)).sum())))
print("added in 5 days: %d; notified after 3 Dec: %d; notified on/before 3 Dec (late in file): %d; start >= 3 Dec: %d"
      % (len(added), int((added.notified > T).sum()), int((added.notified <= T).sum()), int((added.start >= T).sum())))
# onset: live run 17 probabilities vs 'got a new row in the file within 5 days'
f = fc.copy(); f["y"] = f.vnr.isin(added.vnr).astype(int)
print("onset run 17: %d forecast packs, %d of the %d new rows are forecast packs" % (len(f), f.y.sum(), len(added)))
ft = fo.features(packs, short, sig, T); ft = ft[ft.eligible][["vnr","short_same_substance","short_same_atc4","new30_same_mah"]]
f = f.merge(ft, on="vnr", how="left").fillna(0); f["base"] = f.short_same_substance*1000 + f.short_same_atc4*10 + f.new30_same_mah
if f.y.sum():
    order = f.sort_values("probability", ascending=False).reset_index(drop=True)
    print("  AUC model %.3f, rule of thumb %.3f; new shortages inside top-100: model %d, rule %d (random %.2f)"
          % (roc_auc_score(f.y, f.probability), roc_auc_score(f.y, f.base), order.head(100).y.sum(), f.sort_values("base", ascending=False).head(100).y.sum(), 100*f.y.mean()))
    for name, lo, hi in (("Low <3.5%",0,.035),("Watch 3.5-6%",.035,.06),("High >=6%",.06,1.01)):
        m = (f.probability>=lo)&(f.probability<hi); print("  %-13s packs %5d, new shortages in 5 days %2d (%.2f%%)" % (name, m.sum(), f[m].y.sum(), 100*f[m].y.mean()))
    rng = np.random.default_rng(0); N=len(f); yy=f.y.to_numpy(); pp=f.probability.to_numpy(); bb=f.base.to_numpy(); a=[]; d=[]
    for _ in range(2000):
        i = rng.integers(0,N,N)
        if yy[i].sum()==0: continue
        am = roc_auc_score(yy[i],pp[i]); a.append(am); d.append(am-roc_auc_score(yy[i],bb[i]))
    print("  bootstrap 95%% AUC model %s, model minus rule %s" % (np.round(np.percentile(a,[2.5,97.5]),3).tolist(), np.round(np.percentile(d,[2.5,97.5]),3).tolist()))
# slip: run 18 vs end dates moved in 5 days
both = old.merge(new, on="vnr"); both["move"] = (both.end - both.end_date).dt.days
print("rows in both files: %d; end moved later: %d (>14 d: %d); earlier: %d; unchanged: %d" % (len(both), (both.move>0).sum(), (both.move>14).sum(), (both.move<0).sum(), (both.move==0).sum()))
s = f18.merge(both[["vnr","move"]], on="vnr", how="left"); s["gone"] = s.vnr.isin(gone.vnr)
print("slip run 18: %d scored; still listed %d; dropped (ended) %d" % (len(s), s.move.notna().sum(), s.gone.sum()))
k = s[s.move.notna()].copy(); k["y"] = (k.move>14).astype(int)
if k.y.sum():
    print("  end moved >14 d later in 5 days: %d of %d (%.1f%%); mean slip probability of those %.3f vs others %.3f; AUC %.3f"
          % (k.y.sum(), len(k), 100*k.y.mean(), k[k.y==1].probability.mean(), k[k.y==0].probability.mean(), roc_auc_score(k.y, k.probability)))
    print("  flagged >=50%%: %d, of which moved %d; median move of movers %s days" % ((k.probability>=.5).sum(), k[k.probability>=.5].y.sum(), k[k.y==1].move.median()))
    k2 = k.assign(y7=(k.move>0).astype(int)); print("  any later move: %d; AUC %.3f" % (k2.y7.sum(), roc_auc_score(k2.y7, k2.probability)))
due = s.merge(old[["vnr","end_date"]], on="vnr"); due = due[(due.end_date >= T) & (due.end_date < NOW)]
print("  scored packs whose announced end fell in 3-7 Dec: %d; dropped from file (back on time) %d; still listed %d; mean slip p: dropped %.3f, still listed %.3f"
      % (len(due), due.gone.sum(), (~due.gone).sum(), due[due.gone].probability.mean() if due.gone.any() else float('nan'), due[~due.gone].probability.mean() if (~due.gone).any() else float('nan')))
