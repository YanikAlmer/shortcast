"""Tests for the onset reproduction (ARC-90) on small made-up frames. No database, no network.

Run: PYTHONPATH=pipeline python -m unittest pipeline.test_onset_repro   (or from pipeline/: python -m unittest test_onset_repro)
"""
from __future__ import annotations

import os
import pickle
import sys
import tempfile
import unittest
from unittest import mock

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

sys.path.insert(0, os.path.dirname(__file__))
import forecast_heavy as fh  # noqa: E402
import forecast_onset as fo  # noqa: E402
import onset_headline as oh  # noqa: E402

TODAY = "2026-12-03"

# FEATURES as it was on main before the split (main d010b7e), copied here on purpose.
FEATURES_BEFORE = [
    "eu_critical", "mandatory_reserve", "parallel_import", "biological", "special_permit", "injectable",
    "n_active", "years_on_market", "group_size_available", "substance_mahs", "mah_products",
    "short_same_group", "short_same_substance", "short_same_mah", "short_same_atc4",
    "new30_same_substance", "new30_same_mah", "new30_same_atc4",
    "sig90_substance", "sig90_mah", "sig90_foreign_shortage",
]


def made_up_frames(n_packs: int = 600, seed: int = 0):
    """Frames shaped like forecast_onset.load()'s output, with shortages spread from March to December 2026."""
    rng = np.random.default_rng(seed)
    subs = rng.integers(1, 60, n_packs)
    packs = pd.DataFrame({
        "vnr": [f"{i:06d}" for i in range(n_packs)], "product_id": rng.integers(0, 300, n_packs),
        "name": "x", "strength": "1 mg", "form": rng.choice(["tabletti", "injektioneste"], n_packs), "route": "oral",
        "atc": [f"N02BE{s % 7:02d}" for s in subs], "substitution_group": [f"g{s % 40}" if s % 5 else None for s in subs],
        "substance_ids": [[int(s)] if s % 11 else [] for s in subs], "substance_names": "x",
        "mah": rng.choice(["Orion", "Teva", "Sandoz", "Krka"], n_packs),
        "eu_critical": rng.random(n_packs) < .1, "mandatory_reserve": rng.random(n_packs) < .3,
        "parallel_import": rng.random(n_packs) < .1, "biological": False, "special_permit": False,
        "on_market": rng.random(n_packs) < .95, "market_start": pd.to_datetime("2015-01-01"),
    })
    packs["substance_key"] = packs["substance_ids"].apply(lambda x: ",".join(map(str, x)))
    packs["atc4"] = packs["atc"].str[:5]
    hit = rng.random(n_packs) < .3
    start = pd.to_datetime("2026-03-01") + pd.to_timedelta(rng.integers(0, 275, hit.sum()), unit="D")
    short = pd.DataFrame({"vnr": packs.loc[hit, "vnr"].to_numpy(), "start_date": start,
                          "end_date": start + pd.Timedelta(days=60),
                          "notified_date": start - pd.to_timedelta(rng.integers(-5, 10, hit.sum()), unit="D")})
    short["active"] = short["end_date"] > pd.Timestamp(TODAY)
    sig = pd.DataFrame({"id": range(80), "kind": rng.choice(["foreign_shortage", "recall"], 80),
                        "published_at": pd.to_datetime("2026-05-01") + pd.to_timedelta(rng.integers(0, 200, 80), unit="D"),
                        "substance_id": rng.integers(1, 60, 80).astype(float), "company": "Orion", "country": "SE",
                        "via": rng.choice(["search", "timemachine"], 80)})
    return packs, short, sig


def cheap_candidates():
    return {"logreg": lambda s: make_pipeline(StandardScaler(), LogisticRegression(C=0.1, class_weight="balanced", max_iter=500))}


class DryRunWritesNothing(unittest.TestCase):
    def setUp(self):
        self.frames = made_up_frames()
        self.patches = [mock.patch.object(fh, "candidates", cheap_candidates), mock.patch.object(fh, "SEEDS", 2),
                        mock.patch("builtins.print")]
        for p in self.patches:
            p.start()

    def tearDown(self):
        for p in self.patches:
            p.stop()

    def test_dump_dry_run_never_connects(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "dump.pkl")
            with open(path, "wb") as f:
                pickle.dump(self.frames, f)
            with mock.patch.object(fh, "connect", side_effect=AssertionError("connected")) as c, \
                    mock.patch.object(fh, "log", side_effect=AssertionError("logged")):
                m = fh.main(["--dump", path, "--today", TODAY, "--boot", "20", "--jobs", "1"])
            c.assert_not_called()
        self.assertEqual(m["test_cutoff"], "2026-10-22")
        self.assertIn("ci95", m)
        self.assertEqual(m["seeds"], 2)
        self.assertEqual(m["headline"]["n_dates"], 13)

    def test_database_dry_run_is_read_only(self):
        conn = mock.MagicMock()
        conn.__enter__.return_value = conn
        with mock.patch.object(fh, "connect", return_value=conn) as c, mock.patch.object(fh, "load", return_value=self.frames), \
                mock.patch.object(fh, "log", side_effect=AssertionError("logged")):
            fh.main(["--dry-run", "--today", TODAY, "--boot", "20", "--jobs", "1", "--no-headline"])
        self.assertEqual(c.call_count, 1)  # only the read-only session
        sql = [str(call.args[0]).lower() for call in conn.execute.call_args_list]
        self.assertEqual(sql, ["set default_transaction_read_only = on"])
        conn.cursor.assert_not_called()


class FeatureSplitLeavesOnsetUnchanged(unittest.TestCase):
    def test_features_list_is_the_same(self):
        self.assertEqual(fo.FEATURES, FEATURES_BEFORE)
        self.assertEqual(fo.BASE_FEATURES + fo.SIGNALS, fo.FEATURES)
        self.assertFalse(any(f.startswith("sig") for f in fo.BASE_FEATURES))

    def test_features_ignore_the_extra_via_column(self):
        packs, short, sig = made_up_frames()
        T = pd.Timestamp("2026-10-22")
        a = fo.features(packs, short, sig, T)
        b = fo.features(packs, short, sig.drop(columns="via"), T)
        pd.testing.assert_frame_equal(a, b)
        self.assertTrue(set(fo.FEATURES) <= set(a.columns))
        self.assertGreater(a["sig90_substance"].sum(), 0)

    def test_company_signal_count_matches_the_old_per_pack_loop(self):
        """sig90_mah is counted once per company since ARC-91; it must equal the old loop over every pack."""
        packs, short, sig = made_up_frames()
        packs.loc[packs.index[:5], "mah"] = [None, "", "Orion Pharma", "Teva", "KRKA d.d."]
        sig["company"] = pd.array((["Orion", "orion pharma oy", None, "Krka", "teva", "Sandoz"] * 14)[:80], dtype="string")
        T = pd.Timestamp("2026-10-22")
        got = fo.features(packs, short, sig, T)
        s90 = sig[(sig["published_at"] <= T) & (sig["published_at"] > T - pd.Timedelta(days=90))]
        mah_sig = s90.dropna(subset=["company"]).assign(c=lambda d: d["company"].str.lower())
        old = packs["mah"].fillna("").str.lower().apply(
            lambda m: int(sum(1 for c in mah_sig["c"] if m and (c in m or m in c))) if m else 0)
        self.assertEqual(got["sig90_mah"].tolist(), old.tolist())
        self.assertEqual(str(got["sig90_mah"].dtype), "int64")
        self.assertGreater(got["sig90_mah"].sum(), 0)
        self.assertEqual(got["sig90_mah"].iloc[0], 0)
        self.assertEqual(got["sig90_mah"].iloc[1], 0)


class HeadlineIsDeterministic(unittest.TestCase):
    def made_up_dates(self, seed=0):
        rng = np.random.default_rng(seed)
        out = []
        for k in range(4):
            n = 400
            y = (rng.random(n) < .08).astype(int)
            out.append({"T": pd.Timestamp("2026-10-22") - pd.Timedelta(days=7 * k), "y": y,
                        "cluster": np.array([f"s{i % 50}" for i in range(n)]),
                        "rule": rng.integers(0, 3, n).astype(float) + y * rng.random(n),
                        "model": rng.random((3, n)) + y * .4})
        return out

    def test_same_input_same_output(self):
        a = oh.headline(self.made_up_dates(), boot=50)
        b = oh.headline(self.made_up_dates(), boot=50)
        self.assertEqual(a, b)
        self.assertEqual(a["n_dates"], 4)
        self.assertEqual(a["seeds"], 3)
        lo, hi = a["ci95"]["auc_model"]
        self.assertLessEqual(lo, hi)

    def test_bootstrap_seed_moves_only_the_range(self):
        a = oh.headline(self.made_up_dates(), boot=50, boot_seed=1)
        b = oh.headline(self.made_up_dates(), boot=50, boot_seed=2)
        for k in ("auc_model", "auc_rule", "lift_model", "lift_rule", "per_date"):
            self.assertEqual(a[k], b[k])

    def test_weighted_hits_equal_the_expanded_list(self):
        rng = np.random.default_rng(3)
        y, s, w = (rng.random(50) < .3).astype(int), rng.random(50), rng.integers(0, 3, 50).astype(float)
        order = np.argsort(-s, kind="stable")
        expanded = np.repeat(np.arange(50), w.astype(int))
        top = expanded[np.argsort(-s[expanded], kind="stable")][:10]
        self.assertEqual(oh._weighted_hits(order, y, w, 10), float(y[top].sum()))


if __name__ == "__main__":
    unittest.main()
