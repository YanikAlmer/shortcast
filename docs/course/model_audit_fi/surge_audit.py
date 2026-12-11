"""Illness model: error per season against 'no change' and 'growth only', from the committed THL file. usage: python surge_audit.py <pipeline dir> <thl csv>"""
import sys; sys.path.insert(0, sys.argv[1])
from datetime import date, timedelta
from collections import defaultdict
import surge_model as m
data = m.parse_thl(open(sys.argv[2], encoding="utf-8").read())
rows = [r for r in m.rows(data) if m.usable(r)]
agg = defaultdict(lambda: [0, 0.0, 0.0, 0.0, 0, 0, 0])
for season in range(2019, 2027):
    if season == m.PANDEMIC_SEASON: continue
    start = date.fromisocalendar(season, 27, 1)
    train = [r for r in rows if r.y is not None and r.t + timedelta(weeks=2) < start]
    if len(train) < 50: continue
    coef = m.fit(train)
    for r in rows:
        if m.season_of(r.t) != season or r.y is None or not m.in_season(r.t) or r.pathogen not in m.VALIDATED: continue
        yh = m.predict(coef, r); a = agg[season]
        a[0] += 1; a[1] += abs(r.y - yh); a[2] += abs(r.y); a[3] += abs(r.y - r.g)
        ev, al = m.is_event(r), m.is_alert(yh, r.now); a[4] += ev; a[5] += ev and al; a[6] += al
print("season  n   model  no-change  growth-only  surges caught alerts")
for s, a in sorted(agg.items()):
    print("%d/%02d %3d  %.3f  %.3f      %.3f        %3d    %3d    %3d" % (s, (s+1) % 100, a[0], a[1]/a[0], a[2]/a[0], a[3]/a[0], a[4], a[5], a[6]))
print("weeks per pathogen:", {p: (len(s), min(s).isoformat(), max(s).isoformat()) for p, s in data.items()})
