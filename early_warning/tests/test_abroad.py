"""Germany (BfArM) chains and flags, the new-only list and its random baseline. Synthetic fixtures."""
import tempfile
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

from early_warning import abroad as A
from early_warning import panel as P
from early_warning.backtest import Grid
from early_warning.score import rank_all, rank_matrix
from early_warning.tests.test_early_warning import DAY0, FIXTURE, UNITS, snapshots

HEAD = ("PZN;ENR;Bearbeitungsnummer;Referenzierte Erstmeldung;Meldungsart;Beginn;Ende;Datum der letzten Meldung;"
        "Art des Grundes;Arzneimittlbezeichnung;Atc Code;Wirkstoffe;Krankenhausrelevant;Zulassungsinhaber;Telefon;"
        "E-Mail;Grund;Anm. zum Grund;Alternativpräparat;Datum der Erstmeldung;Info an Fachkreise;Darreichungsform;"
        "klassifikation")


def line(bnr, ref, atc, first):
    cells = ["1", "2", bnr, ref, "Erstmeldung" if ref == "N/A" else "Änderungsmeldung", "01.01.2026", "01.01.2027",
             first, "x", "X", atc, "w", "nein", "h", "N/A", "N/A", "g", "N/A", "N/A", first, "Nein", "f", "versrel"]
    return ";".join(cells)


def write(folder: Path, day: str, rows: list[str]) -> Path:
    p = folder / f"bfarm_{day}.csv"
    p.write_bytes(("\n".join([HEAD] + rows) + "\n").encode("latin1"))
    return p


class ChainsTest(unittest.TestCase):
    def test_chains_and_atc(self):
        with tempfile.TemporaryDirectory() as tmp:
            f = write(Path(tmp), "2026-12-06", [
                line("LE1", "N/A", "A01AA01", "10.07.2026"),
                line("LE2", "LE1", "A01AA01", "01.08.2026"),          # update of LE1: same chain
                line("LE3", "N/A", "B01AB01, B01AB02", "20.07.2026"),  # two ATC codes in one field
                line("LE4", "N/A", "N/A", "20.07.2026"),               # no ATC: dropped
            ])
            c = A.chains(A.read_copy(f))
        self.assertEqual(sorted(map(tuple, c[["chain", "atc"]].values)),
                         [("LE1", "A01AA01"), ("LE3", "B01AB01"), ("LE3", "B01AB02")])
        self.assertEqual(c[c.chain == "LE1"].first_notice.iloc[0], pd.Timestamp("2026-07-10"))

    def test_copies_accumulate(self):
        with tempfile.TemporaryDirectory() as tmp:
            write(Path(tmp), "2026-12-06", [line("LE1", "N/A", "A01AA01", "10.07.2026")])
            write(Path(tmp), "2026-12-07", [line("LE9", "N/A", "C01CA24", "06.12.2026")])  # LE1 ended: gone
            c = A.load(Path(tmp))
        self.assertEqual(set(c.chain), {"LE1", "LE9"})

    def test_flags_use_first_notice_only(self):
        c = pd.DataFrame({"chain": ["a", "b"], "atc": ["A01AA01", "B01AB01"],
                          "first_notice": pd.to_datetime(["2026-07-10", "2026-01-01"])})
        before = A.flags_at(c, pd.Timestamp("2026-07-09"), UNITS)
        on = A.flags_at(c, pd.Timestamp("2026-07-10"), UNITS)
        self.assertFalse(before.loc["A01AA01"].any())
        self.assertTrue(on.loc["A01AA01", "de_open"] and on.loc["A01AA01", "de_new"])
        self.assertTrue(on.loc["B01AB01", "de_open"])
        self.assertFalse(on.loc["B01AB01", "de_new"])   # first notice more than 90 days before

    def test_panel_never_sees_a_later_notice(self):
        d = snapshots(FIXTURE)
        notice = DAY0 + pd.Timedelta(days=30)
        c = pd.DataFrame({"chain": ["a"], "atc": ["C01CA24"], "first_notice": [notice]})
        pan = P.build(d, UNITS, abroad_chains=c)
        r = pan[pan.atc == "C01CA24"].set_index("t")
        self.assertFalse(r.loc[r.index < notice, "de_open"].any())
        self.assertTrue(r.loc[r.index >= notice, "de_open"].all())
        self.assertFalse(P.build(d, UNITS)[A.FLAGS_ABROAD].any().any())


class NewOnlyListTest(unittest.TestCase):
    def setUp(self):
        d = snapshots(FIXTURE)
        c = pd.DataFrame({"chain": ["a"], "atc": ["D08AC02"], "first_notice": [DAY0]})
        self.pan = P.build(d, UNITS, abroad_chains=c)
        self.g = Grid(self.pan, P.reports(d).query("new").reset_index())
        self.flags = P.FLAGS + A.FLAGS_ABROAD
        self.cube = np.zeros(self.g.label.shape + (len(self.flags),), bool)
        self.cube[self.g.wi, self.g.ui] = self.pan[self.flags].to_numpy(bool)
        self.elig = np.ones(self.g.label.shape, bool)
        self.elig[self.g.wi, self.g.ui] = ~self.pan.sib_open.to_numpy(bool)
        self.n_sib = np.zeros(self.g.label.shape)
        self.days = np.zeros(self.g.label.shape)
        self.n_sib[self.g.wi, self.g.ui] = self.pan.n_sib_90
        self.days[self.g.wi, self.g.ui] = self.pan.days_since

    def test_restricted_ranking_matches_pandas(self):
        ranked, _ = rank_all(self.pan, self.flags)
        for top in (1, 2):
            fast = rank_matrix(self.cube, self.g.label, self.g.weeks, self.n_sib, self.days, top, self.elig)
            self.assertFalse((fast & ~self.elig).any())
            ok = ranked[~ranked.sib_open].groupby("t").head(top)
            self.assertTrue((self.g.matrix(ok[["t", "atc"]]) == fast).all(), top)

    def test_random_draw_respects_eligible(self):
        f = self.g.draw("random", np.random.default_rng(1), self.elig)
        self.assertFalse((f & ~self.elig).any())
        self.assertTrue((f.sum(1) == np.minimum(self.elig.sum(1), 30)).all())


if __name__ == "__main__":
    unittest.main()
