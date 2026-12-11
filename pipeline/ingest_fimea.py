"""Nightly Fimea load.

1. Download the full register (Perusrekisteri<year>.xml, ~225 MB) and the shortage file (Saatavuushairiot.txt).
2. Keep a dated copy of both under data/fimea/<date>/ (the shortage history is built from these copies).
3. Stream-parse the register and upsert substances, compositions, products and packs.
4. Store today's shortage snapshot and diff it against the previous one (shortage_change, end_date_observation).

Steps 3 and 4 are one transaction, and both files are checked before anything is written (ARC-120): a file with
missing columns or far fewer rows than the last load is refused with exit code 1. --accept-drop skips the row-count
checks once a person has looked at the file.

Fimea open data, CC BY 4.0: https://fimea.fi/en/databases_and_registers/open-data
Run: .venv/bin/python pipeline/ingest_fimea.py [--skip-download] [--accept-drop]
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import io
import subprocess
import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path

from db import ROOT, connect, log

BASE = "https://data.pilvi.fimea.fi/avoin-data/"
DATA = ROOT / "data" / "fimea"
ATTEMPT_SECONDS = 900    # one curl attempt; the next attempt resumes where it stopped
DOWNLOAD_SECONDS = 2700  # all attempts for one file, so a slow mirror cannot hold the 06:40 job for hours

SHORTAGE_COLUMNS = ("VNR", "Voimassa", "SaatavuushairioAlkupaiva", "SaatavuushairioLoppupaiva", "Ilmoituspaiva",
                    "Muokkauspaiva", "Yritys")
# No stored file of 2026 has fewer than 92% of another one's rows or active rows (consecutive files: 96.7%), and the
# register grew by 84 packs between the two loads; these floors only catch a broken file.
MIN_SHORTAGE_SHARE = 0.8
MIN_REGISTER_SHARE = 0.9


class Refused(Exception):
    """A downloaded file that must not be loaded. Raised before any write."""


def download(day: dt.date) -> Path:
    target = DATA / day.isoformat()
    target.mkdir(parents=True, exist_ok=True)
    reg = target / "Perusrekisteri.xml"
    short = target / "Saatavuushairiot.txt"
    for name, path in ((f"Perusrekisteri{day.year}.xml", reg), ("Saatavuushairiot.txt", short)):
        if path.exists() and path.stat().st_size > 0:
            continue
        tmp = path.with_suffix(".part")
        deadline = time.monotonic() + DOWNLOAD_SECONDS
        # The register download stalls sometimes: resume until complete.
        for _ in range(20):
            r = subprocess.run(["curl", "-sfL", "-C", "-", "--speed-limit", "50000", "--speed-time", "20",
                                "--connect-timeout", "30", "--max-time", str(ATTEMPT_SECONDS),
                                "-o", str(tmp), BASE + name])
            if r.returncode == 0 or time.monotonic() > deadline:
                break
        if r.returncode != 0:
            sys.exit(f"ERROR download failed: {name} (curl exit {r.returncode}); nothing loaded")
        tmp.rename(path)
    return target


def latest_local() -> Path:
    days = sorted(p for p in DATA.iterdir() if (p / "Perusrekisteri.xml").exists())
    if not days:
        sys.exit("no local copy, run without --skip-download")
    return days[-1]


def b(el: ET.Element, tag: str) -> bool | None:
    v = el.findtext(tag)
    return None if v is None or v == "" else v.strip() == "1"


def coded(el: ET.Element, tag: str, attr: str = "value") -> str | None:
    """Coded fields look like <Tag listname=.. id=.. value=../>; empty ones are <Tag/>."""
    x = el.find(tag)
    if x is None:
        return None
    v = x.get(attr) or (x.text or "").strip()
    return v or None


def d(v: str | None) -> dt.date | None:
    return dt.date.fromisoformat(v[:10]) if v else None


def parse_register(path: Path):
    substances: dict[int, tuple] = {}
    compositions: list[tuple] = []
    ingredients: list[tuple] = []
    products: list[tuple] = []
    packs: list[tuple] = []
    version = None

    depth = 0
    for ev, el in ET.iterparse(path, events=("start", "end")):
        if ev == "start":
            depth += 1
            continue
        depth -= 1
        if depth != 1:
            continue
        tag = el.tag
        if tag == "Versiotiedot":
            version = (el.findtext("Ajopvm"), el.findtext("Aineistoera"))
        elif tag == "Laakeaine":
            cid = el.get("id")
            compositions.append((cid,))
            for i, va in enumerate(el.findall("VaikuttavaAine")):
                aine = va.find("Aine")
                sid = int(aine.get("id"))
                substances.setdefault(sid, (sid, aine.get("value"), va.findtext("CASnumero")))
                amt = va.findtext("Maara")
                ingredients.append((cid, i, sid, float(amt) if amt else None,
                                    coded(va, "Maarayksikko"), va.findtext("JakamatonVahvuus")))
        elif tag == "Laakevalmiste":
            ma = el.find("Myyntilupa")
            if ma is None:
                ma = el.find("Rekisterointi")
            sp = el.find("Erityislupa")
            products.append((
                el.get("id"), el.findtext("Kauppanimi"),
                coded(el, "ATC-koodi", "id"), coded(el, "ATC-koodi"),
                el.findtext("Vahvuus"), coded(el, "Laakemuoto"), coded(el, "Antoreitti"),
                int(el.findtext("Vaikainelkm") or 0) or None,
                b(el, "HUM") or False, b(el, "VET") or False,
                coded(el, "Huume"), coded(el, "PKV"), coded(el, "Maaraamisehto"),
                b(el, "Biologinen"), b(el, "Biosimilaari"), b(el, "EUKriittinenValmiste"),
                b(el, "Velvoitevarastointi"), coded(el, "VelvoitevarastointiLaakeryhma"),
                coded(el, "Substituutioryhma", "id"),
                b(el, "Lastenlaake"), b(el, "Lisaseurannassa"), el.findtext("EdellinenKauppanimi"),
                ma.findtext("Haltija") if ma is not None else None,
                (ma.findtext("Lupanumero") or ma.findtext("Rekisterointinumero")) if ma is not None else None,
                ma.findtext("EU-lupanumero") if ma is not None else None,
                coded(ma, "Prosessi") if ma is not None else None,
                coded(ma, "Tila") if ma is not None else None,
                d(ma.findtext("Myontamispaiva")) if ma is not None else None,
                d(ma.findtext("Paattymispaiva")) if ma is not None else None,
                b(ma, "RinnakkaisTuonti") if ma is not None else None,
                b(ma, "RinnakkaisJakelu") if ma is not None else None,
                sp is not None, d(sp.findtext("Paattymispaiva")) if sp is not None else None,
            ))
        elif tag == "Pakkaus":
            ko = el.find("Kaupanolo")
            sh = el.find("SaatavuushairioTiedot")
            size = el.findtext("Pakkauskoko")
            mult = el.findtext("Pakkauskokokerroin")
            comp = el.find("Pakkaus_Laakeaine")
            packs.append((
                el.get("Laakevalmiste-ref"), int(el.findtext("Pakkaustunnus")),
                # A pack can list several old numbers, and Fimea's shortage file may use any of them (ARC-120).
                el.findtext("VNR-numero"),
                ",".join(v for v in ((x.text or "").strip() for x in el.findall("VanhaVNR")) if v) or None,
                el.findtext("Pakkauskokoteksti"),
                float(size) if size else None, float(mult) if mult else None,
                coded(el, "Pakkauskokoyksikko"), coded(el, "Reseptistatus"),
                el.findtext("EU-pakkauslupanumero"),
                comp.get("Laakeaine-ref") if comp is not None else None,
                ko.findtext("Kaupan") == "1",
                d(ko.findtext("Kauppaantulopaiva")), d(ko.findtext("Kaupastapoistumispaiva")),
                sh is not None and sh.findtext("Saatavuushairio") == "1",
            ))
        el.clear()
    return version, list(substances.values()), compositions, ingredients, products, packs


PRODUCT_COLS = ("id,name,atc,atc_name,strength,form,route,n_active,human,vet,narcotic,pkv,prescribing_condition,"
                "biological,biosimilar,eu_critical,mandatory_reserve,reserve_group,substitution_group,child_medicine,"
                "additional_monitoring,previous_name,mah,ma_number,eu_number,procedure,ma_status,ma_granted,ma_ended,"
                "parallel_import,parallel_distribution,special_permit,special_permit_end")
PACK_COLS = ("product_id,pack_no,vnr,old_vnr,size_text,size,size_multiplier,size_unit,rx_status,eu_pack_number,"
             "composition_id,on_market,market_start,market_end,in_shortage")


def bulk_upsert(cur, table: str, cols: str, key: str, rows: list[tuple], update: bool = True) -> None:
    cur.execute(f"create temp table _s (like {table} including defaults) on commit drop")
    with cur.copy(f"copy _s ({cols}) from stdin") as cp:
        for r in rows:
            cp.write_row(r)
    names = cols.split(",")
    sets = ", ".join(f"{c}=excluded.{c}" for c in names if c not in key.split(","))
    action = f"do update set {sets}" if update and sets else "do nothing"
    if table == "product":
        action += ", updated_at = now()"
    cur.execute(f"insert into {table} ({cols}) select {cols} from _s on conflict ({key}) {action}")
    cur.execute("drop table _s")


def keep_one_per_vnr(packs: list[tuple]) -> list[tuple]:
    """VNR must be unique; the register occasionally repeats one on withdrawn packs. Keep the on-market one."""
    seen: dict[str, int] = {}
    for i, p in enumerate(packs):
        if p[2]:
            j = seen.get(p[2])
            if j is None or (p[11] and not packs[j][11]):
                seen[p[2]] = i
    keep = set(seen.values())
    return [p if (not p[2] or i in keep) else p[:2] + (None,) + p[3:] for i, p in enumerate(packs)]


def old_vnr_map(packs: list[tuple]) -> tuple[dict[str, str], int]:
    """Old number -> current VNR of the one pack that lists it, and how many old numbers were left out because two
    packs list them. A number that is any pack's current VNR is never remapped: about a hundred old numbers have been
    given to another pack since."""
    current = {p[2] for p in packs if p[2]}
    owners: dict[str, set[str]] = {}
    for p in packs:
        if p[2] and p[3]:
            for old in p[3].split(","):
                if old not in current:
                    owners.setdefault(old, set()).add(p[2])
    return {o: next(iter(v)) for o, v in owners.items() if len(v) == 1}, sum(len(v) > 1 for v in owners.values())


def read_shortages(path: Path, day: dt.date, vnr_map: dict[str, str]) -> tuple[list[tuple], int]:
    """Snapshot rows, with a row filed under an old number moved to the pack's current VNR. If the file also lists
    the pack under its current VNR, that row wins and the old-number row stays as filed."""
    reader = csv.DictReader(io.StringIO(path.read_bytes().decode("utf-8-sig")), delimiter=";")
    missing = [c for c in SHORTAGE_COLUMNS if c not in (reader.fieldnames or ())]
    if missing:
        raise Refused(f"{path} lacks the columns {', '.join(missing)}")
    rows = [(day, r["VNR"].strip(), r["Voimassa"].strip() == "K", d(r["SaatavuushairioAlkupaiva"]),
             d(r["SaatavuushairioLoppupaiva"]), d(r["Ilmoituspaiva"]), d(r["Muokkauspaiva"]),
             r["Yritys"].strip() or None) for r in reader]
    taken = {r[1] for r in rows}
    out, remapped = [], 0
    for r in rows:
        vnr = vnr_map.get(r[1])
        if vnr and vnr not in taken:
            taken.add(vnr)
            r = r[:1] + (vnr,) + r[2:]
            remapped += 1
        out.append(r)
    return out, remapped


def check_register(cur, version, packs: list[tuple], accept_drop: bool) -> None:
    if not version or not version[0] or not version[1]:
        raise Refused("the register has no Versiotiedot (run date and batch)")
    with_vnr = sum(1 for p in packs if p[2])
    if not with_vnr:
        raise Refused(f"the register has {len(packs)} packs and none with a VNR")
    if accept_drop:
        return
    last = cur.execute("select batch, packs from register_version order by loaded_at desc limit 1").fetchone()
    if last and len(packs) < MIN_REGISTER_SHARE * last[1]:
        raise Refused(f"the register has {len(packs)} packs, batch {last[0]} had {last[1]} "
                      f"(floor {MIN_REGISTER_SHARE:.0%})")
    held = cur.execute("select count(vnr) from pack").fetchone()[0]
    if with_vnr < MIN_REGISTER_SHARE * held:
        raise Refused(f"the register has {with_vnr} packs with a VNR, the database holds {held} "
                      f"(floor {MIN_REGISTER_SHARE:.0%})")


def check_shortages(cur, day: dt.date, rows: list[tuple], accept_drop: bool) -> dt.date | None:
    """Returns the previous snapshot date. Every active VNR missing from today's file is written as 'resolved', so a
    short file would end shortages that are still on."""
    if not rows:
        raise Refused("the shortage file has a header and no rows")
    prev = cur.execute("""select snapshot_date, count(*), count(*) filter (where active) from shortage_snapshot
                          where snapshot_date = (select max(snapshot_date) from shortage_snapshot where snapshot_date < %s)
                          group by 1""", (day,)).fetchone()
    if prev is None:
        return None
    active = sum(r[2] for r in rows)
    if not accept_drop and (len(rows) < MIN_SHORTAGE_SHARE * prev[1] or active < MIN_SHORTAGE_SHARE * prev[2]):
        raise Refused(f"the shortage file has {len(rows)} rows ({active} active), the snapshot of {prev[0]} had "
                      f"{prev[1]} ({prev[2]} active); floor {MIN_SHORTAGE_SHARE:.0%}")
    return prev[0]


def load_register(cur, version, subs, comps, ings, prods, packs) -> None:
    bulk_upsert(cur, "substance", "id,name_en,cas", "id", subs)
    bulk_upsert(cur, "composition", "id", "id", comps, update=False)
    cur.execute("delete from composition_ingredient where composition_id = any(%s)", ([c[0] for c in comps],))
    bulk_upsert(cur, "composition_ingredient", "composition_id,ord,substance_id,amount,unit,strength_text",
                "composition_id,ord", ings)
    bulk_upsert(cur, "product", PRODUCT_COLS, "id", prods)
    # A VNR can move between packs across versions: clear VNRs before re-assigning them.
    cur.execute("update pack set vnr = null where vnr is not null")
    bulk_upsert(cur, "pack", PACK_COLS, "product_id,pack_no", packs)
    cur.execute("""insert into register_version (run_date, batch, products, packs) values (%s,%s,%s,%s)
                   on conflict (run_date, batch) do update set loaded_at = now(), products = excluded.products,
                   packs = excluded.packs""", (version[0], version[1], len(prods), len(packs)))


def load_shortages(cur, day: dt.date, rows: list[tuple], vnr_map: dict[str, str], prev: dt.date | None) -> int:
    cur.execute("delete from shortage_snapshot where snapshot_date = %s", (day,))
    with cur.copy("copy shortage_snapshot (snapshot_date,vnr,active,start_date,end_date,notified_date,"
                  "modified_date,company) from stdin") as cp:
        for r in rows:
            cp.write_row(r)
    # Every snapshot row is also an observation of the announced return date.
    cur.execute("""insert into end_date_observation (vnr, product_id, observed_at, start_date, end_date, source, source_url)
                   select s.vnr, p.product_id, s.snapshot_date::timestamptz, s.start_date, s.end_date, 'fimea_file', %s
                   from shortage_snapshot s left join pack p on p.vnr = s.vnr
                   where s.snapshot_date = %s
                   on conflict do nothing""", (BASE + "Saatavuushairiot.txt", day))
    if not prev:
        return 0
    # Earlier snapshots were stored with the old numbers as filed. Read them through today's map, or the first run
    # with the map would log 'resolved' for the old number and 'new' for the current one of the same shortage.
    cur.execute("create temp table _vnr_map (old text primary key, vnr text not null) on commit drop")
    with cur.copy("copy _vnr_map (old, vnr) from stdin") as cp:
        for item in vnr_map.items():
            cp.write_row(item)
    cur.execute("""
      with a0 as (select coalesce(m.vnr, s.vnr) vnr, s.active, s.start_date, s.end_date, m.vnr is not null mapped
                  from shortage_snapshot s
                  left join _vnr_map m on m.old = s.vnr and not exists (
                    select 1 from shortage_snapshot t where t.snapshot_date = s.snapshot_date and t.vnr = m.vnr)
                  where s.snapshot_date = %(prev)s),
           a as (select distinct on (vnr) * from a0 order by vnr, mapped),
           b as (select * from shortage_snapshot where snapshot_date = %(day)s),
                   ch as (
                     select b.vnr, 'new' kind, null::date o, b.start_date n from b left join a using (vnr) where a.vnr is null and b.active
                     union all select b.vnr, 'end_moved_later', a.end_date, b.end_date from a join b using (vnr) where b.end_date > a.end_date
                     union all select b.vnr, 'end_moved_earlier', a.end_date, b.end_date from a join b using (vnr) where b.end_date < a.end_date
                     union all select b.vnr, 'start_changed', a.start_date, b.start_date from a join b using (vnr) where b.start_date is distinct from a.start_date
                     union all select b.vnr, 'resolved', a.end_date, b.end_date from a join b using (vnr) where a.active and not b.active
                     union all select a.vnr, 'resolved', a.end_date, null from a left join b using (vnr) where b.vnr is null and a.active
                     union all select b.vnr, 'reopened', a.end_date, b.end_date from a join b using (vnr) where not a.active and b.active)
              insert into shortage_change (seen_on, vnr, kind, old_value, new_value)
              select %(day)s, vnr, kind, o, n from ch on conflict do nothing""", {"prev": prev, "day": day})
    return cur.rowcount


def ingest(conn, folder: Path, day: dt.date, accept_drop: bool = False) -> dict:
    """Both files are parsed and checked before the first write; register and shortages commit together."""
    version, subs, comps, ings, prods, packs = parse_register(folder / "Perusrekisteri.xml")
    packs = keep_one_per_vnr(packs)
    vnr_map, ambiguous = old_vnr_map(packs)
    rows, remapped = read_shortages(folder / "Saatavuushairiot.txt", day, vnr_map)
    with conn.cursor() as cur:
        check_register(cur, version, packs, accept_drop)
        prev = check_shortages(cur, day, rows, accept_drop)
        load_register(cur, version, subs, comps, ings, prods, packs)
        changes = load_shortages(cur, day, rows, vnr_map, prev)
    conn.commit()
    sh = {"rows": len(rows), "active": sum(r[2] for r in rows), "previous_snapshot": str(prev), "changes": changes,
          "old_vnr_rows": remapped, "old_vnr_ambiguous": ambiguous}
    # Outside the load transaction: a failed refresh leaves today's data in place for the next run to refresh.
    conn.execute("refresh materialized view concurrently pack_index")
    log(conn, "fimea", f"Register {version[1]} loaded: {len(prods)} products, {len(packs)} packs; "
                       f"{sh['active']} active shortages, {sh['changes']} changes since {sh['previous_snapshot']}",
        {"version": version, "substances": len(subs), **sh})
    conn.commit()
    return {"version": version, "substances": len(subs), "products": len(prods), "packs": len(packs), "shortages": sh}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--skip-download", action="store_true", help="use the newest local copy")
    ap.add_argument("--accept-drop", action="store_true",
                    help="load a file with far fewer rows or packs than the last load (after a person has checked it)")
    args = ap.parse_args()
    folder = latest_local() if args.skip_download else download(dt.date.today())
    day = dt.date.fromisoformat(folder.name)
    try:
        with connect() as conn:
            res = ingest(conn, folder, day, args.accept_drop)
    except Refused as e:
        sys.exit(f"ERROR Fimea load refused, nothing written: {e}. Files: {folder}")
    print("register", res["version"], "substances", res["substances"], "products", res["products"],
          "packs", res["packs"])
    print("shortages", res["shortages"])


if __name__ == "__main__":
    main()
