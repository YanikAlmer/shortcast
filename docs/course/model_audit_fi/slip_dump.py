import sys, pickle, warnings
warnings.filterwarnings("ignore")
sys.path.insert(0, sys.argv[1]); sys.path.insert(0, sys.argv[2])
from ro import connect
import pandas as pd
from predict.register import ACTIVE_SQL
with connect() as c:
    f18 = pd.read_sql("select vnr, probability, horizon_days, predicted_end, abstained from forecast where run_id=18", c)
    cur = c.execute(ACTIVE_SQL); cols=[d.name for d in cur.description]; active = [dict(zip(cols,r)) for r in cur.fetchall()]
    obs = pd.read_sql("select vnr, observed_at, start_date, end_date, source from end_date_observation", c)
    chg = pd.read_sql("select * from shortage_change", c)
pickle.dump((f18, active, obs, chg), open(sys.argv[3], "wb")); print(len(f18), len(active), len(obs), len(chg))
