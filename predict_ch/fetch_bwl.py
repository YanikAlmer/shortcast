"""Download BWL's supply-disruption reports for vital human medicines from LINDAS, and keep them.

Source: the federal reporting office for vital human medicines (Meldestelle, BWL / FONES).
The cube https://health.ld.admin.ch/fones/supply-disruptions holds one observation per
report per day since 12 Jun 2026 (`validFrom`), open and closed. BWL's public dashboard
on bwl.admin.ch (a visualize.admin.ch chart) reads the same cube.

Closed reports stay in the cube for about a week and then drop out with all their
observations, so the cube alone forgets. This module never forgets:

  data/ch/bwl/daily/<date>/supply_disruptions.csv.gz, products.csv.gz
      each day's download exactly as the endpoint returned it
  data/ch/bwl/supply_disruptions.csv
      the running copy: every observation ever downloaded, keyed by its `obs` URI, with two
      added columns `first_fetched` and `last_fetched` (the download days it was seen in).
      An observation that leaves the cube stays, with its `last_fetched` frozen. Days the
      cube never had (a gap) stay missing; nothing is filled in.
  data/ch/bwl/products.csv
      report id -> product name (German, French), merged the same way

A second run on a day that already has its daily copy downloads nothing and changes nothing.
The backtests on record read data/ch/bwl/frozen-2026-12-06/ instead (predict_ch/bwl_data.py).

Run:  .venv/Scripts/python -m predict_ch.fetch_bwl            (make ch-fetch-daily)
      .venv/Scripts/python -m predict_ch.fetch_bwl --rebuild  rebuild the running copy from the
                                                              frozen copy plus every daily copy
      add --data <dir> to use another checkout's data/ (from a worktree: the main checkout's)
"""
from __future__ import annotations

import csv
import datetime as dt
import gzip
import io
import sys
import urllib.parse
import urllib.request
from pathlib import Path

from predict_ch.bwl_data import FROZEN_NAME, FROZEN_ON, live_dir

ENDPOINT = "https://lindas.admin.ch/query"
CUBE = "https://health.ld.admin.ch/fones/supply-disruptions"
OUT = live_dir()
UA = {"User-Agent": "shortcast predict_ch.fetch_bwl (daily copy of the BWL cube)"}
SEEN = ["first_fetched", "last_fetched"]

OBSERVATIONS = f"""
PREFIX cube: <https://cube.link/>
PREFIX schema: <http://schema.org/>
PREFIX d: <{CUBE}/dimension/>
SELECT ?obs ?validFrom ?status ?product ?atc ?gtin ?pub ?start ?expected ?updated ?remark ?count WHERE {{
  <{CUBE}> cube:observationSet/cube:observation ?obs .
  OPTIONAL {{ ?obs schema:validFrom ?validFrom }}
  OPTIONAL {{ ?obs d:status ?status }}
  OPTIONAL {{ ?obs d:product-name ?product }}
  OPTIONAL {{ ?obs d:atc-code ?atc }}
  OPTIONAL {{ ?obs d:gtin ?gtin }}
  OPTIONAL {{ ?obs d:publication-date ?pub }}
  OPTIONAL {{ ?obs d:start-date ?start }}
  OPTIONAL {{ ?obs d:expected-end-disruption ?expected }}
  OPTIONAL {{ ?obs d:last-updated ?updated }}
  OPTIONAL {{ ?obs d:handlungsempfehlung ?remark }}
  OPTIONAL {{ ?obs d:count ?count }}
}}"""

PRODUCTS = f"""
PREFIX schema: <http://schema.org/>
PREFIX d: <{CUBE}/dimension/>
SELECT DISTINCT ?product ?lang ?name WHERE {{
  ?obs d:product-name ?product .
  ?product schema:name ?name .
  BIND(LANG(?name) AS ?lang)
}}"""


def sparql_csv(query: str) -> str:
    body = urllib.parse.urlencode({"query": query}).encode()
    req = urllib.request.Request(ENDPOINT, data=body, headers={"Accept": "text/csv", **UA})
    with urllib.request.urlopen(req, timeout=300) as r:
        return r.read().decode("utf-8")


# ───────────────────────── pure parts (tested) ─────────────────────────

def parse(text: str) -> list[dict]:
    return list(csv.DictReader(io.StringIO(text)))


def products(text: str) -> dict[str, dict[str, str]]:
    """SPARQL product names -> {rid: {"name_de", "name_fr"}}."""
    names: dict[str, dict[str, str]] = {}
    for r in parse(text):
        rid = r["product"].rsplit("/", 1)[-1]
        names.setdefault(rid, {})["name_" + (r["lang"] or "de")] = r["name"]
    return names


def merge(seen: list[dict], snapshot: list[dict], day: str) -> tuple[list[dict], dict]:
    """Merge one day's download into the running copy. Never drops a row of `seen`.

    A row of `seen` without `first_fetched` (the 6 Dec 2026 download, which had no such columns) is
    taken as fetched on its newest `validFrom`. An observation in the snapshot that we already hold
    takes the snapshot's values and `last_fetched = day`; a new one is added with both days = day.
    """
    by: dict[str, dict] = {}
    for r in seen:
        r = dict(r)
        if not r.get("first_fetched"):
            r["first_fetched"] = r["last_fetched"] = (r.get("validFrom") or "")[:10]
        by[r["obs"]] = r
    stats = {"held_before": len(by), "in_download": len(snapshot), "new": 0, "changed": 0, "refreshed": 0}
    for s in snapshot:
        old = by.get(s["obs"])
        if old is None:
            by[s["obs"]] = {**s, "first_fetched": day, "last_fetched": day}
            stats["new"] += 1
            continue
        if any((old.get(k) or "") != (v or "") for k, v in s.items()):
            stats["changed"] += 1
        by[s["obs"]] = {**old, **s, "first_fetched": min(old["first_fetched"], day),
                        "last_fetched": max(old["last_fetched"], day)}
        stats["refreshed"] += 1
    in_download = {s["obs"] for s in snapshot}
    stats["kept_not_in_download"] = sum(1 for k in by if k not in in_download)
    stats["held_after"] = len(by)
    out = sorted(by.values(), key=lambda r: (r.get("validFrom") or "", r["obs"]))
    return out, stats


def merge_products(seen: dict[str, dict[str, str]], new: dict[str, dict[str, str]]) -> dict[str, dict[str, str]]:
    """Union of report names; a name present in the new download wins, a missing one is kept."""
    out = {rid: dict(n) for rid, n in seen.items()}
    for rid, n in new.items():
        out.setdefault(rid, {}).update({k: v for k, v in n.items() if v})
    return out


def columns(rows: list[dict]) -> list[str]:
    cols: list[str] = []
    for r in rows:
        for k in r:
            if k not in cols and k not in SEEN:
                cols.append(k)
    return cols + SEEN


# ───────────────────────── files ─────────────────────────

def _read_csv(path: Path) -> list[dict]:
    if not path.exists():
        return []
    opener = gzip.open if path.suffix == ".gz" else open
    with opener(path, "rt", encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def _read_products(path: Path) -> dict[str, dict[str, str]]:
    return {r["rid"]: {"name_de": r.get("name_de", ""), "name_fr": r.get("name_fr", "")} for r in _read_csv(path)}


def _write_atomic(path: Path, write) -> None:
    tmp = path.with_name(path.name + ".part")
    with open(tmp, "w", newline="", encoding="utf-8") as f:
        write(f)
    tmp.replace(path)


def write_running(out: Path, rows: list[dict], names: dict[str, dict[str, str]]) -> None:
    cols = columns(rows)

    def obs(f):
        w = csv.DictWriter(f, fieldnames=cols, extrasaction="ignore", lineterminator="\n")
        w.writeheader()
        w.writerows({c: r.get(c, "") for c in cols} for r in rows)

    def prod(f):
        w = csv.writer(f, lineterminator="\n")
        w.writerow(["rid", "name_de", "name_fr"])
        for rid, n in sorted(names.items()):
            w.writerow([rid, n.get("name_de", ""), n.get("name_fr", "")])

    _write_atomic(out / "supply_disruptions.csv", obs)
    _write_atomic(out / "products.csv", prod)


def save_daily(out: Path, day: str, obs_text: str, prod_text: str) -> Path:
    d = out / "daily" / day
    d.mkdir(parents=True, exist_ok=True)
    for name, text in (("supply_disruptions.csv.gz", obs_text), ("products.csv.gz", prod_text)):
        tmp = d / (name + ".part")
        with gzip.open(tmp, "wt", encoding="utf-8", newline="") as f:
            f.write(text)
        tmp.replace(d / name)
    (d / "COMPLETE").write_text(dt.datetime.now().isoformat(timespec="seconds") + "\n", encoding="utf-8")
    return d


def daily_days(out: Path) -> list[str]:
    root = out / "daily"
    return sorted(p.name for p in root.iterdir() if (p / "COMPLETE").exists()) if root.exists() else []


def merge_day(out: Path, day: str) -> dict:
    """Merge the saved daily copy of `day` into the running copy in `out`."""
    d = out / "daily" / day
    rows, stats = merge(_read_csv(out / "supply_disruptions.csv"), _read_csv(d / "supply_disruptions.csv.gz"), day)
    names = merge_products(_read_products(out / "products.csv"),
                           products(gzip.open(d / "products.csv.gz", "rt", encoding="utf-8").read()))
    write_running(out, rows, names)
    stats["products"] = len(names)
    return stats


def rebuild(out: Path) -> dict:
    """Running copy = frozen 6 Dec 2026 copy, then every daily copy in date order."""
    frozen = out / FROZEN_NAME
    rows, _ = merge(_read_csv(frozen / "supply_disruptions.csv"), [], FROZEN_ON)
    write_running(out, rows, _read_products(frozen / "products.csv"))
    stats = {}
    for day in daily_days(out):
        stats = merge_day(out, day)
    return stats


def summary(out: Path) -> str:
    """Counts only: rows, reports and download days (no report-level content is printed)."""
    rows = _read_csv(out / "supply_disruptions.csv")
    days = sorted({r["validFrom"][:10] for r in rows if r.get("validFrom")})
    reports = {r["product"].rsplit("/", 1)[-1] for r in rows}
    return (f"running copy: {len(rows)} observations, {len(reports)} reports, {len(days)} days with data "
            f"{days[0] if days else '-'} .. {days[-1] if days else '-'}")


def main(argv: list[str] | None = None, out: Path = OUT, today: str | None = None, fetch=sparql_csv) -> int:
    argv = sys.argv[1:] if argv is None else argv
    if "--data" in argv:                       # another checkout's data/, e.g. the main one from a worktree
        out = live_dir(Path(argv[argv.index("--data") + 1]))
    out.mkdir(parents=True, exist_ok=True)
    if "--rebuild" in argv:
        print(rebuild(out))
        print(summary(out))
        return 0
    day = today or dt.date.today().isoformat()
    if (out / "daily" / day / "COMPLETE").exists():
        print(f"daily copy for {day} exists already; nothing downloaded, nothing changed")
        return 0
    obs_text = fetch(OBSERVATIONS)
    snap = parse(obs_text)
    if not snap:
        print("no observations returned; nothing saved", file=sys.stderr)
        return 1
    prod_text = fetch(PRODUCTS)
    save_daily(out, day, obs_text, prod_text)
    stats = merge_day(out, day)
    per_day = {}
    for r in snap:
        per_day[r["validFrom"][:10]] = per_day.get(r["validFrom"][:10], 0) + 1
    print(f"{day}: downloaded {len(snap)} observations over {len(per_day)} days "
          f"({min(per_day)} .. {max(per_day)}), {len(obs_text.encode()) / 1e6:.1f} MB")
    print({k: v for k, v in stats.items()})
    print(summary(out))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
