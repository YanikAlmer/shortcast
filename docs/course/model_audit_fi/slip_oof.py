"""Capture the out-of-fold slip probabilities that predict.backtest.run computes (no refit of our own). Writes JSON to argv[1]."""
import json, sys
from predict import backtest as bt
from predict.labels import load_labels
from predict.model import SlipModel
rec = []
orig = SlipModel.predict_row
def spy(self, r):
    p = orig(self, r); rec.append((len(self.labels), r["key"], r["start"], r["official_end_t0"], p)); return p
SlipModel.predict_row = spy
rows = load_labels(); res = bt.run(rows)
oof = [x for x in rec if x[0] < len(rows)]
json.dump({"oof": oof, "res": res["slip_probability"]["model"]}, open(sys.argv[1], "w"))
print(len(oof), res["slip_probability"]["model"])
