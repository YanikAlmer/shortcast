"""The English texts the stock-up list stores, as one fixture the web app's German rendering is tested against
(ARC-80). web/lib/ch-de.ts recognises these sentences and writes them in German; this test builds every kind of
text from the real template functions, on the synthetic fixtures of test_stockup.py, and compares them with
web/lib/ch-fixtures/stockup-texts.json. A change of wording here fails this test; regenerate the fixture with

  STOCKUP_TEXTS_WRITE=1 python -m unittest early_warning.tests.test_stockup_texts

and web/lib/ch-de.test.ts then fails until the German follows."""
import json
import os
import re
import unittest
from pathlib import Path

import pandas as pd

from early_warning import stockup as S
from early_warning.tests.test_stockup import REG, T, bwl_row, ctx, pack, reg_row

FIXTURE = Path(__file__).resolve().parents[2] / "web" / "lib" / "ch-fixtures" / "stockup-texts.json"
WITHDRAWN_REMARK = "Marktrückzug / retrait du marché / ritiro dal mercato"


def scenarios() -> list[dict]:
    """Items covering every reason, supplier note and shelf note the list can write."""
    azi, zithro, mepha = "7680676540036", "7680534880014", "7680677610035"
    out = []
    # The pack itself is short: started, with an expected end after both horizons.
    c = ctx([bwl_row("r1", azi, "J01FA10", "2026-08-21", "2027-04-02")], {"J01FA10": (14, 1.9, {"sib_open"})})
    out.append(S.item(pack(azi), {"on_hand": 2, "monthly_units": 6}, c))
    # Announced for later, no expected end.
    c = ctx([bwl_row("r1", azi, "J01FA10", "2027-05-01")], {"J01FA10": (5, 2.0, {"future_start"})})
    out.append(S.item(pack(azi), {"on_hand": 2, "monthly_units": 6}, c))
    # Short without an expected end; then withdrawn; then BWL's date within both horizons.
    c = ctx([bwl_row("r9", azi, "J01FA10", "2026-08-21")], {"J01FA10": (14, 1.9, {"sib_open"})})
    out.append(S.item(pack(azi), {"on_hand": 2, "monthly_units": 6}, c))
    c = ctx([bwl_row("r9", azi, "J01FA10", "2026-08-21", remark=WITHDRAWN_REMARK)], {"J01FA10": (14, 1.9, {"sib_open"})})
    out.append(S.item(pack(azi), {"on_hand": 2, "monthly_units": 6}, c))
    c = ctx([bwl_row("r1", azi, "J01FA10", "2026-08-21", "2026-12-20")], {"J01FA10": (14, 1.9, {"sib_open"})})
    out.append(S.item(pack(azi), {"on_hand": 2, "monthly_units": 6}, c))
    # BWL's date within 90 days but after 30, with no range at 30 days (the table without a range there).
    c = ctx([bwl_row("r1", azi, "J01FA10", "2026-08-21", "2027-01-20")], {"J01FA10": (14, 1.9, {"sib_open"})})
    c["calibrated"] = {**c["calibrated"], 90: {**c["calibrated"][90], "before": {**c["calibrated"][90]["before"], "range": False}}}
    out.append(S.item(pack(azi), {"on_hand": 2, "monthly_units": 6}, c))
    # A sibling is short now: one report, then two.
    c = ctx([bwl_row("r1", azi, "J01FA10", "2026-08-21")], {"J01FA10": (14, 1.9, {"sib_open"})})
    out.append(S.item(pack(zithro), {"on_hand": 4, "monthly_units": 6}, c))
    c = ctx([bwl_row("r1", azi, "J01FA10", "2026-08-21"), bwl_row("r2", mepha, "J01FA10", "2026-09-02")],
            {"J01FA10": (3, 2.5, {"sib_open"})})
    out.append(S.item(pack(zithro), {"on_hand": 4, "monthly_units": 6}, c))
    # A sibling was listed in the last 90 days, a withdrawal remark, a coming shortage, a related substance.
    old = bwl_row("r3", azi, "J01FA10", "2026-08-21", remark=WITHDRAWN_REMARK, day=T - pd.Timedelta(days=30))
    c = ctx([old, bwl_row("r4", mepha, "J01FA10", "2027-02-01"), bwl_row("r5", "7680000000001", "J01FA09", "2026-10-01")],
            {"J01FA10": (40, 0.6, {"sib_recent", "withdrawal", "future_start", "sub_open"})})
    out.append(S.item(pack(zithro), {"on_hand": 4, "monthly_units": 6}, c))
    # Rank notes in the low band; a pack outside BWL's substances.
    c = ctx(rank_rows={"J01FA10": (120, 0.1, set())})
    out.append(S.item(pack(zithro), {"on_hand": 4, "monthly_units": 6}, c))
    out.append(S.item(pack("7680999990011"), {"on_hand": 30, "monthly_units": 30}, ctx()))
    # Illness waves: every pathogen drives a category; then no wave; then unknown usage.
    waves = {"flu": 1.76, "covid": 1.3, "rsv": 1.2}
    out.append(S.item(pack("7680438380016"), {"on_hand": 3, "monthly_units": 30}, ctx(ratios=waves)))
    out.append(S.item(pack("7680551960010"), {"on_hand": 2, "monthly_units": 6}, ctx(ratios=waves)))
    # A COVID wave (its reason carries the weak-alarm sentence, ARC-93): an adult fever pack, not in the register fixture.
    adult = pd.Series({"gtin": "7680000000000", "atc": "N02BE01", "name": "Panadol 500 mg, Filmtabletten"})
    out.append({"reasons": S.shelf_part(adult, {"on_hand": 3, "monthly_units": 30}, ctx(ratios=waves), False)["reasons"],
                "supplier_note": None, "shelf_note": None})
    out.append(S.item(pack("7680551960010"), {"on_hand": 2, "monthly_units": 6}, ctx()))
    out.append(S.item(pack("7680551960010"), {"on_hand": 2, "monthly_units": None}, ctx(ratios=waves)))
    return out


def bag_units() -> list[str]:
    """BAG's case units as pipeline/forecast_surge.py names them (read from the source: importing it needs the
    pipeline's own path set-up)."""
    src = (Path(__file__).resolve().parents[2] / "pipeline" / "forecast_surge.py").read_text(encoding="utf-8")
    line = next(ln for ln in src.splitlines() if ln.startswith("BAG_UNIT = "))
    return sorted(set(re.findall(r'"[a-z]+": "([^"]+)"', line)))


def texts() -> dict:
    items = scenarios()
    reasons = [{"type": r["type"], "text": r["text"], "source_label": r["source_label"]} for i in items for r in i["reasons"]]
    return {
        "reasons": reasons,
        "supplier_notes": sorted({i["supplier_note"] for i in items if i["supplier_note"]}),
        "shelf_notes": sorted({i["shelf_note"] for i in items if i["shelf_note"]}
                              | {f"{c['label']}: no weekly Swiss series for this wave yet, so no forecast. Shown for context."
                                 for c in S.CATEGORIES.values() if not c["elasticity"]}),
        "categories": {k: v["label"] for k, v in S.CATEGORIES.items()},
        "illness_map": S.ILLNESS_MAP,
        "pathogens": S.PATHOGEN_NAME,
        "labels": [S.BWL_LABEL, S.BAG_LABEL],
        "units": bag_units(),
    }


class StockupTextsTest(unittest.TestCase):
    def test_every_kind_of_text_is_built(self):
        t = texts()
        kinds = {r["type"] for r in t["reasons"]}
        self.assertEqual(kinds, {"bwl_announced", "bwl_duration", "bwl_sibling", "illness_wave"})
        self.assertEqual(len({r["text"].split(":")[0] for r in t["reasons"] if r["type"] == "bwl_sibling"}), 4)

    def test_fixture_matches_the_template_functions(self):
        t = json.loads(json.dumps(texts(), ensure_ascii=False))
        if os.environ.get("STOCKUP_TEXTS_WRITE") == "1":
            FIXTURE.parent.mkdir(parents=True, exist_ok=True)
            FIXTURE.write_text(json.dumps(t, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        self.assertTrue(FIXTURE.exists(), f"{FIXTURE} is missing; write it with STOCKUP_TEXTS_WRITE=1")
        self.assertEqual(json.loads(FIXTURE.read_text(encoding="utf-8")), t,
                         "the stock-up wording changed: regenerate the fixture (STOCKUP_TEXTS_WRITE=1) and update web/lib/ch-de.ts")


if __name__ == "__main__":
    unittest.main()
