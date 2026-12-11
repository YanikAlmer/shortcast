"""The corpus: official Swiss documents, listed in rag/corpus.csv and kept as raw copies outside git.

    python -m rag.corpus fetch            # download what is missing, check every sha256, fill in new rows
    python -m rag.corpus verify           # no network: every raw copy is there and matches its sha256
    python -m rag.corpus fedlex           # ask Fedlex which consolidation of each act is in force today

The manifest is the record: id, family (the same document across languages), language, kind, title, publisher,
URL, the document's own date, the day we fetched it, sha256, size, the terms that apply (README, "Sources and
terms") and a note. Raw copies go to data/ch/rag/raw/<id>.<ext> in the main checkout (gitignored).

Footprint: one request per document, 2 seconds apart, a User-Agent that says what this is, no retries, no
crawling: only URLs written in the manifest are requested. A file that is already there is not requested again.
Hosts are limited to ALLOWED_HOSTS; drugshortage.ch and swissmedic.ch are refused outright.
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import hashlib
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from rag.paths import MANIFEST, raw_dir

USER_AGENT = "shortcast-ch rules corpus (research project; one pass)"
PAUSE_SECONDS = 2.0
ALLOWED_HOSTS = ("fedlex.admin.ch", "fedlex.data.admin.ch", "bag.admin.ch", "bwl.admin.ch")
REFUSED_HOSTS = ("drugshortage.ch", "swissmedic.ch")
FIELDS = ["id", "family", "lang", "kind", "title", "publisher", "url", "doc_date", "fetched", "sha256", "bytes",
          "terms", "note"]
EXT = {"fedlex_html": "html", "page_html": "html", "pdf": "pdf"}
SPARQL = "https://fedlex.data.admin.ch/sparqlendpoint"


def _under(host: str, domains) -> bool:
    return any(host == d or host.endswith("." + d) for d in domains)


def allowed(url: str) -> bool:
    host = (urllib.parse.urlparse(url).hostname or "").lower()
    return not _under(host, REFUSED_HOSTS) and _under(host, ALLOWED_HOSTS)


def read_manifest(path: Path = MANIFEST) -> list[dict]:
    with path.open(encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def write_manifest(rows: list[dict], path: Path = MANIFEST) -> None:
    with path.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS, lineterminator="\n")
        w.writeheader()
        w.writerows(rows)


def raw_path(row: dict) -> Path:
    return raw_dir() / f"{row['id']}.{EXT[row['kind']]}"


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def download(url: str, timeout: float = 90) -> bytes:
    if not allowed(url):
        raise ValueError(f"host not allowed: {url}")
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept-Language": "de"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def fetch(rows: list[dict], today: str | None = None, get=download, pause: float = PAUSE_SECONDS) -> dict:
    """Download every document without a raw copy. A new row gets its sha256, size and fetch date; a row that
    has a sha256 must match it (a mismatch means the source changed: reported, the copy is not written)."""
    today = today or dt.date.today().isoformat()
    raw_dir().mkdir(parents=True, exist_ok=True)
    out = {"present": 0, "downloaded": 0, "changed": [], "failed": []}
    first = True
    for row in rows:
        p = raw_path(row)
        if p.exists():
            out["present"] += 1
            continue
        if not first:
            time.sleep(pause)
        first = False
        try:
            data = get(row["url"])
        except (urllib.error.URLError, ValueError, TimeoutError, OSError) as e:
            out["failed"].append(f"{row['id']}: {e}")
            continue
        digest = sha256(data)
        if row.get("sha256") and row["sha256"] != digest:
            out["changed"].append(row["id"])
            continue
        p.write_bytes(data)
        row.update(sha256=digest, bytes=str(len(data)), fetched=row.get("fetched") or today)
        out["downloaded"] += 1
    return out


def verify(rows: list[dict]) -> dict:
    out = {"ok": 0, "missing": [], "mismatch": []}
    for row in rows:
        p = raw_path(row)
        if not p.exists():
            out["missing"].append(row["id"])
        elif sha256(p.read_bytes()) != row["sha256"]:
            out["mismatch"].append(row["id"])
        else:
            out["ok"] += 1
    return out


# ---------------------------------------------------------------- Fedlex: which consolidation is in force

FEDLEX_QUERY = """PREFIX jolux: <http://data.legilux.public.lu/resource/ontology/jolux#>
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
SELECT ?act ?date ?lang ?url WHERE {
  VALUES ?act { %s }
  ?cons jolux:isMemberOf ?act ; jolux:dateApplicability ?date ; jolux:isRealizedBy ?expr .
  FILTER(?date <= "%s"^^xsd:date)
  FILTER NOT EXISTS { ?c2 jolux:isMemberOf ?act ; jolux:dateApplicability ?d2 .
                      FILTER(?d2 > ?date && ?d2 <= "%s"^^xsd:date) }
  ?expr jolux:language ?l ; jolux:isEmbodiedBy ?m .
  ?m jolux:userFormat <https://fedlex.data.admin.ch/vocabulary/user-format/html> ; jolux:isExemplifiedBy ?url .
  BIND(LCASE(SUBSTR(STR(?l), STRLEN(STR(?l))-2)) AS ?lang)
}"""
LANG3 = {"deu": "de", "fra": "fr", "ita": "it"}


def fedlex_current(elis: list[str], day: str) -> dict[tuple[str, str], tuple[str, str]]:
    """{(eli, lang): (date in force, html url)} for the consolidation of each act in force on `day`, from
    Fedlex's public SPARQL endpoint (the documented interface for re-users)."""
    acts = " ".join(f"<https://fedlex.data.admin.ch/{e}>" for e in elis)
    body = urllib.parse.urlencode({"query": FEDLEX_QUERY % (acts, day, day)}).encode()
    req = urllib.request.Request(SPARQL, data=body, headers={"User-Agent": USER_AGENT,
                                                             "Accept": "application/sparql-results+json"})
    with urllib.request.urlopen(req, timeout=90) as r:
        rows = json.loads(r.read())["results"]["bindings"]
    out = {}
    for b in rows:
        lang = LANG3.get(b["lang"]["value"])
        if lang:
            eli = b["act"]["value"].removeprefix("https://fedlex.data.admin.ch/")
            out[(eli, lang)] = (b["date"]["value"], b["url"]["value"])
    return out


def eli_of(row: dict) -> str | None:
    """'eli/cc/1995/1328_1328_1328' from a Fedlex row's note ('eli=...')."""
    for part in (row.get("note") or "").split(";"):
        if part.strip().startswith("eli="):
            return part.strip()[4:]
    return None


def fedlex_check(rows: list[dict], day: str | None = None) -> list[str]:
    """Lines saying, for each Fedlex row, whether its consolidation is the one in force on `day`."""
    day = day or dt.date.today().isoformat()
    fed = [r for r in rows if r["kind"] == "fedlex_html" and eli_of(r)]
    cur = fedlex_current(sorted({eli_of(r) for r in fed}), day)
    lines = []
    for r in fed:
        date, url = cur.get((eli_of(r), r["lang"]), ("?", "?"))
        state = "current" if r["doc_date"] == date and r["url"] == url else f"OUTDATED: in force {date} {url}"
        lines.append(f"{r['id']}: {r['doc_date']} {state}")
    return lines


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("command", choices=["fetch", "verify", "fedlex"])
    args = ap.parse_args()
    rows = read_manifest()
    if args.command == "fetch":
        res = fetch(rows)
        write_manifest(rows)
        print(f"{res['present']} already there, {res['downloaded']} downloaded")
        for k in ("changed", "failed"):
            for line in res[k]:
                print(f"  {k}: {line}")
        sys.exit(1 if res["changed"] or res["failed"] else 0)
    if args.command == "verify":
        res = verify(rows)
        print(f"{res['ok']} of {len(rows)} raw copies match the manifest")
        for k in ("missing", "mismatch"):
            for i in res[k]:
                print(f"  {k}: {i}")
        sys.exit(1 if res["missing"] or res["mismatch"] else 0)
    for line in fedlex_check(rows):
        print(line)


if __name__ == "__main__":
    main()
