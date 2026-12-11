"""Stock-up list (task E6). Synthetic fixtures, except the last class, which builds the real context from
data/ch/ (BWL cube, register, BAG) and is skipped when that copy is missing."""
import datetime as dt
import re
import unittest

import pandas as pd

from early_warning import stockup as S
from early_warning.panel import FLAGS
from predict_ch.duration import DATA
from predict_ch.tests.tables import CAL

TODAY = dt.date(2026, 12, 6)
T = pd.Timestamp(TODAY)
ALLOWED = {"bwl_sibling", "bwl_announced", "bwl_duration", "illness_wave"}
REJECTED = {"structure", "scout_event", "abroad", "curve_caption"}


def reg_row(gtin, atc, name, holder, family=None, size="20 TABL", substance=None):
    # One made-up declared substance per ATC code unless told otherwise: alternative() compares them (ARC-128).
    return {"gtin": gtin, "auth_no": gtin[4:9], "seq_no": "1", "pack_code": gtin[9:12], "name": name,
            "pack_size": size, "substance": substance if substance is not None else f"substantia {atc.lower()}", "atc": atc, "holder": holder, "form": S.form_of(name),
            "strength": S.parse_strength(name), "dispensing": "A", "form_key": S.form_key(name),
            "holder_key": S.normalise_holder(holder), "family": family or gtin[4:9]}


REG = pd.DataFrame([
    reg_row("7680676540036", "J01FA10", "Azithromycin Spirig HC 500 mg, Filmtabletten", "Spirig HealthCare AG"),
    reg_row("7680534880014", "J01FA10", "Zithromax 500 mg, Filmtabletten", "Pfizer AG"),
    reg_row("7680677610035", "J01FA10", "Azithromycin-Mepha 500 mg, Filmtabletten", "Mepha Pharma AG"),
    reg_row("7680677610011", "J01FA10", "Azithromycin-Mepha 250 mg, Filmtabletten", "Mepha Pharma AG"),
    reg_row("7680438380016", "N02BE01", "Dafalgan Kinder, Sirup", "UPSA Switzerland AG", size="90 ML"),
    reg_row("7680551960010", "J05AH02", "Tamiflu 75 mg, Kapseln", "Roche Pharma (Schweiz) AG", size="10 KAP"),
    reg_row("7680999990011", "C10AA05", "Atorvastatin X 20 mg, Filmtabletten", "X AG"),
])


def ranks(rows: dict) -> pd.DataFrame:
    """rows: atc -> (rank, score, set of active flags)."""
    out = []
    for atc, (rank, score, on) in rows.items():
        r = {"atc": atc, "rank": rank, "score": score, "band": S.band(rank, score), "n_sib_90": 1, "days_since": 5}
        r.update({f: f in on for f in FLAGS})
        out.append(r)
    cols = ["atc", "rank", "score", "band", "n_sib_90", "days_since"] + FLAGS
    return pd.DataFrame(out, columns=cols).set_index("atc")


def bwl_row(rid, gtin, atc, start, expected=None, remark="", name="BWL NAME", day=T):
    return {"obs": f"https://health.ld.admin.ch/fones/supply-disruptions/observation/{day:%Y-%m-%d}/{rid}",
            "validFrom": day, "status": "open", "rid": rid, "gtin": gtin, "atc": atc, "start": pd.Timestamp(start),
            "expected": pd.Timestamp(expected) if expected else pd.NaT, "remark": remark, "name": name,
            "pub": pd.Timestamp(start)}


def ctx(open_rows=(), rank_rows=None, ratios=None):
    d = pd.DataFrame(list(open_rows)) if open_rows else pd.DataFrame(columns=list(bwl_row("x", "1", "A", "2026-01-01")))
    op = S.open_reports(d) if len(d) else d.assign()
    ill = {p: {"ratio_used": r, "ratio_2w": r, "ratio_4w": r, "validated": p != "rsv", "alert": False,
               "cases_last_2w": 100, "cases_prev_2w": 80, "week": "2026-W48", "unit": "lab-confirmed cases",
               "summary": "", "source_url": S.BAG_PAGE[p],
               "data_url": f"https://api.idd.bag.admin.ch/api/v1/export/20261202/{p}/csv"}
           for p, r in (ratios or {"flu": 1.0, "covid": 1.0, "rsv": 1.0}).items()}
    return {"today": TODAY, "t": T, "d": d, "open": op, "open_gtins": set(op.gtin) if len(op) else set(),
            "register": REG, "names": {g: n for g, n in zip(REG.gtin, REG.name)},
            "ranks": ranks(rank_rows or {}), "calibrated": CAL,
            "illness": {"pathogens": ill}}


def pack(gtin):
    return REG.set_index("gtin", drop=False).loc[gtin]


class RegisterTest(unittest.TestCase):
    def test_gtin_check_digit_matches_bwl_gtins(self):
        self.assertEqual(S.gtin("67654", "3"), "7680676540036")
        self.assertEqual(S.gtin("58018", "13"), "7680580180137")
        self.assertEqual(S.gtin("43838", "1"), "7680438380016")

    def test_strength_from_name(self):
        self.assertEqual(S.parse_strength("Zithromax 500 mg, Filmtabletten"), "500 mg")
        self.assertIsNone(S.parse_strength("Cip eco 500, Filmtabletten"))   # a bare number is no strength (ARC-128)
        self.assertEqual(S.parse_strength("Augmentin 1 g (875/125), Filmtabletten"), "1000 mg")
        self.assertEqual(S.parse_strength("Amoxi-Mepha 200 mg/4 mL, Granulat"), "200 mg/4 ml")
        self.assertEqual(S.parse_strength("Dafalgan, Brausetabletten 500 mg"), "500 mg")  # strength after the comma
        self.assertIsNone(S.parse_strength("Dafalgan Kinder, Sirup"))

    def test_form_key_drops_strength(self):
        self.assertEqual(S.form_key("Dafalgan, Brausetabletten 500 mg"), "brausetabletten")
        self.assertEqual(S.form_key("Zithromax 500 mg, Filmtabletten"), "filmtabletten")
        self.assertEqual(S.form_key("Fraxiparine 0,3 mL, Injektionslösung"), "injektionslösung")


class DecimalCommaTest(unittest.TestCase):
    """Swissmedic writes decimals with a comma; the comma before the form is the first one that is not between two
    digits (ARC-73). All names are real register names of 30 Nov 2026, except the bare '4 g/0,5 g'."""

    def test_split_at_the_first_comma_that_is_not_a_decimal(self):
        self.assertEqual(S.split_name("Cip eco 500, Filmtabletten"), ("Cip eco 500", "Filmtabletten"))
        self.assertEqual(S.split_name("Lexotanil 1,5, Tabletten"), ("Lexotanil 1,5", "Tabletten"))
        self.assertEqual(S.split_name("Co-Amoxicillin Labatec 1,2 g i.v., poudre pour solution pour injection/perfusion"),
                         ("Co-Amoxicillin Labatec 1,2 g i.v.", "poudre pour solution pour injection/perfusion"))
        self.assertEqual(S.split_name("Formasan, Injektionslösung (i.m., s.c.)"), ("Formasan", "Injektionslösung (i.m., s.c.)"))
        self.assertEqual(S.split_name("Eylea, 2 mg/0,05 ml, Injektionslösung in Durchstechflasche"),
                         ("Eylea", "2 mg/0,05 ml, Injektionslösung in Durchstechflasche"))
        self.assertEqual(S.split_name("Dicloabak 0,1% collyre"), ("Dicloabak 0,1% collyre", ""))
        self.assertEqual(S.form_of("Protopic 0,03 %, Salbe"), "Salbe")

    def test_decimal_comma_strengths(self):
        cases = {
            "Co-Amoxicillin Labatec 1,2 g i.v., poudre pour solution pour injection/perfusion": "1200 mg",
            "Fraxiparine 0,3 mL, Injektionslösung": "0.3 ml",                  # a volume stays a volume
            "Piperacillin/Tazobactam Sandoz 4,5 g, Pulver zur Herstellung einer Infusionslösung": "4500 mg",
            "Lexotanil 1,5, Tabletten": None,                                  # a bare number is no strength
            "Protopic 0,03 %, Salbe": "0.03 %",
            "Pyzchiva 45 mg/0,5 ml, Injektionslösung in einer Durchstechflasche": "45 mg/0.5 ml",
            "Co-Irbesartan Sandoz 300/12,5 mg, Filmtabletten": "300 mg/12.5 mg",  # combination, both in mg
            "Piperacillin/Tazobactam Fresenius i.v. 4 g/0.5 g, Pulver zur Herstellung einer Infusionslösung": "4000 mg/500 mg",
            "Piperacillin/Tazobactam 4 g/0,5 g": "4000 mg/500 mg",
            "Eylea, 2 mg/0,05 ml, Injektionslösung in Durchstechflasche": "2 mg/0.05 ml",  # strength after the comma
            "Cip eco 500, Filmtabletten": None,                                # a real comma after a bare number
            "Pemetrexed Provectis 100 ml, Infusionslösung": "100 ml",
        }
        for name, want in cases.items():
            self.assertEqual(S.parse_strength(name), want, name)

    def test_combinations_are_not_alternatives_of_each_other(self):
        self.assertNotEqual(S.parse_strength("Co-Irbesartan Sandoz 300/12,5 mg, Filmtabletten"),
                            S.parse_strength("Co-Irbesartan Sandoz 300/25 mg, Filmtabletten"))

    def test_three_part_combinations_keep_every_part(self):
        # Coordinator review of ARC-73: the third substance was dropped, so the 12.5 mg and 25 mg packs compared equal.
        cases = {
            "Amlodipin Valsartan HCT Sandoz 10 mg/160 mg/12.5 mg , Filmtabletten": "10 mg/160 mg/12.5 mg",
            "Amlodipin Valsartan HCT Sandoz 10 mg/160 mg/25 mg, Filmtabletten": "10 mg/160 mg/25 mg",
            "Amlodipin-Valsartan-HCT-Mepha 5mg/160mg/12.5mg, Filmtabletten": "5 mg/160 mg/12.5 mg",
            "Alyftrek 10 mg/ 50 mg/ 125 mg, Filmtabletten": "10 mg/50 mg/125 mg",
            "Coveram plus 10 mg/5 mg/2.5 mg, comprimés pelliculés": "10 mg/5 mg/2.5 mg",
            "Brand 5/160/12,5 mg, Filmtabletten": "5 mg/160 mg/12.5 mg",          # bare numbers take the unit to their right
            "Brand 1 g/200 mg/50 mg, Pulver": "1000 mg/200 mg/50 mg",
            # not combinations: a volume follows, or there is no mass unit at the end
            "Brand 5 mg/10 mg/5 ml, Sirup": "5 mg/10 mg",
            "Brand 5/10/20, Tabletten": None,                                      # bare numbers (ARC-128)
            "Brand 500, Tabletten 5/10/20 mg": None,                               # the first number still decides
            # micrograms, in either spelling of the micro sign (the register uses the Greek mu too)
            "Trimbow 87/5/9 mcg, solution pour inhalation en flacon pressurisé": "0.087 mg/0.005 mg/0.009 mg",
            "Tirosint 100 μg, capsula molle": "0.1 mg",
            "Brand 100 µg, Tabletten": "0.1 mg",
            "Salmeterol/Fluticasonpropionat Devatis 25 μg/125 μg, Dosier-Aerosol": "0.025 mg/0.125 mg",
            "Salmeterol/Fluticasonpropionat Devatis 25 μg/250 μg, Dosier-Aerosol": "0.025 mg/0.25 mg",
            "Fentalis 25 μg/h, Transdermales Pflaster": "0.025 mg",
        }
        for name, want in cases.items():
            self.assertEqual(S.parse_strength(name), want, name)


def decl(*actives):
    """A made-up declaration: (substance, amount, unit) per active substance, as swissmedic_ogd.declarations gives it."""
    return [{"substance": n, "component": 1, "amount": (a, u) if a else None, "salts": []} for n, a, u in actives]


class StrengthArc128Test(unittest.TestCase):
    """ARC-128: the strength is an amount the name states with its unit, checked against the register's declaration.
    The names are real register names of 30 Nov 2026; the declared amounts are the register's for these packs."""

    def test_a_number_inside_a_word_is_no_strength(self):
        self.assertEqual(S.parse_strength("Vitamin B6 Streuli 40 mg, Tabletten"), "40 mg")
        self.assertEqual(S.parse_strength("Vitamin D3 Spirig HC 800 I.E., Weichkapseln"), "800 IU")
        self.assertEqual(S.parse_strength("D3 VitaCaps 24'000 IU, Kapseln"), "24000 IU")

    def test_spelled_units_are_read(self):
        self.assertEqual(S.parse_strength("Actiq 200 Mikrogramm, Lutschtabletten"), "0.2 mg")
        self.assertEqual(S.parse_strength("Eprex 4000 U, Injektionslösung"), "4000 U")
        self.assertEqual(S.parse_strength("Heparin 25`000 E/5 ml, Injektionslösung"), "25000 U/5 ml")
        self.assertEqual(S.parse_strength("Afstyla 500 IE/UI, Pulver und Lösungsmittel"), "500 IU")   # one unit, two languages

    def test_a_bare_number_or_an_unread_spelling_is_no_strength(self):
        self.assertIsNone(S.parse_strength("Ospen 1000, Filmtabletten"))
        self.assertIsNone(S.parse_strength("Seretide 250, Diskus"))
        self.assertIsNone(S.parse_strength("Ospen 1 Mio, Filmtabletten"))

    def test_the_dash_of_a_combination(self):
        # Piperacillin/tazobactam: "4 g - 0,5 g" and "4 g/0.5 g" are one strength; "4,5 g" stays what it says.
        self.assertEqual(S.parse_strength("Piperacilline-Tazobactam Labatec 4 g - 0,5 g, poudre pour solution pour perfusion"),
                         "4000 mg/500 mg")
        self.assertEqual(S.parse_strength("Piperacillin/Tazobactam Fresenius i.v. 4 g/0.5 g, Pulver"), "4000 mg/500 mg")

    def test_the_declaration_confirms_a_bare_number_or_leaves_none(self):
        self.assertEqual(S.strength("Cip eco 500, Filmtabletten", decl(("ciprofloxacinum", "500", "MG")), "filmtabletten"),
                         ("500 mg", S.SOURCE_CONFIRMED))
        self.assertEqual(S.strength("Pulmicort Turbuhaler 200, Pulver", decl(("budesonidum", "200", "UG"))),
                         ("0.2 mg", S.SOURCE_CONFIRMED))
        self.assertEqual(S.strength("Ospen 1000, Filmtabletten", decl(("phenoxymethylpenicillinum kalicum", "654", "MG"))),
                         (None, None))     # 1000 stands for 1 million IU; the register declares 654 mg
        self.assertEqual(S.strength("Cosaar Plus 100/25, Filmtabletten",
                                    decl(("losartanum kalicum", "100", "MG"), ("hydrochlorothiazidum", "25", "MG"))),
                         ("100 mg/25 mg", S.SOURCE_CONFIRMED))
        self.assertEqual(S.strength("Co-Amoxi-Mepha 625, Filmtabletten",
                                    decl(("amoxicillinum", "500", "MG"), ("acidum clavulanicum", "125", "MG"))),
                         ("625 mg", S.SOURCE_CONFIRMED))

    def test_the_declaration_fills_a_missing_strength_only_for_a_single_dose_solid_form(self):
        moxi = decl(("moxifloxacinum", "400", "MG"))
        self.assertEqual(S.strength("Moxifloxacin-Mepha, Filmtabletten", moxi, "filmtabletten"), ("400 mg", S.SOURCE_REGISTER))
        self.assertEqual(S.strength("Moxifloxacin-Mepha, Infusionslösung", moxi, "infusionslösung"), (None, None))
        self.assertEqual(S.strength("Duo, Filmtabletten", decl(("a", "1", "MG"), ("b", "2", "MG")), "filmtabletten"), (None, None))

    def test_a_name_with_a_unit_is_never_overruled(self):
        # Morphine declared as the base: the name's amount stays, the declaration only vetoes "same strength".
        self.assertEqual(S.strength("Sevredol 10 mg, Filmtabletten", decl(("morphini sulfas", "7.5", "MG")), "filmtabletten"),
                         ("10 mg", S.SOURCE_NAME))

    def test_declarations_that_share_no_amount_differ(self):
        a = decl(("fentanylum", "4.2", "MG"))
        self.assertTrue(S.declared_differ(a, decl(("fentanylum", "2.75", "MG"))))
        self.assertFalse(S.declared_differ(a, decl(("fentanylum", "4.2", "MG"))))
        self.assertFalse(S.declared_differ(a, None))                 # nothing to contradict

    def test_substance_key_ignores_salts_order_and_endings(self):
        self.assertEqual(S.substance_key("metformini hydrochloridum"), S.substance_key("metforminum"))
        self.assertEqual(S.substance_key("amoxicillinum trihydricum, acidum clavulanicum"),
                         S.substance_key("acidum clavulanicum, amoxicillinum anhydricum"))
        self.assertNotEqual(S.substance_key("ceftriaxonum"), S.substance_key("ceftriaxonum, lidocaini hydrochloridum"))
        self.assertNotEqual(S.substance_key("lonoctocogum alfa"), S.substance_key("turoctocogum alfa pegolum"))
        self.assertEqual(S.substance_key("levetiracetamum, natrium"), S.substance_key("levetiracetamum"))
        self.assertEqual(S.substance_key(""), "")


class CutoffTest(unittest.TestCase):
    def test_bands(self):
        self.assertEqual(S.band(1, 2.0), "high")
        self.assertEqual(S.band(S.RANK_HIGH, 0.4), "high")
        self.assertEqual(S.band(S.RANK_HIGH + 1, 0.4), "watch")
        self.assertEqual(S.band(S.RANK_WATCH, 0.4), "watch")
        self.assertEqual(S.band(S.RANK_WATCH + 1, 3.0), "low")
        self.assertEqual(S.band(3, 0.0), "low")  # no active signal: never above low

    @unittest.skipUnless((DATA / "supply_disruptions.csv").exists(), "data/ch/bwl frozen copy missing")
    def test_band_rates_match_the_frozen_copy(self):
        # ARC-93: the table must be what --check-cutoffs computes on the 6 Dec 2026 copy (43 of 400 for ranks
        # 11-30; ties are broken by score, report count, recency, then ATC code, so the ranking has no free order)
        r = S.band_rates()
        got = {"high": r["1-10"], "watch": r["11-30"], "all": r["all"]}
        self.assertEqual({k: (v["hits"], v["substance_weeks"]) for k, v in got.items()},
                         {k: S.BAND_RATES[k] for k in ("high", "watch", "all")})

    def test_covid_wave_says_it_is_a_weak_alarm(self):
        waves = {"flu": 1.0, "covid": 1.4, "rsv": 1.0}
        adult = pd.Series({"gtin": "7680000000000", "atc": "N02BE01", "name": "Panadol 500 mg, Filmtabletten"})
        self.assertEqual(S.category_for(adult.atc, adult["name"]), "fever_pain")  # mix includes COVID
        reasons = S.shelf_part(adult, {"on_hand": 3, "monthly_units": 30}, ctx(ratios=waves), False)["reasons"]
        covid = [r["text"] for r in reasons if r["text"].startswith("COVID-19")]
        self.assertTrue(covid and all("caught 4 of 15 surges" in t for t in covid), reasons)
        flu = S.item(pack("7680551960010"), {"on_hand": 2, "monthly_units": 6}, ctx(ratios={"flu": 1.8, "covid": 1.0, "rsv": 1.0}))["reasons"]
        self.assertFalse(any("less reliable" in r["text"] for r in flu))

    def test_band_rates_add_up(self):
        h, w, lo, a = (S.BAND_RATES[k] for k in ("high", "watch", "low", "all"))
        self.assertEqual(h[0] + w[0] + lo[0], a[0])
        self.assertEqual(h[1] + w[1] + lo[1], a[1])
        self.assertGreater(h[0] / h[1], w[0] / w[1])
        self.assertGreater(w[0] / w[1], a[0] / a[1])


class ShelfTest(unittest.TestCase):
    """The same rules as web/lib/surge.ts sellOut."""

    def test_status(self):
        self.assertEqual(S.shelf(3, 30, 1.0, TODAY)["status"], "order now")        # 3 days < lead + safety + 1
        self.assertEqual(S.shelf(10, 30, 1.0, TODAY)["status"], "order this week")  # 10 <= 2 + 7 + 3
        self.assertEqual(S.shelf(30, 30, 1.0, TODAY)["status"], "ok")
        self.assertIsNone(S.shelf(10, None, 1.0, TODAY))
        self.assertIsNone(S.shelf(None, 30, 1.0, TODAY))

    def test_surge_shortens_cover_only_for_two_weeks(self):
        s = S.shelf(30, 30, 1.5, TODAY)  # 14 days at 1.5/day = 21 units, then 9 more days at 1/day
        self.assertAlmostEqual(s["cover"], 23.0)
        self.assertEqual(s["cover_normal"], 30.0)
        self.assertEqual(s["sellout"], TODAY + dt.timedelta(days=23))
        self.assertEqual(s["order_by"], TODAY + dt.timedelta(days=23 - S.LEAD_DAYS - S.SAFETY_DAYS))

    def test_uplift(self):
        u, drivers = S.uplift("flu_antiviral", {"flu": 1.76, "covid": 1.1, "rsv": 1.0})
        self.assertEqual((u, drivers), (1.76, ["flu"]))
        u, _ = S.uplift("cough_cold", {"flu": 2.0, "covid": 1.0})   # no rhino in Switzerland: mix renormalised
        self.assertEqual(u, round(1 + 0.8 * 0.5, 2))
        self.assertEqual(S.uplift("fever_pain", {"flu": 0.1, "covid": 0.1, "rsv": 0.1})[0], 0.55)
        self.assertEqual(S.uplift("bacterial", {"flu": 3.0}), (1.0, []))  # context only, no forecast
        self.assertEqual(S.uplift(None, {"flu": 3.0}), (1.0, []))

    def test_categories(self):
        self.assertEqual(S.category_for("N02BE01", "Dafalgan Kinder, Sirup"), "kids_fever")
        self.assertEqual(S.category_for("N02BE01", "Dafalgan 1 g, Filmtabletten"), "fever_pain")
        self.assertEqual(S.category_for("R03AC02", "Ventolin, Dosier-Aerosol"), "inhaler")
        self.assertIsNone(S.category_for("R03AC02", "Ventolin 0.5 mg/ml, Injektionslösung"))
        self.assertEqual(S.category_for("J01FA09", "Klacid 500 mg, Filmtabletten"), "mycoplasma")
        self.assertIsNone(S.category_for("C10AA05", "Atorvastatin"))


class AlternativeTest(unittest.TestCase):
    def test_same_substance_strength_form_other_holder(self):
        ok, alt = S.alternative(pack("7680676540036"), REG, set())
        self.assertTrue(ok)
        self.assertEqual(alt["gtin"], "7680677610035")  # Mepha before Pfizer: sorted by holder

    def test_short_packs_and_other_strengths_do_not_count(self):
        ok, _ = S.alternative(pack("7680676540036"), REG, {"7680677610035", "7680534880014"})
        self.assertFalse(ok)  # the only 500 mg packs from other holders are on BWL's list; 250 mg doesn't count

    def test_unknown_strength_is_none(self):
        self.assertEqual(S.alternative(pack("7680438380016"), REG, set()), (None, None))

    def test_comarketing_copy_is_not_another_holder(self):
        reg = REG.copy()
        reg.loc[reg.gtin == "7680677610035", "family"] = "67654"  # pretend Mepha's pack is a copy of Spirig's
        reg.loc[reg.gtin == "7680534880014", "family"] = "67654"
        self.assertFalse(S.alternative(pack("7680676540036"), reg, set())[0])


class FormTableTest(unittest.TestCase):
    """Forms compare through early_warning/forms.py (ARC-77). Real register names, made-up GTINs for the extra packs."""

    def reg(self, *rows):
        return pd.DataFrame([reg_row("7680676540036", "J01FA10", "Azithromycin Spirig HC 500 mg, Filmtabletten",
                                     "Spirig HealthCare AG"), *rows])

    def test_the_same_form_in_french_or_italian_is_an_alternative(self):
        for name in ("Azithromycine Sandoz 500 mg, comprimés pelliculés", "Azithrolag 500 mg, compresse rivestite con film"):
            reg = self.reg(reg_row("7680999990028", "J01FA10", name, "Other AG"))
            ok, alt = S.alternative(reg.iloc[0], reg, set())
            self.assertTrue(ok, name)
            self.assertEqual(alt["gtin"], "7680999990028")

    def test_the_same_wording_is_shown_first(self):
        reg = self.reg(reg_row("7680999990028", "J01FA10", "Azithrolag 500 mg, compresse rivestite con film", "Lagap SA"),
                       reg_row("7680677610035", "J01FA10", "Azithromycin-Mepha 500 mg, Filmtabletten", "Mepha Pharma AG"))
        self.assertEqual(S.alternative(reg.iloc[0], reg, set())[1]["gtin"], "7680677610035")  # Lagap sorts first by holder

    def test_capsules_and_hard_capsules_stay_apart(self):
        self.assertFalse(S.F.same_form("kapseln", "hartkapseln"))
        reg = pd.DataFrame([reg_row("7680551960010", "J05AH02", "Tamiflu 75 mg, Kapseln", "Roche Pharma (Schweiz) AG"),
                            reg_row("7680999990035", "J05AH02", "Oseltamivir X 75 mg, Hartkapseln", "X AG")])
        self.assertFalse(S.alternative(reg.iloc[0], reg, set())[0])

    def test_an_unmapped_name_equals_only_itself(self):
        self.assertFalse(S.F.mapped("granulato per soluzione orale in bustina"))
        own = reg_row("7680492980016", "J01XX01", "Monuril 3 g, granulato per soluzione orale in bustina", "Zambon Svizzera SA")
        same = reg_row("7680999990042", "J01XX01", "Fosfomycin X 3 g, granulato per soluzione orale in bustina", "X AG")
        other = reg_row("7680999990059", "J01XX01", "Fosfomycin Y 3 g, granulato per soluzione orale", "Y AG")
        self.assertTrue(S.alternative(pd.Series(own), pd.DataFrame([own, same]), set())[0])
        self.assertFalse(S.alternative(pd.Series(own), pd.DataFrame([own, other]), set())[0])

    def test_a_pack_without_a_form_name_equals_nothing(self):
        own = reg_row("7680999990066", "J01FA10", "Azithromycin Z 500 mg", "Z AG")
        self.assertEqual(own["form_key"], "")
        reg = pd.DataFrame([own, reg_row("7680999990073", "J01FA10", "Azithromycin W 500 mg", "W AG")])
        self.assertEqual(S.alternative(pd.Series(own), reg, set()), (None, None))
        self.assertIsNone(S.F.canon(""))
        self.assertFalse(S.F.same_form("", ""))

    def test_resolver_forms_is_the_same_table(self):
        from resolver import forms as RF
        self.assertIs(RF.FORMS, S.F.FORMS)
        self.assertIs(RF.same_form, S.F.same_form)


class ItemTest(unittest.TestCase):
    def test_reported_pack_is_high_with_duration_and_source(self):
        c = ctx([bwl_row("r1", "7680676540036", "J01FA10", "2026-08-21", "2027-04-02")],
                {"J01FA10": (14, 1.9, {"sib_open"})})
        i = S.item(pack("7680676540036"), {"on_hand": 2, "monthly_units": 6}, c)
        self.assertEqual((i["risk"], i["kind"], i["reported_short"]), ("high", "supplier", True))
        self.assertEqual([r["type"] for r in i["reasons"]], ["bwl_duration"])
        # BWL's end 2 Apr 2027 is 117 days ahead: after both horizons
        self.assertTrue(i["reasons"][0]["text"].endswith(
            "BWL's date is more than 30 days away: in the reports so far, about 45 of 55 such packs were still short after "
            "30 days. BWL's date is more than 90 days away: in the reports so far, between 76% and 89% of such packs "
            "were still short after 90 days, depending on which closures count as back in supply (about 19 of 25 with the "
            "labels used)."), i["reasons"][0]["text"])
        self.assertNotIn("chance", i["reasons"][0]["text"])
        self.assertTrue(i["reasons"][0]["source_url"].startswith("https://health.ld.admin.ch/"))
        self.assertIsNone(i["order_by"])  # a supplier-short pack gets no order-by date and no quantity
        self.assertTrue(i["alternative_available"])

    def test_withdrawn_pack_is_a_fact(self):
        c = ctx([bwl_row("r1", "7680676540036", "J01FA10", "2026-08-21", remark="Marktrückzug / retrait du marché / x")],
                {"J01FA10": (14, 1.9, {"sib_open"})})
        text = S.item(pack("7680676540036"), {"on_hand": 2, "monthly_units": 6}, c)["reasons"][0]["text"]
        self.assertTrue(text.endswith("BWL gives no expected end. BWL's remark says the product is withdrawn from the "
                                      "market; no return is announced."), text)
        self.assertNotRegex(text, r"\d+%|\d+ of \d+")

    def test_supplier_notes_state_the_evidence(self):
        high, watch, low = (S.supplier_note(lv, r, 353) for lv, r in (("high", 3), ("watch", 20), ("low", 200)))
        self.assertIn("follow-on warning", high)
        self.assertIn("about one in five", high)
        self.assertIn("42 of 200 weekly entries from 9 substances; 90% interval 13 to 29%", high)
        self.assertIn("43 of 400 weekly entries from 9 substances; 90% interval 4 to 17%", watch)
        for n in (high, watch, low):
            self.assertTrue(n.endswith("It does not foresee shortages of substances with no open report."), n)

    def test_announced_pack(self):
        c = ctx([bwl_row("r1", "7680676540036", "J01FA10", "2027-05-01")], {"J01FA10": (5, 2.0, {"future_start"})})
        i = S.item(pack("7680676540036"), {"on_hand": 2, "monthly_units": 6}, c)
        self.assertEqual([r["type"] for r in i["reasons"]], ["bwl_announced", "bwl_duration"])
        self.assertTrue(i["reported_short"])

    def test_sibling_pack_uses_rank_band(self):
        c = ctx([bwl_row("r1", "7680676540036", "J01FA10", "2026-08-21")], {"J01FA10": (14, 1.9, {"sib_open"})})
        i = S.item(pack("7680534880014"), {"on_hand": 4, "monthly_units": 6}, c)
        self.assertEqual((i["risk"], i["kind"], i["supplier_rank"]), ("watch", "supplier", 14))
        self.assertEqual(i["reasons"][0]["type"], "bwl_sibling")
        self.assertIn("Azithromycin Spirig HC 500 mg", i["reasons"][0]["text"])  # the register's name
        self.assertFalse(i["reported_short"])

    def test_illness_wave_drives_shelf_risk(self):
        c = ctx(ratios={"flu": 1.76, "covid": 1.0, "rsv": 1.0})
        i = S.item(pack("7680551960010"), {"on_hand": 2, "monthly_units": 6}, c)
        self.assertEqual((i["risk"], i["kind"], i["shelf_status"]), ("high", "shelf", "order now"))
        self.assertEqual(i["uplift"], 1.76)
        self.assertEqual([r["type"] for r in i["reasons"]], ["illness_wave"])
        r = i["reasons"][0]
        self.assertEqual(r["source_url"], "https://www.idd.bag.admin.ch/en/diseases/influenza/overview")  # a page
        self.assertEqual(r["source_label"], S.BAG_LABEL)
        self.assertTrue(r["data_url"].endswith("/csv"))  # the export the forecast uses, kept as the data reference
        self.assertIsNotNone(i["order_by"])

    def test_no_wave_no_shelf_risk(self):
        i = S.item(pack("7680551960010"), {"on_hand": 2, "monthly_units": 6}, ctx())
        self.assertEqual((i["risk"], i["kind"], i["reasons"]), ("low", None, []))
        self.assertEqual(i["shelf_status"], "order this week")  # ordinary reordering is the pharmacy system's job

    def test_unknown_usage(self):
        c = ctx(ratios={"flu": 1.76, "covid": 1.0, "rsv": 1.0})
        i = S.item(pack("7680551960010"), {"on_hand": 2, "monthly_units": None}, c)
        self.assertIsNone(i["shelf_risk"])
        self.assertIsNone(i["order_by"])
        self.assertIn("No usage given", i["shelf_note"])

    def test_both_kinds(self):
        c = ctx([bwl_row("r1", "7680676540036", "N02BE01", "2026-06-01")], {"N02BE01": (8, 1.0, {"sib_open"})},
                {"flu": 1.76, "covid": 1.0, "rsv": 1.0})
        i = S.item(pack("7680438380016"), {"on_hand": 3, "monthly_units": 30}, c)
        self.assertEqual((i["risk"], i["kind"]), ("high", "both"))

    def test_not_notifiable(self):
        i = S.item(pack("7680999990011"), {"on_hand": 30, "monthly_units": 30}, ctx())
        self.assertEqual((i["risk"], i["supplier_rank"], i["reasons"]), ("low", None, []))
        self.assertIn("Not on BWL's list", i["supplier_note"])


class LiveCopyTest(unittest.TestCase):
    """The list command reads the running BWL copy; backtests and context() without a folder keep the frozen one."""

    def test_command_reads_the_running_copy_unless_told_otherwise(self):
        import os
        from unittest import mock
        from predict_ch import bwl_data
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("BWL_DATA", None)
            self.assertEqual(S.live_bwl(), bwl_data.live_dir())
        with mock.patch.dict(os.environ, {"BWL_DATA": "frozen"}):
            self.assertEqual(S.live_bwl(), bwl_data.frozen_dir())

    def test_load_takes_a_folder(self):
        from predict_ch import bwl_data, duration
        if not (bwl_data.frozen_dir() / "supply_disruptions.csv").exists():
            self.skipTest("no BWL data in this checkout")
        d = duration.load(bwl_data.frozen_dir())
        self.assertLessEqual(f"{d.validFrom.max():%Y-%m-%d}", bwl_data.FROZEN_ON)


@unittest.skipUnless((DATA / "supply_disruptions.csv").exists() and S.REGISTER_ZIP.exists()
                     and (S.ROOT / "data" / "ch" / "idd" / "version.txt").exists(), "data/ch/ not present")
class RealDataTest(unittest.TestCase):
    """The real context of 6 Dec 2026, every notifiable substance and every open report."""

    @classmethod
    def setUpClass(cls):
        cls.ctx = S.context(TODAY)

    def test_ranks_cover_the_notifiable_substances(self):
        r = self.ctx["ranks"]
        self.assertEqual(len(r), 353)
        self.assertEqual(sorted(r["rank"]), list(range(1, 354)))
        self.assertEqual((r.band == "high").sum(), S.RANK_HIGH)

    def test_no_register_name_splits_inside_a_number(self):
        reg = self.ctx["register"]
        self.assertEqual(len(reg), 18198)
        bad = [n for n in reg.name.unique() if re.search(r"\d$", S.split_name(n)[0]) and re.match(r"\d", S.split_name(n)[1])]
        self.assertEqual(bad, [])
        dec = reg[reg.name.str.contains(r"\d,\d")]
        self.assertEqual(len(dec), 670)
        self.assertFalse(dec.strength.fillna("").str.match(r"^0 ").any())  # '0,3 mL' no longer reads as '0 mg'

    def test_bag_links_open_a_page_and_keep_the_csv(self):
        ill = self.ctx["illness"]["pathogens"]
        self.assertEqual(set(ill), set(S.BAG_PAGE))
        for p, v in ill.items():
            self.assertEqual(v["source_url"], S.BAG_PAGE[p])
            self.assertTrue(v["source_url"].startswith("https://www.idd.bag.admin.ch/en/"))
            self.assertRegex(v["data_url"], r"^https://api\.idd\.bag\.admin\.ch/api/v1/export/\d{8}/\w+/csv$")

    def test_calibrated_table_has_every_rate(self):
        cal = self.ctx["calibrated"]
        for h in (30, 90):
            for b in ("after", "before"):
                self.assertTrue(0 < cal[h][b]["share"] < 1 and cal[h][b]["reports"] > 20, (h, b, cal[h][b]))

    def test_duration_model_still_runs_for_every_open_report(self):  # the tested alternative, not shown
        dur = S.duration_now(self.ctx["d"])
        self.assertEqual(set(dur.index), set(self.ctx["open"].rid))
        self.assertTrue(dur.p30.between(0, 1).all() and dur.p90.between(0, 1).all())

    def test_every_reason_is_allowed_and_sourced(self):
        reg = self.ctx["register"]
        watch = [{"gtin": g, "on_hand": 5, "monthly_units": 10}
                 for g in list(self.ctx["open_gtins"] & set(reg.gtin))
                 + reg[reg.atc.isin(["N02BE01", "J05AH02", "J01FA10", "R05CB01"])].gtin.head(40).tolist()]
        items = S.build(watch, self.ctx)
        self.assertGreater(len(items), 40)
        for i in items:
            for r in i["reasons"]:
                self.assertIn(r["type"], ALLOWED)
                self.assertNotIn(r["type"], REJECTED)
                self.assertTrue(r["source_url"].startswith("https://"), r)
            if i["reported_short"]:
                self.assertEqual(i["risk"], "high")
                self.assertIsNone(i["order_by"])


if __name__ == "__main__":
    unittest.main()
