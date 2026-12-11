"""Layer 2b and 2c: pre-registered on 6 Dec 2026, scored only on forecast dates after that day.

Why. Gate A found single-holder substances get *fewer* BWL reports (lift 0.43). BWL reports per pack,
so a substance with more packs has more chances of a report. All 26 backtest weeks have been looked
at, so a rule built from them cannot be tested fairly on those weeks. These variants are fixed here,
before anything is scored, and `python -m early_warning.backtest --prospective` scores them only on
weeks after 6 Dec 2026.

Exposure. The number of authorised human-medicine packs per unit, counted on exact ATC code in
Swissmedic's register as of 30 Nov 2026 (opendata.swiss, ZL172@swissmedic, `swissmedic_ogd.zip`).
The values are frozen in early_warning/exposure_20261130.csv (committed), so a later register
download cannot change them. The cut-offs are the quartiles of that count over the 353 notifiable
units (2, 4 and 13 packs); no hit was looked at to choose them.

  packs_q2   2 < n_packs <= 4
  packs_q3   4 < n_packs <= 13
  packs_q4   n_packs > 13            (n_packs <= 2, the lowest quarter, is the reference)

The flags enter the score like the layer-1 signals: each gets its walk-forward lift, shrunk towards 1.

  layer 2b   layer 1 + packs_q2, packs_q3, packs_q4. On the new-only list (no open report that week)
             ties in the score are broken by n_packs (more first), then as in layer 1
  layer 2c   layer 2b + `cheap` (Gate A's flag: lowest SL price quarter of the notifiable units,
             <= 6.37 CHF, SL of 2 Dec 2026), frozen in the same file. Gate A saw lift 1.79 for it
             on the backtest weeks, so it is named separately and judged separately

Reading rule (also in docs/DECISIONS.md and the README). Primary measure: new shortages (new reports
for a substance with no open report) caught by the last new-only list before them, layer 2b against
the random baseline. Read it only once READ_AFTER_FRESH such reports have appeared after the first
prospective forecast date.

Freeze (done once; refuses a register other than 30 Nov 2026):
  .venv/Scripts/python -m early_warning.layer2b --freeze
"""
from __future__ import annotations

import sys
import zipfile
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent
FROZEN = ROOT / "exposure_20261130.csv"
FROZEN_ON = pd.Timestamp("2026-12-06")     # forecast dates on or before this day are never scored
REGISTER_AS_OF = "2026-11-30"
CUTS = (2, 4, 13)                          # quartiles of n_packs over the 353 units, register of 30 Nov 2026
FLAGS_EXPOSURE = ["packs_q2", "packs_q3", "packs_q4"]
VARIANTS = {"layer 2b": FLAGS_EXPOSURE, "layer 2c": FLAGS_EXPOSURE + ["cheap"]}
READ_AFTER_FRESH = 50


def exposure_flags(n_packs: pd.Series) -> pd.DataFrame:
    lo, mid, hi = CUTS
    return pd.DataFrame({"packs_q2": (n_packs > lo) & (n_packs <= mid),
                         "packs_q3": (n_packs > mid) & (n_packs <= hi),
                         "packs_q4": n_packs > hi}, index=n_packs.index)


def load(path: Path = FROZEN) -> pd.DataFrame:
    """The frozen table: index atc; n_packs, the exposure flags and cheap. Checks the register date."""
    with open(path, encoding="utf-8") as f:
        head = [ln for ln in f.readlines()[:5] if ln.startswith("#")]
    stamp = [ln for ln in head if ln.startswith("# register_as_of:")]
    if not stamp or stamp[0].split(":", 1)[1].strip() != REGISTER_AS_OF:
        raise SystemExit(f"{path}: register date is not {REGISTER_AS_OF}; the exposure must stay frozen")
    t = pd.read_csv(path, comment="#", dtype={"atc": str}).set_index("atc")
    t["cheap"] = t["cheap"].astype(bool)
    t = t.join(exposure_flags(t.n_packs))
    t.attrs["register_as_of"] = REGISTER_AS_OF
    return t


def freeze(zip_path: Path, structure_csv: Path, out: Path = FROZEN) -> pd.DataFrame:
    """Write the frozen table from the 30 Nov 2026 register and Gate A's cheap flag."""
    from early_warning import panel, substances, swissmedic_ogd
    with zipfile.ZipFile(zip_path) as z:
        stand = swissmedic_ogd.export_date(z)
    if stand != REGISTER_AS_OF:
        raise SystemExit(f"register is as of {stand}, not {REGISTER_AS_OF}: the exposure is frozen on that date")
    units = [u["atc"] for u in substances.load()]
    packs = swissmedic_ogd.tables(zip_path, with_substances=False)["packs"]
    n = packs["ATC-Code"].str.strip().value_counts().reindex(units).fillna(0).astype(int)
    q = tuple(int(v) for v in np.quantile(n, [0.25, 0.5, 0.75]))
    if q != CUTS:
        raise SystemExit(f"quartiles {q} differ from the registered cut-offs {CUTS}")
    cheap = panel.structure_flags(units, pd.read_csv(structure_csv))["cheap"]
    t = pd.DataFrame({"atc": units, "n_packs": n.to_numpy(), "cheap": cheap.reindex(units).to_numpy().astype(int)})
    with open(out, "w", encoding="utf-8", newline="\n") as f:
        f.write(f"# register_as_of: {REGISTER_AS_OF}\n"
                f"# source: {swissmedic_ogd.URL} (opendata.swiss ZL172@swissmedic, {swissmedic_ogd.LICENCE}); "
                "cheap from Gate A (SL of 2 Dec 2026)\n"
                "# frozen for layer 2b/2c on 2026-12-06 by early_warning/layer2b.py; do not regenerate\n")
        t.to_csv(f, index=False)
    return t


if __name__ == "__main__":
    if "--freeze" not in sys.argv:
        print(load().drop(columns=FLAGS_EXPOSURE).describe())
    else:
        raw = ROOT.parent / "data" / "ch" / "early_warning"
        t = freeze(raw / "raw" / "swissmedic_ogd.zip", raw / "structure.csv")
        print(f"wrote {FROZEN.name}: {len(t)} units, {int(t.cheap.sum())} cheap, cut-offs {CUTS}")
