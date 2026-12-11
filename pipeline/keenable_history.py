"""Return-date history for every product on Fimea's shortage list, read through Keenable.

For each short product we find its Pharmaca Fennica page (Keenable search, site-restricted), then record every
announced shortage period we can see, with the time it was seen:
  - the search snippet of Keenable's stored copy (dated by acquired_at)         → source keenable_stored
  - every Time Machine version of the page (dated by the version timestamp)     → source keenable_timemachine
  - a live read today                                                          → source keenable_live
These observations are the labels for the slip forecast: did the announced end date move later?

The page lists packs as "- 300 mg 100 fol 07.10.2025 - 15.02.2027", so dates are parsed with code, not an LLM.
Run: .venv/bin/python pipeline/keenable_history.py [--limit 400] [--versions 12]
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import datetime as dt
import re

from db import connect, log
from keenable import Keenable, KeenableError

# A shortage line: "- 300 mg 100 fol 07.10.2025 - 15.02.2027" or "*   500 mg 5 x 500 mg 08.06.2026 - 25.01.2027".
LINE = re.compile(r"^\s*[-*•]\s+(?P<desc>.+?)\s+(?P<start>\d{2}\.\d{2}\.\d{4})\s*-\s*(?P<end>\d{2}\.\d{2}\.\d{4})", re.M)
STRENGTH = re.compile(r"^(?P<strength>[\d.,]+\s*(?:[a-zµ%]+(?:/[\d.,]*\s*[a-zµ]+)?)?)\s+(?P<size>.+)$", re.I)


def fi_date(s: str) -> dt.date:
    d, m, y = s.split(".")
    return dt.date(int(y), int(m), int(d))


# Time Machine copies are flattened: "...kalvopäällysteinen 25 mg28 fol27.04.2026 - 30.06.2026 Saatavilla ...".
FLAT = re.compile(r"(?P<strength>\d[\d,.]*\s*[a-zµ%]+(?:[-a-zäö]*)?(?:/\s*[\d,.]*\s*[a-zµ]+)?)\s*"
                  r"(?P<size>\d[\d,.]*(?:\s*x\s*[\d,.]+\s*[a-zµ]+)?(?:\s*[a-zäö]+)?)\s*"
                  r"(?P<start>\d{2}\.\d{2}\.\d{4})\s*-\s*(?P<end>\d{2}\.\d{2}\.\d{4})", re.I)


def parse_flat(text: str) -> list[dict]:
    i = text.find("Ei saatavilla")
    if i < 0:
        return []
    j = text.find(" Saatavilla", i + 13)
    block = text[i:j if j > 0 else i + 3000]
    return [{"strength": re.sub(r"\s+", " ", m["strength"]).lower(), "size": re.sub(r"\s+", " ", m["size"]).lower(),
             "start": fi_date(m["start"]), "end": fi_date(m["end"]), "quote": m.group(0).strip()}
            for m in FLAT.finditer(block)]


def parse(text: str) -> list[dict]:
    """Shortage lines from the 'Ei saatavilla' (not available) block, bulleted (live) or flattened (Time Machine)."""
    if not LINE.search(text):
        return parse_flat(text)
    out = []
    for m in LINE.finditer(text):
        desc = re.sub(r"\s+", " ", m["desc"]).strip().lower()
        sm = STRENGTH.match(desc)
        out.append({"strength": sm["strength"] if sm else desc, "size": sm["size"] if sm else "",
                    "start": fi_date(m["start"]), "end": fi_date(m["end"]), "quote": m.group(0).strip()})
    return out


def num(s: str | None) -> str:
    return re.sub(r"[^\d.]", "", (s or "").replace(",", "."))


def match_vnr(line: dict, packs: list[tuple]) -> str | None:
    """packs: (vnr, strength, size_text). Match on numeric strength and pack size, start date breaks ties."""
    def first_num(s: str) -> str:
        m = re.search(r"\d+(?:[.,]\d+)?", s or "")
        return m.group(0).replace(",", ".").rstrip("0").rstrip(".") if m else ""

    def all_nums(s: str) -> list[str]:
        return [x.replace(",", ".").rstrip("0").rstrip(".") for x in re.findall(r"\d+(?:[.,]\d+)?", s or "")]

    # Strength and pack size must both match; no fallbacks (a wrong pack is worse than no observation).
    by_strength = [p for p in packs if first_num(p[1]) and first_num(p[1]) == first_num(line["strength"])]
    want = all_nums(line["size"])
    if not want:
        return None
    cands = {p[0] for p in by_strength if all_nums(p[2]) and all_nums(p[2]) == want[:len(all_nums(p[2]))]}
    return cands.pop() if len(cands) == 1 else None


def match_any(line: dict, packs: list[tuple]) -> set[str]:
    """Every pack a line could refer to (ambiguous lines keep all candidates out of the 'available' set)."""
    return {p[0] for p in packs if match_vnr(line, [p]) == p[0]}


def short_products(conn, limit: int) -> list[tuple]:
    return conn.execute("""
      select upper(name) || '|' || coalesce(form,''), name, form,
             array_agg(array[vnr, coalesce(strength,''), coalesce(size_text,'')])
      from pack_index pi where human and exists (
        select 1 from pack_index s join shortage_current c on c.vnr = s.vnr and c.active
        where s.human and upper(s.name) = upper(pi.name) and coalesce(s.form,'') = coalesce(pi.form,''))
      group by 1, 2, 3 order by 1 limit %s""", (limit,)).fetchall()


def find_page(k: Keenable, conn, key: str, name: str, form: str) -> tuple[str | None, list[dict]]:
    row = conn.execute("select url from source_page where product_key = %s", (key,)).fetchone()
    res = k.search(f"{name} {form} Pharmaca Fennica valmisteyhteenveto saatavuushäiriö", site="pharmacafennica.fi",
                   max_results=5, snippet_max_length=4000)
    hits = [r for r in res if "/spc/" in r["url"] and r.get("title", "").upper().startswith(f"{name.upper()} {form.upper()}")]
    if row:
        hits = [h for h in hits if h["url"] == row[0]] or [{"url": row[0], "snippet": "", "acquired_at": None}]
    return (hits[0]["url"] if hits else None), hits


def complete(text: str) -> bool:
    """The page's availability block is present (a following 'Saatavilla' section or a closing heading)."""
    return "saatavuus" in text.lower() and ("Saatavilla" in text.replace("Ei saatavilla", ""))


def observations(k: Keenable, url: str, hit: dict, n_versions: int) -> list[tuple[str, dt.datetime, list[dict], bool]]:
    obs = []
    if hit.get("snippet") and hit.get("acquired_at"):
        obs.append(("keenable_stored", dt.datetime.fromisoformat(hit["acquired_at"].replace("Z", "+00:00")), parse(hit["snippet"]), False))
    try:
        # One version per day, newest n_versions; each read returns the copy captured at that moment.
        for ts in k.versions(url, collapse="day")[-n_versions:]:
            res = k.tm_fetch([url], as_of=ts, max_chars=20000)
            if res and res[0].get("status") == "ok" and res[0].get("content"):
                at = res[0].get("acquired_at") or ts
                obs.append(("keenable_timemachine", dt.datetime.fromisoformat(at.replace("Z", "+00:00")), parse(res[0]["content"]), complete(res[0]["content"])))
    except KeenableError as e:
        if e.status not in (403, 404):
            raise
    live = k.fetch([url], max_age_hours=0, max_chars=20000)
    if live and live[0].get("content"):
        obs.append(("keenable_live", dt.datetime.now(dt.timezone.utc), parse(live[0]["content"]), complete(live[0]["content"])))
    return obs


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=400)
    ap.add_argument("--versions", type=int, default=12)
    args = ap.parse_args()
    k = Keenable(session_id="shortcast-history")
    stats = {"products": 0, "pages": 0, "observations": 0, "unmatched_lines": 0, "time_machine": "unknown"}
    with connect() as conn:
        prods = short_products(conn, args.limit)

        def work(p):
            key, name, form, packs = p
            url, hits = find_page(k, conn, key, name, form or "")
            if not url:
                return p, None, []
            return p, url, observations(k, url, next((h for h in hits if h["url"] == url), {}), args.versions)

        with cf.ThreadPoolExecutor(4) as pool:
            for (key, name, form, packs), url, obs in pool.map(work, prods):
                stats["products"] += 1
                if not url:
                    continue
                stats["pages"] += 1
                conn.execute("insert into source_page (product_key, url, title) values (%s,%s,%s) on conflict (product_key) "
                             "do update set url = excluded.url, found_at = now()", (key, url, f"{name} {form}"))
                packs = [tuple(x) for x in packs]
                for source, at, lines, full in obs:
                    if source == "keenable_timemachine":
                        stats["time_machine"] = "enabled"
                    for line in lines:
                        vnr = match_vnr(line, packs)
                        if not vnr:
                            stats["unmatched_lines"] += 1
                            continue
                        conn.execute("""insert into end_date_observation (vnr, product_id, observed_at, start_date, end_date, source, source_url, quote)
                                        select %s, product_id, %s, %s, %s, %s, %s, %s from pack where vnr = %s
                                        on conflict do nothing""",
                                     (vnr, at, line["start"], line["end"], source, url, line["quote"], vnr))
                        stats["observations"] += 1
                    if full:
                        # Page read in full: every pack not listed as unavailable was available at that moment.
                        listed = {v for v in (match_any(line, packs) for line in lines) for v in v}
                        for vnr, *_ in packs:
                            if vnr not in listed:
                                conn.execute("""insert into end_date_observation (vnr, product_id, observed_at, source, source_url, quote)
                                                select %s, product_id, %s, %s, %s, 'not listed as unavailable' from pack where vnr = %s
                                                on conflict do nothing""", (vnr, at, source, url, vnr))
                                stats["available"] = stats.get("available", 0) + 1
                conn.commit()
        log(conn, "keenable", f"Return-date history: {stats['observations']} observations from {stats['pages']} pages "
                              f"({k.calls} Keenable calls, Time Machine {stats['time_machine']})", stats)
    print(stats, "calls", k.calls)


if __name__ == "__main__":
    main()
