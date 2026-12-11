"""Seed the DEMO watch list for the Swiss stock-up list (task E6).

There are no Swiss pharmacies with watch lists yet. This creates one clearly labelled demo pharmacy
(ch_pharmacy.demo = true) and a watch list of real packs from Swissmedic's open register:

  - packs that BWL reports short today, and other packs of the same substances;
  - packs from the draft illness-to-medicine map (fever and pain, children's fever, cough, salbutamol,
    oseltamivir, the antibiotics for bacterial and Mycoplasma waves).

The stock on hand and the monthly usage are made up for the demo. A few packs have no usage, to show the
case where the pharmacist sets the quantity. Writes only to the new ch_ tables (ch_pack if the register is
not loaded yet, ch_pharmacy, ch_watch_item). Safe to rerun: it updates the same rows.

Run: python -m early_warning.seed_stockup_demo      then: python -m early_warning.stockup
"""
from __future__ import annotations

import sys

from early_warning import stockup

DEMO_PHARMACY = {"name": "Demo-Apotheke Zürich (demo data)", "canton": "ZH"}

# (GTIN, stock on hand, monthly usage or None, why it is on the list). Stock and usage are made up.
DEMO_WATCH = [
    # On BWL's list today (open report for this very pack)
    ("7680676540036", 2, 6, "BWL: Azithromycin Spirig HC 500 mg, 3 tablets"),
    ("7680580180137", 1, 2, "BWL: Ciprofloxacin Sandoz eco 750, 20 tablets"),
    ("7680629470014", 0, 3, "BWL: Moxifloxacin-Mepha 400 mg, 5 tablets"),
    ("7680666900017", 3, 8, "BWL: Fosfomycin Sandoz 3 g, 1 sachet"),
    ("7680536990223", 2, 2, "BWL, announced: Ciproxin 5 g/100 ml suspension"),
    # Other packs of substances on BWL's list
    ("7680534880014", 4, 6, "azithromycin, same strength and form as a short pack"),
    ("7680677610035", 5, 8, "azithromycin"),
    ("7680580810034", 3, 5, "azithromycin suspension for children"),
    ("7680563050082", 6, 10, "ciprofloxacin 500 mg"),
    # Usage unknown, so the page shows the case where the pharmacist sets the quantity. Rule: of the packs BWL does
    # not report short, the one with the best supplier rank in the run of 6 Dec 2026 (rank 2; the lower GTIN breaks
    # the tie with Ciprofloxacin-Mepha). Its supplier risk does not depend on usage, so it stays high.
    ("7680477950799", 2, None, "ciprofloxacin 500 mg (original, usage unknown)"),
    ("7680552130023", 2, 2, "moxifloxacin (original)"),
    ("7680631830011", 3, 2, "moxifloxacin generic"),
    ("7680492980016", 4, 10, "fosfomycin (original)"),
    ("7680602450118", 4, 4, "levofloxacin tablets (the infusion is on BWL's list)"),
    ("7680539950026", 8, 14, "amoxicillin with clavulanic acid 625 mg"),
    ("7680570470033", 4, 9, "amoxicillin with clavulanic acid suspension"),
    ("7680456740106", 3, 4, "amoxicillin with clavulanic acid (original)"),
    # Illness map: flu, RSV and COVID
    ("7680438380016", 6, 30, "children's paracetamol syrup"),
    ("7680560460013", 3, 12, "children's ibuprofen suspension"),
    ("7680475050385", 10, 20, "paracetamol suppositories 150 mg"),
    ("7680379190200", 4, 12, "paracetamol suppositories 200 mg"),
    ("7680563180079", 40, 60, "paracetamol 1 g tablets"),
    ("7680614020064", 12, 45, "paracetamol 500 mg tablets"),
    ("7680491560035", 15, 30, "ibuprofen 400 mg tablets"),
    ("7680546190248", 5, 20, "cough syrup (ambroxol)"),
    ("7680396390010", 10, 15, "cough syrup (dextromethorphan)"),
    ("7680375610023", 8, None, "acetylcysteine granules (usage unknown)"),
    ("7680543200193", 8, 12, "salbutamol inhaler"),
    ("7680550920022", 3, None, "salbutamol inhaler (usage unknown)"),
    # Illness map: flu
    ("7680551960010", 2, 6, "oseltamivir 75 mg"),
    ("7680561760037", 1, 2, "oseltamivir suspension"),
    # Illness map: bacterial waves and Mycoplasma (context only, no Swiss weekly series)
    ("7680449110190", 10, 15, "amoxicillin 500 mg"),
    ("7680499290224", 4, 10, "amoxicillin suspension for children"),
    ("7680375230115", 3, 4, "penicillin V"),
    ("7680504690858", 5, 6, "clarithromycin 500 mg"),
    ("7680516080012", 2, None, "clarithromycin suspension for children (usage unknown)"),
]


def main() -> int:
    reg, stand = stockup.register()
    known = set(reg.gtin)
    missing = [g for g, *_ in DEMO_WATCH if g not in known]
    if missing:
        raise SystemExit(f"not in the register of {stand}: {missing}")
    with stockup.connect() as conn:
        have = conn.execute("select count(*) from ch_pack where gtin = any(%s)", ([g for g, *_ in DEMO_WATCH],)).fetchone()[0]
        if have < len(DEMO_WATCH):
            n = stockup.load_packs(conn, reg, stand)
            print(f"ch_pack: loaded {n} packs from the register of {stand}")
        row = conn.execute("select id from ch_pharmacy where demo and name = %s", (DEMO_PHARMACY["name"],)).fetchone()
        if row:
            pid = row[0]
        else:
            pid = conn.execute("insert into ch_pharmacy (name, canton, demo) values (%s, %s, true) returning id",
                               (DEMO_PHARMACY["name"], DEMO_PHARMACY["canton"])).fetchone()[0]
            print(f"ch_pharmacy: created the demo pharmacy {pid}")
        with conn.cursor() as cur:
            cur.executemany(
                "insert into ch_watch_item (ch_pharmacy_id, gtin, on_hand, monthly_units, demo) values (%s, %s, %s, %s, true) "
                "on conflict (ch_pharmacy_id, gtin) do update set on_hand = excluded.on_hand, "
                "monthly_units = excluded.monthly_units, demo = true",
                [(pid, g, on_hand, usage) for g, on_hand, usage, _ in DEMO_WATCH])
        print(f"ch_watch_item: {len(DEMO_WATCH)} demo packs for {DEMO_PHARMACY['name']} ({pid})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
