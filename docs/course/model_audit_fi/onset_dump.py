"""Dump the three frames forecast_onset.load() reads to a local pickle (read-only session), so the audit reruns offline."""
import sys, pickle, warnings
warnings.filterwarnings("ignore")
sys.path.insert(0, sys.argv[1]); sys.path.insert(0, sys.argv[2])
from ro import connect
import forecast_onset as fo
with connect() as c:
    packs, short, sig = fo.load(c)
    import pandas as pd
    via = pd.read_sql("select id, via, source_domain, official from signal where published_at is not null", c)
    fc = pd.read_sql("select vnr, probability, abstained from forecast where run_id=17", c)
pickle.dump((packs, short, sig, via, fc), open(sys.argv[3], "wb"))
print(len(packs), len(short), len(sig), len(fc))
