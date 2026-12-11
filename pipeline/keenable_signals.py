"""SENSE: collect dated external shortage signals with Keenable, extract them with Claude, link them to Finnish products.

Two inputs:
  search   For each active substance sold in Finland (most at-risk first), search regulators and news for supply
           problems published since --since. Dated results feed the forecast's as-of features, so the backtest
           only sees signals published before each cutoff.
  monitors Results from our Keenable Monitors (manufacturing problems, discontinuations, export bans).

Run: .venv/bin/python pipeline/keenable_signals.py --limit 300 [--since 2026-01-01] [--monitors-only]
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import datetime as dt
from collections import defaultdict

from psycopg.types.json import Jsonb

from db import connect, log
from extract import MODEL, base_name, extract
from keenable import Keenable, KeenableError

REGULATORS = ["ema.europa.eu", "ansm.sante.fr", "bfarm.de", "hpra.ie", "lakemedelsverket.se", "dkma.dk",
              "legemiddelverket.no", "fimea.fi", "aifa.gov.it", "aemps.gob.es", "cbg-meb.nl", "fda.gov", "gov.uk"]


def substance_index(conn) -> dict[str, list[int]]:
    idx: dict[str, list[int]] = defaultdict(list)
    for sid, name in conn.execute("select id, name_en from substance"):
        idx[base_name(name)].append(sid)
    return idx


def targets(conn, limit: int) -> list[str]:
    """Base substance names for on-market human packs, most exposed first: currently short, then highest onset risk."""
    rows = conn.execute("""
      with f as (select vnr, probability from forecast where run_id = (select max(id) from model_run where kind='onset')),
      p as (select pi.substance_names, pi.shortage_active, coalesce(f.probability,0) prob
            from pack_index pi left join f using (vnr)
            where pi.human and pi.on_market and cardinality(pi.substance_ids) = 1)
      select substance_names, bool_or(coalesce(shortage_active,false)) short, max(prob) prob, count(*) n
      from p group by 1 order by short desc, prob desc, n desc""").fetchall()
    seen, out = set(), []
    for name, *_ in rows:
        b = base_name(name)
        if b not in seen:
            seen.add(b)
            out.append(b)
    return out[:limit]


def count_ungrounded(events: list[dict], into: dict[str, int]) -> None:
    """Adds up, per field, what extract() cleared because the passage around the quote did not carry it (ARC-125)."""
    for e in events:
        for field in e.get("ungrounded") or {}:
            into[field] += 1


def store(conn, events: list[dict], idx: dict[str, list[int]], via: str, monitor_id: str | None = None) -> int:
    # The events come from extract(): a date, product or company that its passage does not carry is already None
    # here, and the model's value is only in `raw` (under "ungrounded").
    n = 0
    for e in events:
        sids = idx.get(base_name(e["substance"]), [])
        row = conn.execute("""
          insert into signal (dedupe_key, kind, country, substance_text, substance_id, company, product_text, cause_quote,
                              expected_end, published_at, source_url, source_domain, official, via, monitor_id, extracted_by, raw)
          values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
          on conflict (dedupe_key) do nothing returning id""",
            (e["dedupe_key"], e["kind"], e["country"], e["substance"], sids[0] if sids else None, e["company"],
             e["product"], e["cause_quote"], e["expected_end"], e["published_at"], e["url"], e["domain"], e["official"],
             via, monitor_id, MODEL, Jsonb(e))).fetchone()
        if not row:
            continue
        n += 1
        if sids:
            # Link to every Finnish product with exactly this substance; stronger if the company matches too.
            conn.execute("""
              insert into signal_product (signal_id, product_id, match_on, score)
              select %(sig)s, pi.product_id,
                     case when %(co)s::text is not null and pi.mah ilike '%%' || split_part(%(co)s::text, ' ', 1) || '%%'
                          then 'substance+company' else 'substance' end,
                     case when %(co)s::text is not null and pi.mah ilike '%%' || split_part(%(co)s::text, ' ', 1) || '%%'
                          then 1.0 else 0.6 end
              from pack_index pi where pi.substance_ids && %(sids)s::int[] and cardinality(pi.substance_ids) = 1
              group by pi.product_id, pi.mah
              on conflict do nothing""", {"sig": row[0], "co": e["company"], "sids": sids})
        if e["kind"] == "regulator_rule" and e["official"]:
            conn.execute("""insert into regulator_rule (country, substance_id, substance_text, rule_text, valid_from, valid_to,
                            source_url, official) values (%s,%s,%s,%s,%s,%s,%s,true) on conflict do nothing""",
                         (e["country"] or "?", sids[0] if sids else None, e["substance"], e["cause_quote"],
                          e["rule_valid_from"], e["rule_valid_to"], e["url"]))
    return n


def search_substance(k: Keenable, name: str, since: str, as_of: list[str]) -> list[dict]:
    q = f"{name} medicine shortage, supply disruption, manufacturing problem or discontinuation"
    items = []
    for params in ({"published_after": since},
                   {"published_after": since, "query_override": f"{name} shortage " + " OR ".join(f"site:{d}" for d in REGULATORS)}):
        query = params.pop("query_override", q)
        try:
            res = k.search(query, max_results=15, snippet_max_length=700,
                           objective="find dated evidence that this medicine is or will be in short supply in any country", **params)
        except KeenableError as err:
            if err.status == 402:
                raise
            continue
        items += [{"url": r["url"], "title": r.get("title"), "text": r.get("snippet") or "",
                   "published_at": r.get("published_at")} for r in res]
    # Time Machine: the web as it was at each backtest cutoff, so as-of features can't see the future.
    for ts in as_of:
        try:
            res = k.tm_search(f"{name} medicine shortage or supply problem", as_of=ts, max_results=10, snippet_max_length=700,
                              published_after=(dt.datetime.fromisoformat(ts.replace("Z", "+00:00")) - dt.timedelta(days=120)).strftime("%Y-%m-%dT%H:%M:%SZ"))
        except KeenableError as err:
            if err.status == 402:
                raise
            continue
        items += [{"url": r["url"], "title": r.get("title"), "text": r.get("snippet") or "",
                   "published_at": r.get("published_at"), "via": "timemachine"} for r in res]
    uniq: dict[str, dict] = {}
    for i in items:
        if i["text"] and i["url"] not in uniq:  # live results first, so a page seen live keeps via=search
            uniq[i["url"]] = i
    return list(uniq.values())


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=200)
    ap.add_argument("--since", default="2026-01-01")
    ap.add_argument("--monitors-only", action="store_true")
    ap.add_argument("--cutoffs", default="42,84", help="Time Machine search as of today minus these days (backtest cutoffs); empty to skip")
    args = ap.parse_args()
    k = Keenable()
    with connect() as conn:
        idx = substance_index(conn)
        total, rejected, ungrounded = 0, defaultdict(int), defaultdict(int)

        # 1. Monitors
        for m in k.monitors():
            cursor = None
            while True:
                page = k.monitor_results(m["id"], cursor)
                results = page.get("data", [])
                items = [{"url": r.get("url"), "title": r.get("title"),
                          "text": ((r.get("summary") or "") + "\n" + (r.get("text") or "")[:3000]).strip(),
                          "published_at": r.get("published_at")} for r in results if r.get("url")]
                for i in range(0, len(items), 15):
                    ev, rj = extract(items[i:i + 15])
                    count_ungrounded(ev, ungrounded)
                    total += store(conn, ev, idx, "monitor", m["id"])
                    for a, b in rj.items():
                        rejected[a] += b
                conn.commit()
                cursor = page.get("next_cursor")
                if not page.get("has_more") or not cursor or not results:
                    break

        # 2. Per-substance search, 5 in parallel (Keenable allows 10 rps; Claude runs alongside)
        if not args.monitors_only:
            names = targets(conn, args.limit)
            today = dt.datetime.now(dt.timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
            as_of = [(today - dt.timedelta(days=int(d))).strftime("%Y-%m-%dT%H:%M:%SZ") for d in args.cutoffs.split(",") if d.strip()]

            tm_urls: dict[str, set[str]] = {}

            def work(name):
                items = search_substance(k, name, args.since, as_of)
                tm_urls[name] = {i["url"] for i in items if i.get("via") == "timemachine"}
                return name, extract(items, hint=name) if items else ([], {})

            with cf.ThreadPoolExecutor(5) as pool:
                for i, (name, (ev, rj)) in enumerate(pool.map(work, names)):
                    tm = {u for u in (tm_urls.get(name) or ())}
                    count_ungrounded(ev, ungrounded)
                    total += store(conn, [e for e in ev if e["url"] not in tm], idx, "search")
                    total += store(conn, [e for e in ev if e["url"] in tm], idx, "timemachine")
                    for a, b in rj.items():
                        rejected[a] += b
                    conn.commit()
                    if i % 20 == 0:
                        print(f"{i}/{len(names)} {name}: {len(ev)} events, total {total}", flush=True)

        log(conn, "keenable", f"Collected {total} new signals ({k.calls} Keenable calls); rejected {dict(rejected)}; "
                              f"fields not in the passage {dict(ungrounded)}",
            {"new_signals": total, "keenable_calls": k.calls, "rejected": dict(rejected), "ungrounded": dict(ungrounded)})
    print("new signals", total, "keenable calls", k.calls, "rejected", dict(rejected), "ungrounded", dict(ungrounded))


if __name__ == "__main__":
    main()
