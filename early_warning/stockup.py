"""This week's Swiss stock-up list (early-warning plan, task E6, section 7).

One row per pharmacy and watched pack (GTIN), built from the three parts that passed their tests:

  1. Supplier risk: the layer-1 score over BWL's own list (panel.py, score.py, backtest.py). It ranks
     the notifiable substances by the chance of a further BWL report in the next six weeks. It works for
     substances that are already affected (24 of the 27 reports it caught had an open report already);
     it does not predict brand-new shortages, and the page says so.
  2. Shelf run-out: the illness forecast from BAG's data (pipeline/surge_model.py and forecast_surge.py),
     flu and COVID two weeks ahead, RSV held at today's level, turned into a sell-out and order-by date
     with the pharmacy's own stock and usage (a port of web/lib/surge.ts sellOut).
  3. Duration: for a pack that BWL already reports short, BWL's own announced end read with its track record:
     how many past reports with such a date were still short after 30 and 90 days (predict_ch/calibrated.py).
     A withdrawal, or a report with no end date, is stated as a fact. The logistic model of
     predict_ch/duration.py did not beat this table on new reports (model audit, section 2) and is not shown;
     duration_now() below still computes it.

Rejected as predictors and never used as a risk reason: market structure, the scout agent, other
countries' lists, OpenTSLM captions. `alternative_available` is a plain fact from the open Swissmedic
register (another authorised pack of the same substance, strength and form from another holder, not on
BWL's list today); it never changes the risk.

Quantities are not decided here: web/lib/stockup.ts computes them through rule R5, and the pharmacist
approves every order. Nothing is ordered automatically.

Run (from the repo root, with the main checkout's .venv):
  python -m early_warning.stockup --dry-run          # build and print, write data/ch/early_warning/stockup.json
  python -m early_warning.stockup                    # build and write a run to the ch_ tables
  python -m early_warning.stockup --check-cutoffs    # recompute the hit rates behind the risk cut-offs
  python -m early_warning.stockup --load-packs       # (re)load the Swissmedic register into ch_pack
"""
from __future__ import annotations

import argparse
import datetime as dt
import itertools
import json
import math
import os
import re
import subprocess
import sys
import time
import zipfile
from pathlib import Path

import numpy as np
import pandas as pd

from early_warning import panel as P
from early_warning import forms as F
from early_warning import substances, swissmedic_ogd
from early_warning.score import known_by, lifts, score_week
from early_warning.structure import normalise_holder
from predict_ch import calibrated as C
from predict_ch import duration as D
from predict_ch.bwl_data import bwl_dir, live_dir

ROOT = Path(__file__).resolve().parent.parent
REGISTER_ZIP = ROOT / "data" / "ch" / "early_warning" / "raw" / "swissmedic_ogd.zip"
OUT = ROOT / "data" / "ch" / "early_warning" / "stockup.json"
CUBE = "https://health.ld.admin.ch/fones/supply-disruptions"

# ---------------------------------------------------------------- risk cut-offs
# The layer-1 score ranks the ~353 notifiable substances every week. Its walk-forward backtest (layer 1
# only, 20 weekly lists whose 42-day window had closed, 12 Jun - 23 Oct 2026; `--check-cutoffs` reruns it)
# gives the share of substances that got a new BWL report within six weeks, by weekly rank:
#
#   rank 1-10    42 of 200 substance-weeks   21 %   about five times the base rate
#   rank 11-30   43 of 400                   11 %   about two and a half times
#   rank 31-60   27 of 600                    4.5 %
#   rank 61+    181 of 5860                   3.1 %
#   all         293 of 7060                   4.2 %  (base rate)
#
# 30 is the list size the backtest used from the start (plan, section 4). 10 splits the 30 where the hit
# rate doubles; it was chosen on 6 Dec 2026 after reading the table above, so the 21 % is in-sample.
# A substance needs at least one active signal (score > 0) to be above "low". Logged in docs/DECISIONS.md.
RANK_HIGH = 10
RANK_WATCH = 30
BAND_RATES = {"high": (42, 200), "watch": (43, 400), "low": (208, 6460), "all": (293, 7060)}
# What the band rates rest on (model audit, section 3, recomputed 8 Dec 2026): distinct substances with a hit and
# a 90% interval from a bootstrap over substances. The top-10 rate comes from 9 substances; the page says so.
BAND_EVIDENCE = {"high": {"words": "about one in five", "substances": 9, "low": 13, "high": 29},
                 "watch": {"words": "about one in ten", "substances": 9, "low": 4, "high": 17}}
LEVELS = ("low", "watch", "high")

# ---------------------------------------------------------------- shelf run-out (port of web/lib/surge.ts)
HORIZON_DAYS = 14  # the illness forecast covers the next two weeks
LEAD_DAYS = 2      # order to shelf through the wholesaler, weekends included
REVIEW_DAYS = 7    # the pharmacy reviews orders at least weekly
SAFETY_DAYS = 3

# Illness to medicine map. DRAFT: a pharmacist must confirm it (plan, section 6). Elasticity is how strongly
# a category's sales follow the wave; there is no Swiss sales data, so these are the Finnish assumptions of
# web/lib/surge.ts (CATEGORIES), and salbutamol inhalers take the fever-and-pain value. Rhinovirus has no
# Swiss series, so the cough-and-cold mix is renormalised over flu and COVID.
CATEGORIES = {
    "fever_pain": {"label": "Fever and pain", "elasticity": 0.5, "mix": {"flu": 0.5, "covid": 0.3, "rsv": 0.2}},
    "kids_fever": {"label": "Children's fever medicine", "elasticity": 0.8, "mix": {"rsv": 0.5, "flu": 0.5}},
    "cough_cold": {"label": "Cough and cold", "elasticity": 0.8, "mix": {"flu": 0.3, "covid": 0.3}},
    "inhaler": {"label": "Salbutamol inhaler", "elasticity": 0.5, "mix": {"flu": 0.4, "rsv": 0.3, "covid": 0.3}},
    "flu_antiviral": {"label": "Flu antiviral", "elasticity": 1.0, "mix": {"flu": 1.0}},
    # No weekly Swiss series for strep A or Mycoplasma: shown as context, no forecast (plan, section 6).
    "bacterial": {"label": "Antibiotic for bacterial waves (strep A)", "elasticity": 0.0, "mix": {}},
    "mycoplasma": {"label": "Macrolide (Mycoplasma)", "elasticity": 0.0, "mix": {}},
}
ILLNESS_MAP = [  # what the page shows as the draft map
    {"wave": "Flu, RSV and COVID", "medicines": "Paracetamol and ibuprofen, above all children's syrups; "
     "cough and cold products; salbutamol inhalers", "categories": ["fever_pain", "kids_fever", "cough_cold", "inhaler"]},
    {"wave": "Flu", "medicines": "Oseltamivir", "categories": ["flu_antiviral"]},
    {"wave": "Bacterial waves such as strep A", "medicines": "Amoxicillin, amoxicillin with clavulanic acid, "
     "penicillin V", "categories": ["bacterial"]},
    {"wave": "Mycoplasma", "medicines": "Macrolides", "categories": ["mycoplasma"]},
]
CHILD_FORM = re.compile(r"sirup|sirop|sciroppo|suspens|sospens|z.pfchen|suppositor|supposte|tropfen|gouttes|gocce|"
                        r"kinder|junior|enfant|bambin", re.I)
INHALED = re.compile(r"inhal|aerosol|a.rosol|haler|diskus", re.I)
PATHOGEN_NAME = {"flu": "Flu", "covid": "COVID-19", "rsv": "RSV"}

# Where a pharmacist reads about each wave: the public pages of BAG's Infectious Diseases Dashboard (checked on
# 7 Dec 2026). RSV has no page of its own; the respiratory-viruses page shows its Sentinella share. The CSV export
# the forecast is computed from stays with each reason as data_url: a link that downloads a file is a poor source
# link for a pharmacist.
BAG_PAGE = {
    "flu": "https://www.idd.bag.admin.ch/en/diseases/influenza/overview",
    "covid": "https://www.idd.bag.admin.ch/en/diseases/covid/overview",
    "rsv": "https://www.idd.bag.admin.ch/en/topics/respiratory-pathogens/overview",
}
BAG_LABEL = "BAG Infectious Diseases Dashboard"
# COVID's two-week ratio beats "no change" (0.289 against 0.356), but as an alarm it is weak: in the walk-forward
# backtest on BAG's national series (2019/20-2026/27, 2020/21 left out, surge_model.backtest, horizon 2) it caught
# 4 of 15 surges, and 4 of its 17 surge alerts were right (precision 0.24); flu caught 52 of 63 at 0.61. Recomputed
# 8 Dec 2026 (ARC-93); README.md, Switzerland. Said wherever a COVID wave is a reason for a shelf warning.
COVID_ALARM = {"caught": 4, "surges": 15, "alerts": 17, "flu_caught": 52, "flu_surges": 63}


def category_for(atc: str | None, name: str) -> str | None:
    a = (atc or "").upper()
    if a in ("N02BE01", "M01AE01"):
        return "kids_fever" if CHILD_FORM.search(name or "") else "fever_pain"
    if a.startswith("R05"):
        return "cough_cold"
    if a == "R03AC02":
        return "inhaler" if INHALED.search(name or "") else None
    if a == "J05AH02":
        return "flu_antiviral"
    if a in ("J01CA04", "J01CR02", "J01CE02"):
        return "bacterial"
    if a.startswith("J01FA"):
        return "mycoplasma"
    return None


def uplift(category: str | None, ratios: dict[str, float]) -> tuple[float, list[str]]:
    """Demand next two weeks / normal, from the ratios that move stock (as web/lib/surge.ts uplift)."""
    c = CATEGORIES.get(category or "")
    if not c or not c["elasticity"]:
        return 1.0, []
    mix = {p: w for p, w in c["mix"].items() if ratios.get(p) is not None}
    if not mix:
        return 1.0, []
    illness = sum(w * ratios[p] for p, w in mix.items()) / sum(mix.values())
    u = max(0.5, 1 + c["elasticity"] * (illness - 1))
    return round(u, 2), [p for p in mix if ratios[p] > 1]


def _cover(on_hand: float, daily: float, u: float) -> float:
    in_surge = daily * u * HORIZON_DAYS
    return on_hand / (daily * u) if on_hand <= in_surge else HORIZON_DAYS + (on_hand - in_surge) / daily


def shelf(on_hand: int | None, monthly: float | None, u: float, today: dt.date) -> dict | None:
    """Sell-out and order-by date (web/lib/surge.ts sellOut, without the quantity). None without usage."""
    if on_hand is None or not monthly or monthly <= 0:
        return None
    daily = monthly / 30
    cover = _cover(on_hand, daily, u)
    normal = on_hand / daily
    if cover - LEAD_DAYS - SAFETY_DAYS < 1:
        status = "order now"
    elif cover <= LEAD_DAYS + REVIEW_DAYS + SAFETY_DAYS:
        status = "order this week"
    else:
        status = "ok"
    return {"cover": round(cover, 1), "cover_normal": round(normal, 1), "status": status,
            "sellout": today + dt.timedelta(days=math.floor(cover)),
            "order_by": today + dt.timedelta(days=max(0, math.floor(cover - LEAD_DAYS - SAFETY_DAYS)))}


SHELF_LEVEL = {"order now": "high", "order this week": "watch", "ok": "low"}

# ---------------------------------------------------------------- the register (opendata.swiss, open use)

_NUM = r"(\d+(?:[.,'`’]\d+)*)"  # 1'000, 20`000, 0,5 and 0.5 are one number
_MASS = {"mg": 1, "g": 1000, "mcg": 0.001, "µg": 0.001, "ug": 0.001}
# Units a name can spell out, and the spellings of the international unit. "U" and "E" (units, Einheiten) stay
# apart from IU: the register does not say they are the same unit.
_SPELLED = {"mikrogramm": "µg", "microgramme": "µg", "microgrammes": "µg", "microgrammi": "µg", "microgrammo": "µg",
            "micrograms": "µg", "milligramm": "mg"}
_IU = ("ie", "i.e.", "ui", "u.i.", "iu", "i.u.")
_UNITS = ("u", "u.", "e", "e.", "units", "unités", "einheiten")
_NO_LETTER = r"(?![a-zà-ÿµ])"
_UNIT = (r"(?:\s*(mikrogramm|microgrammes?|microgramm[io]|micrograms|milligramm|mmol|mcg|mg|µg|ug|g|i\.e\.|u\.i\.|i\.u\.|ie|ui|iu|ml|%)"
         r"|\s+(units|unités|einheiten|u\.?|e\.?))" + _NO_LETTER)
# The first number of a name part that is not inside a word ("B6", "D3", "R12" are names, not amounts), an
# optional "Mio" before the unit, the unit, and an optional second amount after a slash.
_AMOUNT = re.compile(r"(?<![a-zà-ÿµ\d.,'`’])" + _NUM + r"(\s*(?:mio\.?|mega|million(?:en)?)" + _NO_LETTER + r")?(?:" + _UNIT + r")?"
                     r"(?:\s*/\s*" + _NUM + r"?\s*(mg|mcg|µg|ug|g|i\.e\.|u\.i\.|i\.u\.|ie|ui|iu|ml|l|units|u|e)" + _NO_LETTER + r")?", re.I)
# What form_key() removes from a form name: an amount with or without a unit.
_STRENGTH = re.compile(_NUM + r"\s*(mg|g|mcg|µg|ug|ie|i\.e\.|ui|u\.i\.|mmol|ml|%)?"
                       r"(?:\s*/\s*" + _NUM + r"?\s*(mg|mcg|µg|ug|ml|g|l)\b)?", re.I)
# "4 g - 0,5 g": two masses joined by a dash are the combination "4 g/0,5 g".
_DASHED = re.compile(r"(" + _NUM + r"\s*(?:mg|g|mcg|µg|ug))\s+-\s+(?=" + _NUM + r"\s*(?:mg|g|mcg|µg|ug)" + _NO_LETTER + r")", re.I)
# Three or four masses joined by slashes ('10 mg/160 mg/12.5 mg', '5/160/12.5 mg'): a combination of that many
# substances. Not when a volume, a rate or a percentage follows the last number ('.../5 ml'), and the last number is
# never cut short to make it fit.
_MASS_UNIT = r"(?:mg|g|mcg|µg|ug)"
_PART = r"\d+(?:[.,']\d+)*\s*" + _MASS_UNIT + r"?"
_COMBO = re.compile(r"(?<![\d.,'/])" + _PART + r"(?:\s*/\s*" + _PART + r"){2,3}(?![\d.,'/]|\s*[a-zµ%])", re.I)
_COMBO_PART = re.compile(_NUM + r"\s*(" + _MASS_UNIT + r")?", re.I)
# The comma between brand and form. Swissmedic writes decimals with a comma ('Fraxiparine 0,3 mL, Injektionslösung',
# 'Co-Amoxicillin Labatec 1,2 g i.v., Pulver ...'), so a comma with a digit on both sides is part of a number, not
# the separator. 670 of the 18,198 register names of 30 Nov 2026 have one (ARC-73).
_SEP = re.compile(r",(?!\d)|(?<!\d),")


def split_name(name: str) -> tuple[str, str]:
    """'<brand and strength>, <pharmaceutical form>' -> (brand, form), split at the first comma that is not a decimal
    comma. The form can itself contain commas ('Injektionslösung (i.m., s.c.)'). No separator: the form is ''."""
    name = name or ""
    m = _SEP.search(name)
    return (name[:m.start()].strip(), name[m.end():].strip()) if m else (name.strip(), "")


def form_of(name: str) -> str:
    return split_name(name)[1]


def _num(s: str) -> float:
    return float(re.sub(r"['`’]", "", s).replace(",", "."))


def _unit(u: str | None) -> str:
    """A unit in lower case with one spelling of micro: the register writes both the micro sign and the Greek mu,
    and a case-insensitive pattern matches either."""
    return (u or "").lower().replace("μ", "µ")


def _combination(part: str) -> str | None:
    """'10 mg/160 mg/12.5 mg' for a name part with three or four masses joined by slashes, else None. A number
    without a unit takes the unit of the next number that has one ('5/160/12.5 mg'). Only when it comes before any
    other number in the part, so the first strength in a name still decides."""
    m = _COMBO.search(part)
    if not m or not re.search(_MASS_UNIT + r"\s*$", m.group(0), re.I) or re.search(r"\d", part[:m.start()]):
        return None
    parts = [(v, _unit(u)) for v, u in _COMBO_PART.findall(m.group(0))]
    out, unit = [], ""
    for v, u in reversed(parts):
        unit = u or unit
        out.append(f"{_num(v) * _MASS[unit]:g} mg")
    return "/".join(reversed(out))


def _canon_unit(u: str | None) -> str:
    """One spelling per unit: 'µg' for 'Mikrogramm', 'IU' for 'I.E.' and 'U.I.', 'U' for 'E' and 'units'."""
    u = _unit(u)
    u = _SPELLED.get(u, u)
    return "IU" if u in _IU else "U" if u in _UNITS else u


def _fmt(v: float) -> str:
    return f"{v:.12g}"


def _amount(v: float, unit: str) -> str:
    """An amount as the strengths write it: a mass in mg ('1 g' -> '1000 mg'), anything else in its own unit."""
    return f"{_fmt(v * _MASS[unit])} mg" if unit in _MASS else f"{_fmt(v)} {unit}"


_BARE = re.compile(_NUM + r"(?:\s*/\s*" + _NUM + r")*")


def read_name(name: str) -> tuple[str | None, tuple[float, ...] | None]:
    """(strength, bare numbers) as the product name writes them. The strength is the first amount with a unit,
    normalised so that holders compare: '1 g' -> '1000 mg', '1,2 g' -> '1200 mg', '200 Mikrogramm' -> '0.2 mg',
    '800 I.E.' -> '800 IU'. A volume stays a volume ('Fraxiparine 0,3 mL' -> '0.3 ml'), a concentration keeps its
    base ('200 mg/4 mL' -> '200 mg/4 ml'), and two masses are a combination ('4 g/0,5 g' and '4 g - 0,5 g' ->
    '4000 mg/500 mg', '300/12,5 mg' -> '300 mg/12.5 mg').

    A number inside a word is not an amount ('Vitamin B6 Streuli 40 mg' is 40 mg, not 6). A first number without a
    unit ('Ospen 1000', 'Cip eco 500', 'Cosaar Plus 100/25') is no strength: the numbers are returned as bare
    numbers, which strength() accepts only when the register's declaration confirms them. A spelled unit this does
    not read ('1 Mega') gives neither. Looked for in the brand part first, then in the form part ('Dafalgan,
    Brausetabletten 500 mg'); the first number of the first part that has one decides (ARC-128)."""
    for part in split_name(name):
        part = _DASHED.sub(r"\1/", part)
        combo = _combination(part)
        if combo:
            return combo, None
        m = _AMOUNT.search(part)
        if not m:
            continue
        v = _num(m.group(1)) * (1_000_000 if m.group(2) else 1)
        unit, per, per_unit = _canon_unit(m.group(3) or m.group(4)), m.group(5), _canon_unit(m.group(6))
        if per and per_unit in _MASS and (unit in _MASS or not unit):
            # a combination: both parts in mg; a bare first number takes the second's unit
            return f"{_amount(v, unit or per_unit)}/{_amount(_num(per), per_unit)}", None
        if per and per_unit in ("IU", "U") and unit in (per_unit, ""):
            return f"{_amount(v, per_unit)}/{_amount(_num(per), per_unit)}", None
        if not unit:
            if m.group(2):          # "1 Mio" without a unit is a spelled amount this does not read
                return None, None
            return None, tuple(_num(x) for x in re.findall(_NUM, _BARE.match(part, m.start(1)).group(0)))
        out = _amount(v, unit)
        if per_unit and not (per_unit == unit and not per):       # "IE/UI" is one unit in two languages
            out += f"/{_fmt(_num(per))} {per_unit}" if per else f"/{per_unit}"
        return out, None
    return None, None


def parse_strength(name: str) -> str | None:
    """The strength a product name states with its unit (read_name), or None. A bare number is not a strength."""
    return read_name(name)[0]


# ---------------------------------------------------------------- the register's declared amounts (ARC-128)
# OGD-Deklarationen.XML gives each active substance an amount (MENGE, MENGEN_EINHEIT). The file does not say what
# the amount refers to, and holders declare the salt or the base: of the 4,357 dosage strengths whose name gives a
# plain amount for one substance, 370 declare another number, every one of them a convention (morphine as base,
# a patch's content against its hourly rate, per millilitre), not a misread name. So the declaration is used three
# ways, none of which lets it overrule a name on its own: it confirms a bare number, it vetoes "same strength"
# between two packs whose declarations share no amount, and it fills a missing strength for single-dose solid forms.
_DECLARED_UNIT = {"MG": ("mg", 1), "G": ("mg", 1000), "UG": ("mg", 0.001), "NG": ("mg", 0.000001), "UI": ("IU", 1),
                  "U": ("U", 1), "MMOL": ("mmol", 1), "ML": ("ml", 1)}
_PLAIN_AMOUNT = re.compile(r"\d+(?:\.\d+)?")
SAME_AMOUNT = 0.02   # two declared amounts within 2 % are one amount (9.12 mg and 9.124 mg of donepezil)
SOURCE_NAME, SOURCE_CONFIRMED, SOURCE_REGISTER = "name", "name_and_register", "register"


def _plain(text: str) -> float | None:
    """A declared amount as a number: '1'000' -> 1000.0; None for a text that is not a plain number ('max. 3.45',
    '212.24-242.75')."""
    t = re.sub(r"['`’]", "", text or "")
    return float(t) if _PLAIN_AMOUNT.fullmatch(t) else None


def _declared_value(amount: tuple[str, str] | None) -> tuple[str, float] | None:
    """(unit, value) of one declared amount in mg, IU, U, mmol or ml; None for another unit or for a text that is
    not a plain number."""
    if not amount or amount[1] not in _DECLARED_UNIT or _plain(amount[0]) is None:
        return None
    unit, factor = _DECLARED_UNIT[amount[1]]
    return unit, _plain(amount[0]) * factor


def declared_values(active: dict) -> list[tuple[str, float]]:
    """Every readable amount of one declared substance: its own first, then those of its salt lines."""
    return [v for v in (_declared_value(a) for a in [active.get("amount"), *active.get("salts", ())]) if v]


def _close(a: float, b: float) -> bool:
    return abs(a - b) <= SAME_AMOUNT * max(abs(a), abs(b))


def declared_differ(a, b) -> bool:
    """True when the register contradicts "same strength" for two packs: a substance both declare with readable
    amounts has no amount in common (same unit, within 2 %). Without a declaration on either side there is nothing
    to contradict. `a`, `b`: the `declared` value of two register rows."""
    def by_substance(decl) -> dict[str, list[tuple[str, float]]]:
        out: dict[str, list[tuple[str, float]]] = {}
        for active in decl if isinstance(decl, (list, tuple)) else ():
            out.setdefault(substance_key(active.get("substance")), []).extend(declared_values(active))
        return out
    da, db = by_substance(a), by_substance(b)
    for key, va in da.items():
        vb = db.get(key)
        if va and vb and not any(ua == ub and _close(x, y) for ua, x in va for ub, y in vb):
            return True
    return False


def _unit_form(form: str | None) -> bool:
    """A single-dose solid form (a tablet, a capsule, a suppository): the one kind of form for which a declared
    amount can only refer to the unit the patient takes."""
    key = F.canon(form) or ""
    return "tablet" in key or "capsule" in key or key in ("lozenge", "pastille", "suppository")


def _has_number(name: str) -> bool:
    return any(_AMOUNT.search(part) for part in split_name(name))


def _same_number(a: float, b: float) -> bool:
    return abs(a - b) <= 1e-9 * max(1.0, abs(a), abs(b))


def _confirmed(bare: float, active: dict) -> str | None:
    """The bare number as an amount of this declared substance, or None: the register declares the same number
    (the unit is then the register's: 200 and 200 UG are 0.2 mg), or the same amount in mg (1000 and 1 G)."""
    for a in [active.get("amount"), *active.get("salts", ())]:
        v = _declared_value(a)
        if v and v[0] != "ml" and (_same_number(_plain(a[0]), bare) or (v[0] == "mg" and _same_number(v[1], bare))):
            return f"{_fmt(v[1])} {v[0]}"
    return None


def _one_per_substance(declared) -> list[dict]:
    """The declared substances, a substance that is declared twice (two components with the same content) once."""
    out: list[dict] = []
    for a in declared if isinstance(declared, (list, tuple)) else ():
        if not any(o["substance"] == a["substance"] and o.get("amount") == a.get("amount") for o in out):
            out.append(a)
    return out


def strength(name: str, declared=None, form: str | None = None) -> tuple[str | None, str | None]:
    """(strength, source) of a pack: the name read with the register's declaration beside it.

      'name'               the name states the amount with its unit
      'name_and_register'  the name gives bare numbers and the register declares exactly those amounts: one number
                           for the one active substance ('Sintrom 4' and 4 MG -> '4 mg', 'Pulmicort Turbuhaler 200'
                           and 200 UG -> '0.2 mg', 'Amoxi-Mepha 1000' and 1 G -> '1000 mg'), one number per
                           substance of a combination ('Cosaar Plus 100/25' and 100 MG, 25 MG -> '100 mg/25 mg'), or
                           one number that is the sum of a combination's masses ('Co-Amoxi-Mepha 625' and
                           500 MG + 125 MG -> '625 mg')
      'register'           the name has no number at all, the form is a single-dose solid one and the register
                           declares one active substance with its own amount: that amount ('Moxifloxacin-Mepha,
                           Filmtabletten' and 400 MG -> '400 mg')
      (None, None)         anything else: a bare number the register does not confirm ('Ospen 1000', declared
                           654 MG), a spelled unit that is not read, a liquid without a strength in its name
    `declared`: the pack's declared substances (swissmedic_ogd.declarations); `form`: its form key."""
    s, bare = read_name(name)
    if s:
        return s, SOURCE_NAME
    actives = _one_per_substance(declared)
    if bare is not None:
        if len(bare) == 1 and len(actives) == 1:
            got = _confirmed(bare[0], actives[0])
            return (got, SOURCE_CONFIRMED) if got else (None, None)
        if len(bare) == 1 and len(actives) > 1:
            own = [_declared_value(a.get("amount")) for a in actives]
            if all(v and v[0] == "mg" for v in own) and _same_number(sum(v[1] for v in own), bare[0]):
                return f"{_fmt(bare[0])} mg", SOURCE_CONFIRMED
        if 1 < len(bare) == len(actives) <= 4:
            for order in itertools.permutations(actives):
                got = [_confirmed(b, a) for b, a in zip(bare, order)]
                if all(got):
                    return "/".join(got), SOURCE_CONFIRMED
        return None, None
    if len(actives) == 1 and _unit_form(form) and not _has_number(name):
        v = _declared_value(actives[0].get("amount"))
        if v and v[0] in ("mg", "IU", "U"):
            return f"{_fmt(v[1])} {v[0]}", SOURCE_REGISTER
    return None, None


def declared_text(declared, units: dict[str, str] | None = None) -> str | None:
    """The declaration as one line for the pharmacist who compares packs by hand: 'ceftriaxonum 1 g; lidocaini
    hydrochloridum anhydricum 35 mg'. The amount is each substance's own, in the register's unit. None without
    a declaration."""
    units = units or {}
    parts = []
    for a in declared if isinstance(declared, (list, tuple)) else ():
        amount = a.get("amount")
        text = f"{amount[0]} {units.get(amount[1], amount[1].lower())}".strip() if amount else ""
        parts.append(f"{a.get('substance') or '?'} {text}".strip())
    return "; ".join(parts) or None


# Words of a declared substance that name its salt, its hydrate or its counter-ion, without their Latin ending.
# "metformini hydrochloridum" and "metforminum", "amoxicillinum anhydricum" and "amoxicillinum trihydricum" are one
# substance. Esters (furoas, propionas, valeras, undecanoas) are not in the list: they stay their own substance.
SALT_WORDS = {"anhydric", "monohydric", "dihydric", "trihydric", "tetrahydric", "pentahydric", "hexahydric", "heptahydric",
              "sesquihydric", "hemihydric", "hydric", "hydrochlorid", "dihydrochlorid", "hydrobromid", "chlorid", "bromid",
              "natri", "natric", "kali", "kalic", "calci", "calcic", "magnesi", "magnesic", "zinc", "sulf", "hydrogenosulf",
              "phosph", "hydrogenophosph", "dihydrogenophosph", "nitr", "carbon", "hydrogenocarbon", "acet", "citr",
              "hydrogenocitr", "dihydrogenocitr", "tartr", "hydrogenotartr", "fumar", "hydrogenofumar", "succin", "male",
              "hydrogenomale", "mesil", "dimesil", "besil", "tosil", "oxal", "lact", "glucon", "embon", "trometamol",
              "erbumin"}
def _stem(word: str) -> str:
    """A Latin word of the register without its ending: 'metformini' and 'metforminum' -> 'metformin',
    'hydrochloridum' -> 'hydrochlorid', 'sulfas' -> 'sulf', 'anhydricum' -> 'anhydric'. A stem keeps at least
    four letters, so 'VIII' stays 'viii'."""
    w = re.sub(r"[^a-zà-ÿ0-9]", "", word.lower())
    for end in ("um", "us", "as", "is", "ae", "i"):
        if w.endswith(end) and len(w) - len(end) >= 4:
            return w[: -len(end)]
    return w


def substance_key(substance: str | None) -> str:
    """The declared active substances of a pack as one comparable text: each substance without its salt and hydrate
    words and without Latin endings, the set sorted and joined by ' + '. Two packs have the same substances when
    their keys are equal and not empty. The order of the declaration does not matter. A substance that is nothing
    but such words ('natrii chloridum') keeps them; ions declared one by one ('natrium, chloridum') read the same.
    A second entry that is only 'natrium' beside one other substance is the sodium content, not a second substance
    ('levetiracetamum, natrium'). Anything else is kept: a solvent's lidocaine, the electrolytes of an infusion
    (ARC-128)."""
    parts = []
    for part in re.split(r"[,;]", substance or ""):
        stems = [s for s in (_stem(w) for w in part.split()) if s]
        if stems:
            parts.append(stems)
    if parts and all(all(s in SALT_WORDS for s in p) for p in parts):
        return " + ".join(sorted({s for p in parts for s in p}))
    if len(parts) == 2 and ["natri"] in parts:
        parts = [p for p in parts if p != ["natri"]]
    keys = set()
    for p in parts:
        core = [s for s in p if s not in SALT_WORDS]
        keys.add(" ".join(core or p))
    return " + ".join(sorted(keys))


def form_key(name: str) -> str:
    """The pharmaceutical form without any strength in it, lower case."""
    f = form_of(name).lower()
    f = _STRENGTH.sub("", f)
    return re.sub(r"\s+", " ", f).strip(" ,")


def check_digit(s12: str) -> str:
    total = sum(int(c) * (3 if i % 2 else 1) for i, c in enumerate(s12))
    return s12 + str((10 - total % 10) % 10)


def gtin(auth: str, pack_code: str) -> str:
    """Swiss GTIN: 7680 + 5-digit authorisation + 3-digit pack code + EAN-13 check digit."""
    return check_digit("7680" + auth.strip().zfill(5) + pack_code.strip().zfill(3))


def register(path: Path = REGISTER_ZIP) -> tuple[pd.DataFrame, str]:
    """One row per authorised human-medicine pack, keyed by GTIN, and the register's export date.

    `strength` and `strength_source` come from strength(): the name, checked against the declaration.
    `substance_key` is the set of declared substances without salt words (substance_key()); `declared` the
    declaration itself (swissmedic_ogd.declarations) and `declared_text` the same as one line."""
    if not path.exists():
        swissmedic_ogd.fetch(path)
    t = swissmedic_ogd.tables(path)
    with zipfile.ZipFile(path) as z:
        pk = swissmedic_ogd.frame(z, "OGD-Packungen.XML")[
            ["ZULASSUNGSNUMMER", "SEQUENZNUMMER", "PACKUNGSCODE", "PACKUNGSGROESSE", "PACKUNGSEINHEIT", "ABGABEKATEGORIE"]]
    p = t["packs"].rename(columns={
        "Zulassungs-nummer": "auth_no", "Dosisstärke-nummer": "seq_no", "Bezeichnung des Arzneimittels": "name",
        "Zulassungsinhaberin": "holder", "ATC-Code": "atc", "Packungscode": "pack_code", "Wirkstoff(e)": "substance"})
    p = p.merge(pk, left_on=["auth_no", "seq_no", "pack_code"],
                right_on=["ZULASSUNGSNUMMER", "SEQUENZNUMMER", "PACKUNGSCODE"], how="left")
    p["gtin"] = [gtin(a, c) for a, c in zip(p.auth_no, p.pack_code)]
    p["pack_size"] = (p.PACKUNGSGROESSE.fillna("") + " " + p.PACKUNGSEINHEIT.fillna("")).str.strip()
    p["dispensing"] = p.ABGABEKATEGORIE.fillna("")
    p["atc"] = p.atc.str.strip().str.upper()
    p["form"] = p.name.map(form_of)
    p["form_key"] = p.name.map(form_key)
    declared = t.get("declared") or {}
    p["declared"] = [tuple(declared.get(k, ())) or None for k in zip(p.auth_no, p.seq_no)]
    read = [strength(n, d, f) for n, d, f in zip(p.name, p.declared, p.form_key)]
    p["strength"] = [s for s, _ in read]
    p["strength_source"] = [src for _, src in read]
    p["substance_key"] = p.substance.map(substance_key)
    p["declared_text"] = [declared_text(d, t.get("units")) for d in p.declared]
    p["holder_key"] = p.holder.map(normalise_holder)
    base_of = dict(zip(t["comarketing"]["copy"].str.strip(), t["comarketing"]["base"].str.strip()))
    p["family"] = p.auth_no.map(lambda a: base_of.get(a, a))  # a co-marketing copy is its base product
    p = p.drop_duplicates("gtin").reset_index(drop=True)
    cols = ["gtin", "auth_no", "seq_no", "pack_code", "name", "pack_size", "substance", "atc", "holder", "form",
            "strength", "dispensing", "form_key", "holder_key", "family", "strength_source", "substance_key",
            "declared", "declared_text"]
    return p[cols], t["stand"]


# ---------------------------------------------------------------- BWL: open reports, layer-1 rank, duration

def open_reports(d: pd.DataFrame) -> pd.DataFrame:
    """Reports open in the last snapshot, one row per GTIN (a report can list several)."""
    last = d[(d.validFrom == d.validFrom.max()) & (d.status == "open")].copy()
    last["gtin"] = last.gtin.fillna("").str.split(",")
    last = last.explode("gtin")
    last["gtin"] = last.gtin.str.strip()
    return last[last.gtin != ""].reset_index(drop=True)


def withdrawn_gtins(d: pd.DataFrame) -> set[str]:
    """Packs whose BWL report said "withdrawn" (D.WITHDRAWN) in its last observation, at any time in the copy, and
    that have no open report today. BWL drops a closed report after about a week, and some withdrawal reports left
    the cube while still open, so the last snapshot day alone forgets them (ARC-128)."""
    if d.empty:
        return set()
    last = d.sort_values("validFrom").groupby("rid").tail(1)
    last = last[last.remark.fillna("").str.contains(D.WITHDRAWN)]
    gtins = {g.strip() for gs in last.gtin.fillna("") for g in gs.split(",") if g.strip()}
    return gtins - set(open_reports(d).gtin)


def supplier_ranks(d: pd.DataFrame, units: list[str] | None = None) -> tuple[pd.DataFrame, dict, pd.Timestamp]:
    """This week's layer-1 ranking of the notifiable substances, on the last snapshot. Lifts are measured
    walk-forward on panel rows whose 42-day label was known by then, exactly as in the backtest."""
    units = units or [u["atc"] for u in substances.load()]
    t = d.validFrom.max()
    pan = P.build(d, units)
    lift = lifts(known_by(pan, t), P.FLAGS)
    f = P.features_at(P.as_of(d, t), t, units).reset_index()
    r = score_week(f, lift)
    r["rank"] = np.arange(1, len(r) + 1)
    r["band"] = [band(k, s) for k, s in zip(r["rank"], r["score"])]
    return r.set_index("atc"), lift, t


def band(rank: int, score: float) -> str:
    if score <= 0:
        return "low"
    return "high" if rank <= RANK_HIGH else "watch" if rank <= RANK_WATCH else "low"


def band_rates(d: pd.DataFrame | None = None) -> dict:
    """Hit rate per weekly rank band over the closed weeks of the layer-1 backtest (the cut-off table)."""
    from early_warning.score import rank_all
    d = D.load() if d is None else d
    pan = P.build(d)
    ranked, _ = rank_all(pan, P.FLAGS)
    c = ranked[ranked.complete]
    out = {}
    for name, lo, hi in (("1-10", 1, RANK_HIGH), ("11-30", RANK_HIGH + 1, RANK_WATCH), ("31-60", RANK_WATCH + 1, 60),
                         ("61+", 61, 10_000), ("all", 1, 10_000)):
        b = c[(c["rank"] >= lo) & (c["rank"] <= hi)]
        out[name] = {"substance_weeks": len(b), "hits": int(b.label.sum()), "rate": round(float(b.label.mean()), 3)}
    out["weeks"] = int(c.t.nunique())
    return out


def duration_now(d: pd.DataFrame) -> pd.DataFrame:
    """Chance each open report is still short in 30 and 90 days, from predict_ch.duration's model trained on
    every labelled row. duration.rows() works on a 7-day grid from the first snapshot; to get rows on the last
    snapshot, the first (last - first) mod 7 days are dropped for the prediction rows only."""
    t = d.validFrom.max()
    train_all = D.rows(d)
    k = (t - d.validFrom.min()).days % 7
    test = D.rows(d[d.validFrom >= d.validFrom.min() + pd.Timedelta(days=k)])
    test = test[test.validFrom == t].reset_index(drop=True)
    out = pd.DataFrame({"rid": test.rid})
    for h in D.HORIZONS:
        train = train_all[train_all[f"y{h}"].notna()]
        out[f"p{h}"] = D.fit_predict(train, test, h)["model"]
    return out.set_index("rid")


# ---------------------------------------------------------------- illness (BAG)

def illness_now(today: dt.date) -> dict:
    """BAG nowcast for flu, COVID and RSV at two weeks (drives demand) and four weeks (shown as context)."""
    pipe = str(ROOT / "pipeline")
    if pipe not in sys.path:
        sys.path.insert(0, pipe)
    import forecast_surge as fs  # noqa: E402  (pipeline/ is not a package)
    import surge_model as m  # noqa: E402

    data, version = fs.load_bag(download=False)
    national = data["CH"]
    out = {"data_version": version, "pathogens": {}}
    rows = {h: {r["pathogen"]: r for r in m.nowcast(national, today, coef=m.fit_now(national, today, h), horizon=h,
                                                     unit=fs.BAG_UNIT, validated_for=fs.BAG_VALIDATED)}
            for h in (2, 4)}
    for p, r in rows[2].items():
        r4 = rows[4].get(p, {})
        out["pathogens"][p] = {
            "ratio_2w": r["predicted_ratio"], "ratio_used": r["ratio_used"], "ratio_4w": r4.get("predicted_ratio"),
            "validated": r["validated"], "alert": r["surge_alert"], "cases_last_2w": r["cases_last_2w"],
            "cases_prev_2w": r["cases_prev_2w"], "week": f"{r['last_complete_week']:%G-W%V}",
            "unit": fs.BAG_UNIT[p], "summary": r["summary"], "source_url": BAG_PAGE[p],
            "data_url": fs.bag_source_url(p, version)}
    return out


# ---------------------------------------------------------------- one pack

def _date(x) -> str | None:
    if x is None or pd.isna(x):
        return None
    t = pd.Timestamp(x)
    return f"{t.day} {t:%b %Y}"


def _obs(r) -> str:
    return r.obs if isinstance(r.obs, str) and r.obs.startswith("http") else CUBE


BWL_LABEL = "BWL shortage report (open data, LINDAS)"


def _pack_label(r, ctx: dict) -> str:
    """A BWL report's pack, by the register's name where the GTIN is known (BWL joins the names of all
    packs of a multi-pack report into one string)."""
    names = ctx.get("names", {})
    for g in str(r.gtin or "").split(","):
        if g.strip() in names:
            return names[g.strip()]
    return str(r["name"] or r.gtin)


def supplier_part(pack: pd.Series, ctx: dict) -> dict:
    """Supplier risk, reasons and note for one pack."""
    t = ctx["t"]
    own = ctx["open"][ctx["open"].gtin == pack.gtin]
    reasons = []
    if len(own):
        r = own.sort_values("start").iloc[0]
        if pd.notna(r.start) and r.start > t:
            reasons.append({"type": "bwl_announced", "source_url": _obs(r), "source_label": BWL_LABEL,
                            "text": f"BWL lists a shortage of this pack that starts on {_date(r.start)}."})
        end = f"BWL's expected end: {_date(r.expected)}." if pd.notna(r.expected) else "BWL gives no expected end."
        started = pd.notna(r.start) and r.start <= t
        since = f"since {_date(r.start)}" if started else f"announced for {_date(r.start)}"
        text = f"This pack is on BWL's shortage list ({since}). {end}"
        if ctx.get("calibrated"):
            text += " " + C.describe(ctx["calibrated"], r.expected, r.remark if isinstance(r.remark, str) else "", t)["text"]
        reasons.append({"type": "bwl_duration", "text": text, "source_url": _obs(r), "source_label": BWL_LABEL})
        return {"risk": "high", "rank": None, "reported_short": True, "reasons": reasons,
                "note": "The supplier cannot deliver this pack now or soon: no order quantity. "
                        "Look at the alternatives instead."}

    ranks = ctx["ranks"]
    if pack.atc not in ranks.index:
        return {"risk": "low", "rank": None, "reported_short": False, "reasons": [],
                "note": "Not on BWL's list of vital substances, so there is no supplier forecast for this pack."}
    row = ranks.loc[pack.atc]
    n = len(ranks)
    op = ctx["open"]
    sib = op[(op.atc == pack.atc) & (op.gtin != pack.gtin)].sort_values("start", ascending=False)
    win = ctx["d"][(ctx["d"].atc == pack.atc) & (ctx["d"].validFrom > t - pd.Timedelta(days=P.LOOKBACK))
                   & ~ctx["d"].gtin.fillna("").str.contains(pack.gtin, regex=False)]
    if row.sib_open and len(sib):
        r = sib.iloc[0]
        others = sib.rid.nunique()
        more = f" ({others} open reports for this substance)" if others > 1 else ""
        reasons.append({"type": "bwl_sibling", "source_url": _obs(r), "source_label": BWL_LABEL,
                        "text": f"Another pack of the same substance is on BWL's shortage list now: {_pack_label(r, ctx)}"
                                f"{', since ' + _date(r.start) if pd.notna(r.start) and r.start <= t else ''}{more}."})
    elif row.sib_recent and len(win):
        r = win.sort_values("validFrom").iloc[-1]
        reasons.append({"type": "bwl_sibling", "source_url": _obs(r), "source_label": BWL_LABEL,
                        "text": f"Another pack of the same substance was on BWL's shortage list in the last 90 days: "
                                f"{_pack_label(r, ctx)} (last listed {_date(r.validFrom)})."})
    if row.withdrawal:
        wd = win[win.remark.fillna("").str.contains(P.WITHDRAWN)].sort_values("validFrom")
        if len(wd):
            r = wd.iloc[-1]
            reasons.append({"type": "bwl_sibling", "source_url": _obs(r), "source_label": BWL_LABEL,
                            "text": f"A pack of the same substance is being withdrawn from the market (BWL remark): "
                                    f"{_pack_label(r, ctx)}."})
    if row.future_start:
        fut = op[(op.atc == pack.atc) & (op.start > t)].sort_values("start")
        if len(fut):
            r = fut.iloc[0]
            reasons.append({"type": "bwl_announced", "source_url": _obs(r), "source_label": BWL_LABEL,
                            "text": f"BWL lists a coming shortage of another pack of the same substance: "
                                    f"{_pack_label(r, ctx)}, from {_date(r.start)}."})
    if row.sub_open:
        sub = op[(op.atc.str[:5] == pack.atc[:5]) & (op.atc != pack.atc)].sort_values("start", ascending=False)
        if len(sub):
            r = sub.iloc[0]
            reasons.append({"type": "bwl_sibling", "source_url": _obs(r), "source_label": BWL_LABEL,
                            "text": f"A related medicine in the same chemical group ({pack.atc[:5]}) is on BWL's "
                                    f"shortage list: {_pack_label(r, ctx)}."})
    level = row.band
    hits, rows = BAND_RATES[level]
    where = {"high": f"in the top {RANK_HIGH}", "watch": f"ranked {RANK_HIGH + 1} to {RANK_WATCH}",
             "low": f"ranked below {RANK_WATCH} or without a signal"}[level]
    note = supplier_note(level, int(row["rank"]), n)
    return {"risk": level, "rank": int(row["rank"]), "reported_short": False, "reasons": reasons, "note": note}


def supplier_note(level: str, rank: int, n: int) -> str:
    """The note beside a supplier-risk level. Layer 1 is a follow-on warning: substances with a recent report
    tend to get more. It does not foresee shortages of substances with no open report (model audit, section 3)."""
    hits, rows = BAND_RATES[level]
    base = round(100 * BAND_RATES["all"][0] / BAND_RATES["all"][1])
    head = f"Rank {rank} of {n} vital substances this week."
    tail = "It does not foresee shortages of substances with no open report."
    if level == "low":
        return (f"{head} In past weeks, {round(100 * hits / rows)}% of substances ranked below {RANK_WATCH} or without "
                f"a signal got a new BWL report within six weeks ({hits:,} of {rows:,} weekly entries; all substances: "
                f"{base}%). {tail}")
    ev = BAND_EVIDENCE[level]
    where = f"in the top {RANK_HIGH}" if level == "high" else f"ranked {RANK_HIGH + 1} to {RANK_WATCH}"
    return (f"{head} This is a follow-on warning: it rises when BWL recently reported another pack of this "
            f"substance, or of a related one, short. In past weeks, {ev['words']} substances {where} got a new BWL "
            f"report within six weeks, usually for another pack ({round(100 * hits / rows)}%, {hits} of {rows} weekly "
            f"entries from {ev['substances']} substances; 90% interval {ev['low']} to {ev['high']}%; all substances: "
            f"{base}%). {tail}")


def covid_caveat() -> str:
    a = COVID_ALARM
    return (f" COVID is less reliable as an alarm: in past seasons this forecast caught {a['caught']} of {a['surges']} "
            f"surges, and about one in four of its {a['alerts']} surge alerts was right (flu: {a['flu_caught']} of "
            f"{a['flu_surges']} surges caught).")


def shelf_part(pack: pd.Series, watch: dict, ctx: dict, reported_short: bool) -> dict:
    """Shelf run-out risk from the illness wave and the pharmacy's own stock and usage."""
    cat = category_for(pack.atc, pack["name"])
    out = {"risk": None, "status": None, "note": None, "uplift": None, "sellout": None, "order_by": None,
           "reasons": [], "category": cat}
    if cat is None:
        return out
    ill = ctx["illness"]["pathogens"]
    c = CATEGORIES[cat]
    if not c["elasticity"]:
        out["note"] = (f"{c['label']}: no weekly Swiss series for this wave yet, so no forecast. Shown for context.")
        return out
    ratios = {p: v["ratio_used"] for p, v in ill.items()}
    u, drivers = uplift(cat, ratios)
    out["uplift"] = u
    for p in drivers:
        v = ill[p]
        out["reasons"].append({
            "type": "illness_wave", "source_url": v["source_url"], "source_label": BAG_LABEL, "data_url": v.get("data_url"),
            "text": f"{PATHOGEN_NAME[p]} in Switzerland: {v['cases_prev_2w']} → {v['cases_last_2w']} {v['unit']} in the "
                    f"last two weeks (to {v['week']}). Forecast for the next two weeks: ×{v['ratio_used']:g}. "
                    f"{c['label']} sells faster in this wave (draft map, to be confirmed by a pharmacist)."
                    + (covid_caveat() if p == "covid" else "")})
    if reported_short:
        out["status"] = "short at supplier"
        return out
    s = shelf(watch.get("on_hand"), watch.get("monthly_units"), u, ctx["today"])
    if s is None:
        out["note"] = "No usage given, so no sell-out date. Enter monthly usage to get one."
        return out
    out.update({"status": s["status"], "sellout": s["sellout"], "order_by": s["order_by"]})
    out["risk"] = SHELF_LEVEL[s["status"]] if u > 1 else "low"
    if u > 1:
        out["note"] = (f"{c['label']}: demand about ×{u:g} over the next two weeks, so your stock lasts about "
                       f"{s['cover']:g} days instead of {s['cover_normal']:g}.")
    else:
        out["note"] = f"{c['label']}: no wave expected to move demand. Stock lasts about {s['cover']:g} days."
    return out


def _substance_key(row) -> str:
    """The `substance_key` column, or the key computed from `substance` for a frame that lacks it."""
    v = row.get("substance_key") if hasattr(row, "get") else None
    return v if isinstance(v, str) and v else substance_key(_s(row.get("substance") if hasattr(row, "get") else ""))


def alternative(pack: pd.Series, reg: pd.DataFrame, open_gtins: set[str],
                gone: set[str] | frozenset[str] = frozenset()) -> tuple[bool | None, dict | None]:
    """Another authorised pack of the same substance, strength and form from another holder, not on BWL's
    list today and not reported withdrawn (`gone`, withdrawn_gtins()). None when the pack has no strength, no form
    or no declared substance to compare. A plain fact: it never changes the risk.

    Same substance means the same ATC code and the same declared active substances (substance_key: an ATC code can
    cover several substances, ARC-128); same strength means the same strength and no contradicting declaration
    (declared_differ). Forms compare through the table in early_warning/forms.py: "Filmtabletten" and "comprimés
    pelliculés" are one form. A form name the table does not know only equals itself as written (ARC-77)."""
    own = F.canon(_s(pack.form_key))
    key = _substance_key(pack)
    if not (_s(pack.strength) and own and _s(pack.atc) and key):
        return None, None
    c = reg[(reg.atc == pack.atc) & (reg.strength == pack.strength)
            & (reg.holder_key != pack.holder_key) & (reg.family != pack.family) & ~reg.gtin.isin(open_gtins)
            & ~reg.gtin.isin(gone)]
    c = c[c.form_key.map(lambda f: F.canon(_s(f))) == own]
    if len(c):
        keys = c.substance_key if "substance_key" in c.columns else c.apply(_substance_key, axis=1)
        c = c[(keys == key).to_numpy()]
    if len(c) and "declared" in c.columns:
        c = c[[not declared_differ(pack.get("declared"), d) for d in c.declared]]
    if c.empty:
        return False, None
    # The pack shown is one whose form is written the same way when there is one (the pharmacist reads the same
    # language), then by holder; the table only adds alternatives, it does not swap the one shown.
    a = c.assign(_other_wording=c.form_key != pack.form_key).sort_values(["_other_wording", "holder", "name", "gtin"]).iloc[0]
    return True, {"gtin": a.gtin, "name": a["name"], "pack_size": a.pack_size, "holder": a.holder}


def item(pack: pd.Series, watch: dict, ctx: dict) -> dict:
    """One row of the stock-up list (plan, section 7)."""
    sup = supplier_part(pack, ctx)
    sh = shelf_part(pack, watch, ctx, sup["reported_short"])
    shelf_level = sh["risk"] or "low"
    risk = max(sup["risk"], shelf_level, key=LEVELS.index)
    s_on, h_on = sup["risk"] != "low", shelf_level != "low"
    kind = "both" if s_on and h_on else "supplier" if s_on else "shelf" if h_on else None
    alt_ok, alt = alternative(pack, ctx["register"], ctx["open_gtins"], ctx.get("withdrawn_gtins", frozenset()))
    return {
        "gtin": pack.gtin, "name": pack["name"], "risk": risk, "kind": kind,
        "reasons": sup["reasons"] + sh["reasons"],
        "supplier_risk": sup["risk"], "supplier_rank": sup["rank"], "supplier_note": sup["note"],
        "reported_short": sup["reported_short"],
        "shelf_risk": sh["risk"], "shelf_status": sh["status"], "shelf_note": sh["note"], "uplift": sh["uplift"],
        "on_hand": watch.get("on_hand"), "monthly_units": watch.get("monthly_units"),
        "sellout_date": sh["sellout"], "order_by": sh["order_by"],
        "alternative_available": alt_ok, "alternative": alt,
    }


# ---------------------------------------------------------------- context, run

def live_bwl() -> Path:
    """Where the list command reads BWL's reports. The list is a live product, so it reads the running copy
    (data/ch/bwl/, which the daily fetch adds to), as the resolver does. The frozen 6 Dec 2026 copy is for
    backtests. BWL_DATA, when set, wins (to rebuild an old list)."""
    return bwl_dir() if os.environ.get("BWL_DATA", "").strip() else live_dir()


def context(today: dt.date, bwl: Path | None = None) -> dict:
    """Everything the list needs that does not depend on the pharmacy. `bwl`: the folder with BWL's data
    (default: predict_ch.duration.DATA, the frozen copy; main() passes the running copy)."""
    t0 = time.perf_counter()
    d = D.load(bwl)
    reg, stand = register()
    op = open_reports(d)
    ranks, lift, t = supplier_ranks(d)
    cal = C.current(d)
    ill = illness_now(today)
    names = {g: f"{n}, {s}" if s else n for g, n, s in zip(reg.gtin, reg.name, reg.pack_size.fillna(""))}
    return {"today": today, "d": d, "t": t, "register": reg, "register_date": stand, "open": op, "names": names,
            "open_gtins": set(op.gtin), "withdrawn_gtins": withdrawn_gtins(d), "ranks": ranks, "lifts": lift,
            "calibrated": cal, "illness": ill,
            "seconds": round(time.perf_counter() - t0, 1)}


def params(ctx: dict) -> dict:
    return {
        "cutoffs": {"rank_high": RANK_HIGH, "rank_watch": RANK_WATCH, "band_rates": BAND_RATES,
                    "source": "layer-1 walk-forward backtest, 20 closed weeks (early_warning/stockup.py)"},
        "lifts": {k: round(v, 2) for k, v in ctx["lifts"].items()},
        "bwl_last_snapshot": f"{ctx['t']:%Y-%m-%d}", "bwl_source": CUBE, "substances": int(len(ctx["ranks"])),
        "register_date": ctx["register_date"], "register_source": swissmedic_ogd.DATASET,
        "illness": ctx["illness"], "illness_map": ILLNESS_MAP,
        "categories": {k: {"label": v["label"], "elasticity": v["elasticity"], "mix": v["mix"]} for k, v in CATEGORIES.items()},
        "shelf": {"horizon_days": HORIZON_DAYS, "lead_days": LEAD_DAYS, "review_days": REVIEW_DAYS, "safety_days": SAFETY_DAYS},
    }


def build(watch: list[dict], ctx: dict) -> list[dict]:
    """watch: [{ch_pharmacy_id, gtin, on_hand, monthly_units}]. Packs not in the register are skipped."""
    reg = ctx["register"].set_index("gtin", drop=False)
    out = []
    for w in watch:
        if w["gtin"] not in reg.index:
            print(f"  skipped {w['gtin']}: not in the register", file=sys.stderr)
            continue
        it = item(reg.loc[w["gtin"]], w, ctx)
        it["ch_pharmacy_id"] = w.get("ch_pharmacy_id")
        out.append(it)
    order = {"high": 0, "watch": 1, "low": 2}
    return sorted(out, key=lambda i: (order[i["risk"]], str(i["order_by"] or "9999"), i["name"]))


# ---------------------------------------------------------------- database

def database_url() -> str:
    """DATABASE_URL from the environment, this checkout's .env, or (in a git worktree) the main checkout's."""
    if os.environ.get("DATABASE_URL"):
        return os.environ["DATABASE_URL"]
    from dotenv import dotenv_values
    candidates = [ROOT / ".env"]
    try:
        common = subprocess.run(["git", "-C", str(ROOT), "rev-parse", "--path-format=absolute", "--git-common-dir"],
                                capture_output=True, text=True, check=True).stdout.strip()
        candidates.append(Path(common).parent / ".env")
    except (OSError, subprocess.CalledProcessError):
        pass
    for c in candidates:
        if c.exists() and dotenv_values(c).get("DATABASE_URL"):
            return dotenv_values(c)["DATABASE_URL"]
    raise SystemExit("DATABASE_URL not found in the environment or a .env")


def connect():
    import psycopg
    return psycopg.connect(database_url(), connect_timeout=15)


def load_packs(conn, reg: pd.DataFrame, stand: str) -> int:
    """Upsert the register into ch_pack. Returns the number of rows sent."""
    rows = [(r.gtin, r.auth_no, r.seq_no, r.pack_code, r["name"], _s(r.pack_size), _s(r.substance), _s(r.atc),
             _s(r.holder), _s(r.form), _s(r.strength), _s(r.dispensing), stand, swissmedic_ogd.DATASET)
            for _, r in reg.iterrows()]
    with conn.cursor() as cur:
        cur.executemany(
            "insert into ch_pack (gtin, auth_no, seq_no, pack_code, name, pack_size, substance, atc, holder, form, "
            "strength, dispensing, register_date, source_url) values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) "
            "on conflict (gtin) do update set auth_no = excluded.auth_no, seq_no = excluded.seq_no, "
            "pack_code = excluded.pack_code, name = excluded.name, pack_size = excluded.pack_size, "
            "substance = excluded.substance, atc = excluded.atc, holder = excluded.holder, form = excluded.form, "
            "strength = excluded.strength, dispensing = excluded.dispensing, register_date = excluded.register_date, "
            "source_url = excluded.source_url", rows)
    return len(rows)


def read_watch(conn) -> list[dict]:
    cur = conn.execute("select ch_pharmacy_id::text, gtin, on_hand, monthly_units from ch_watch_item order by 1, 2")
    return [{"ch_pharmacy_id": a, "gtin": g, "on_hand": o, "monthly_units": float(m) if m is not None else None}
            for a, g, o, m in cur.fetchall()]


def write_run(conn, items: list[dict], ctx: dict, metrics: dict) -> int:
    from psycopg.types.json import Jsonb
    run_id = conn.execute("insert into ch_stockup_run (as_of, params, metrics) values (%s, %s, %s) returning id",
                          (ctx["today"], Jsonb(_jsonable(params(ctx))), Jsonb(metrics))).fetchone()[0]
    with conn.cursor() as cur:
        cur.executemany(
            "insert into ch_stockup_item (run_id, ch_pharmacy_id, gtin, risk, kind, reasons, supplier_risk, supplier_rank, "
            "supplier_note, reported_short, shelf_risk, shelf_status, shelf_note, uplift, on_hand, monthly_units, "
            "sellout_date, order_by, alternative_available, alternative) "
            "values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
            [(run_id, i["ch_pharmacy_id"], i["gtin"], i["risk"], i["kind"], Jsonb(i["reasons"]), i["supplier_risk"],
              i["supplier_rank"], i["supplier_note"], i["reported_short"], i["shelf_risk"], i["shelf_status"],
              i["shelf_note"], i["uplift"], i["on_hand"], i["monthly_units"], i["sellout_date"], i["order_by"],
              i["alternative_available"], Jsonb(i["alternative"]) if i["alternative"] else None) for i in items])
    return run_id


def _s(x) -> str | None:
    """A text value, or None for NaN and empty strings (pandas turns a missing str into NaN)."""
    return x if isinstance(x, str) and x.strip() else None


def _jsonable(x):
    return json.loads(json.dumps(x, default=str))


def main(argv: list[str] | None = None) -> int:
    if (sys.stdout.encoding or "").lower().replace("-", "") != "utf8":
        sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true", help="read the watch lists, print, write nothing to the database")
    ap.add_argument("--load-packs", action="store_true", help="(re)load the register into ch_pack and stop")
    ap.add_argument("--check-cutoffs", action="store_true", help="print the hit rate per rank band and stop")
    ap.add_argument("--today", help="YYYY-MM-DD (default: today)")
    a = ap.parse_args(argv)
    today = dt.date.fromisoformat(a.today) if a.today else dt.date.today()

    if a.check_cutoffs:
        t0 = time.perf_counter()
        print(json.dumps(band_rates(), indent=1))
        print(f"run time {time.perf_counter() - t0:.1f} s")
        return 0
    if a.load_packs:
        reg, stand = register()
        with connect() as conn:
            n = load_packs(conn, reg, stand)
        print(f"ch_pack: {n} packs from the register of {stand}")
        return 0

    t0 = time.perf_counter()
    ctx = context(today, live_bwl())
    print(f"BWL data: {live_bwl()} (snapshots to {ctx['d'].validFrom.max():%Y-%m-%d})")
    with connect() as conn:
        watch = read_watch(conn)
    items = build(watch, ctx)
    secs = round(time.perf_counter() - t0, 1)
    metrics = {"items": len(items), "pharmacies": len({i["ch_pharmacy_id"] for i in items}),
               "by_risk": {lv: sum(i["risk"] == lv for i in items) for lv in LEVELS},
               "by_kind": {k: sum(i["kind"] == k for i in items) for k in ("supplier", "shelf", "both")},
               "run_seconds": secs}
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({"params": params(ctx), "metrics": metrics, "items": items}, indent=1, default=str),
                   encoding="utf-8")
    for i in items:
        print(f"{i['risk']:<6}{(i['kind'] or '-'):<9}{i['gtin']}  {i['name'][:60]:<60} order by {i['order_by'] or '-'}"
              f"  alt {i['alternative_available']}")
        for r in i["reasons"]:
            print(f"        [{r['type']}] {r['text']}")
    print(json.dumps(metrics))
    if a.dry_run:
        print(f"dry run: nothing written. Items in {OUT.relative_to(ROOT)}")
        return 0
    with connect() as conn:
        run_id = write_run(conn, items, ctx, metrics)
    print(f"ch_stockup_run {run_id}: {len(items)} items written")
    return 0


if __name__ == "__main__":
    sys.exit(main())
