"""Collect before/after snapshots of Finnish shortage notices via Keenable.

1. Discover Pharmaca Fennica product pages whose *stored* Keenable copy is old
   (search with `acquired_before`, `site:pharmacafennica.fi`).
2. Read the stored copy (`max_age_hours: -1`) and the live page (`max_age_hours: 0`).
3. Append both, verbatim, to data/snapshots.jsonl. Labels are derived later by
   labels.py, so the raw evidence is always in the repo and re-checkable.

Usage:  python -m predict.collect [--before 2026-08-01] [--limit 200]
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from datetime import datetime, timezone

from . import keenable
from .pf_parse import excerpt, parse_page

DATA = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data")
SNAPSHOTS = os.path.join(DATA, "snapshots.jsonl")
PRODUCT_URL = re.compile(r"^https://pharmacafennica\.fi/(no)?spc/\d+$")
DATE_RANGE = re.compile(r"\d{2}\.\d{2}\.\d{4}\s*-\s*\d{2}\.\d{2}\.\d{4}")

# Finnish dosage forms and therapy words: varied queries surface different pages.
TERMS = [
    "tabletti", "kalvopäällysteinen tabletti", "depottabletti", "kapseli", "enterokapseli",
    "injektioneste", "infuusiokuiva-aine", "oraaliliuos", "oraalisuspensio", "silmätipat",
    "voide", "emulsiovoide", "inhalaatiojauhe", "inhalaatiosumute", "nenäsumute", "peräpuikko",
    "laastari", "poretabletti", "imeskelytabletti", "rakeet", "esitäytetty ruisku", "kynä",
    "antibiootti", "masennuslääke", "psykoosilääke", "verenpainelääke", "diabetes", "epilepsia",
    "hormoni", "ehkäisy", "kipulääke", "rokote", "syöpälääke", "astma", "kolesteroli",
    "Orion", "Teva", "Sandoz", "Accord", "ratiopharm", "Krka", "Stada", "Viatris", "Zentiva",
    # second round: companies, parallel importers and common active substances
    "Pfizer", "Novartis", "GlaxoSmithKline", "AstraZeneca", "Bayer", "Sanofi", "Janssen", "MSD",
    "Boehringer", "Lundbeck", "Takeda", "Mylan", "Actavis", "Hexal", "Medical Valley", "Bluefish",
    "Paranova", "Orifarm", "Abacus", "2care4", "Medcor", "Unimedic", "Baxter", "Fresenius",
    "amoksisilliini", "metformiini", "ketiapiini", "sertraliini", "essitalopraami", "venlafaksiini",
    "bisoprololi", "amlodipiini", "losartaani", "ramipriili", "atorvastatiini", "simvastatiini",
    "levotyroksiini", "omepratsoli", "pantopratsoli", "metotreksaatti", "prednisoloni", "insuliini",
    "salbutamoli", "budesonidi", "metyylifenidaatti", "lamotrigiini", "pregabaliini", "gabapentiini",
    "tramadoli", "parasetamoli", "ibuprofeeni", "furosemidi", "varfariini", "klopidogreeli",
    "estradioli", "testosteroni", "mirtatsapiini", "aripipratsoli", "olantsapiini", "risperidoni",
    "doksisykliini", "kefaleksiini", "fenoksimetyylipenisilliini", "atsitromysiini", "valasikloviiri",
]


def discover(before: str, limit: int) -> dict[str, dict]:
    found: dict[str, dict] = {}
    for term in TERMS:
        q = f"Pharmaca Fennica saatavuushäiriö ei saatavilla {term} päättymispäivä"
        try:
            res = keenable.search(
                q, site="pharmacafennica.fi", max_results=50,
                acquired_before=before, snippet_max_length=1500,
            )
        except RuntimeError as e:
            print("search failed:", term, e, file=sys.stderr)
            continue
        new = 0
        for r in res:
            url = r["url"].split("?")[0]
            if PRODUCT_URL.match(url) and DATE_RANGE.search(r.get("snippet", "")) and url not in found:
                found[url] = {"search_acquired_at": r.get("acquired_at"), "query": q}
                new += 1
        print(f"{term:28s} +{new:3d}  total {len(found)}", file=sys.stderr)
        if len(found) >= limit:
            break
    return found


def refresh_stored_excerpts() -> None:
    """Re-read stored copies of already-collected pages to add the alternatives block.

    Only replaces an excerpt when the shortage lines are identical, i.e. Keenable
    still serves the same (old) stored version.
    """
    recs = [json.loads(l) for l in open(SNAPSHOTS, encoding="utf-8") if l.strip()]
    fresh = {r["url"]: r for r in keenable.fetch([r["url"] for r in recs], max_age_hours=-1)}
    updated = 0
    for r in recs:
        new = fresh.get(r["url"], {}).get("content")
        if not new:
            continue
        old_q = [l.quote for l in parse_page(r["stored"]["content"])["lines"]]
        ex = excerpt(new)
        if [l.quote for l in parse_page(ex)["lines"]] == old_q:
            r["stored"]["content"] = ex
            updated += 1
    with open(SNAPSHOTS, "w", encoding="utf-8") as fh:
        for r in recs:
            fh.write(json.dumps(r, ensure_ascii=False) + "\n")
    print(f"alternatives added to {updated} of {len(recs)} stored excerpts", file=sys.stderr)


def already_collected() -> set[str]:
    if not os.path.exists(SNAPSHOTS):
        return set()
    with open(SNAPSHOTS, encoding="utf-8") as fh:
        return {json.loads(l)["url"] for l in fh if l.strip()}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--before", default="2026-08-01", help="stored copy must be older than this")
    ap.add_argument("--limit", type=int, default=250)
    ap.add_argument("--refresh-stored", action="store_true",
                    help="re-read stored copies of collected pages to add the alternatives block")
    args = ap.parse_args()
    if args.refresh_stored:
        refresh_stored_excerpts()
        return

    os.makedirs(DATA, exist_ok=True)
    found = discover(args.before, args.limit)
    todo = [u for u in found if u not in already_collected()]
    print(f"{len(todo)} new pages to snapshot", file=sys.stderr)
    if not todo:
        return

    stored = {r["url"]: r for r in keenable.fetch(todo, max_age_hours=-1)}
    live = {r["url"]: r for r in keenable.fetch(todo, max_age_hours=0, max_chars=200_000)}
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    kept = 0
    with open(SNAPSHOTS, "a", encoding="utf-8") as fh:
        for url in todo:
            s, l = stored.get(url, {}), live.get(url, {})
            if not s.get("content") or not l.get("content"):
                continue
            ps = parse_page(s["content"])
            if not ps["lines"]:
                continue  # the stored copy shows no dated shortage: nothing to compare
            rec = {
                "url": url,
                "stored": {
                    # Keenable returns no capture date on fetch; the search hit carries it.
                    "acquired_at": found[url]["search_acquired_at"],
                    "content": excerpt(s["content"]),
                },
                "live": {"fetched_at": now, "content": excerpt(l["content"])},
                "discovery_query": found[url]["query"],
            }
            fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
            kept += 1
    print(f"kept {kept} snapshot pairs -> {SNAPSHOTS}", file=sys.stderr)


if __name__ == "__main__":
    main()
