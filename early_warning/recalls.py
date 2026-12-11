"""Recall monitor: Swissmedic's batch recalls of human medicines, one row per recalled product.

Source: https://www.swissmedic.ch/de/product-safety/medicines-market-surveillance/batch-recalls-human-medicines
One HTML page per recall notice ("Chargenrückruf – <product>"), each with a table (product, authorisation
number, active substance, authorisation holder, batches), a short text that names the recall level
("bis auf Stufe Detailhandel") and the reason, and the publication date.

Permission (docs/DECISIONS.md, 6 Dec 2026): Swissmedic's terms of use forbid automated queries and
storage without express permission. Yanik reports a verbal go-ahead from Swissmedic staff on
6 Dec 2026 for these recall pages only, written confirmation requested. So this module keeps a small
footprint:

  - at most one pass a day; a day that already has a copy is left alone;
  - it reads robots.txt, the sitemaps robots.txt itself names (its "Sitemap:" line points to an
    index whose German part lists every recall page) and only those recall pages it has not stored
    before, one request every few seconds;
  - robots.txt is read with wildcards ("Disallow: /.*", "/*/sitemap"), which Python's robotparser
    ignores; a recall page it disallows stops the pass. The sitemap files are read because
    robots.txt declares them for crawlers, although "/*/sitemap" read with wildcards also matches
    /de/sitemap.xml (see docs/DECISIONS.md);
  - never the /.rest/ JSON endpoint the list page uses (robots.txt disallows /.*);
  - a plain User-Agent naming the project, no person;
  - it stops (`Stop`) on any non-200 answer, on a robots.txt that disallows a recall page, and on a
    page that looks like a block or holds no recall content.

Raw pages stay in data/ch/recalls/raw/<day>/ (gitignored). The parsed table keeps only the fields we
need, each row with its source URL and "Swissmedic" as source.

Run: .venv/Scripts/python -m early_warning.recalls                  # fetch today's pass, then parse
     .venv/Scripts/python -m early_warning.recalls --offline        # parse the stored copies only
     .venv/Scripts/python -m early_warning.recalls --data <dir>     # another data folder
"""
from __future__ import annotations

import argparse
import datetime as dt
import html
import re
import sys
import time
import urllib.error
import urllib.request
from html.parser import HTMLParser
from pathlib import Path

import pandas as pd

from early_warning import substances, swissmedic_ogd

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data" / "ch" / "recalls"
OGD_ZIP = ROOT / "data" / "ch" / "early_warning" / "raw" / "swissmedic_ogd.zip"

BASE = "https://www.swissmedic.ch"
LIST_PATH = "/de/product-safety/medicines-market-surveillance/batch-recalls-human-medicines"
LIST_URL = BASE + LIST_PATH
ROBOTS = BASE + "/robots.txt"
UA = "shortcast-ch recall monitor (research project; at most one pass a day)"
PAUSE = 3.0  # seconds between requests
SOURCE = "Swissmedic"
TERMS = "https://www.swissmedic.ch/de/impressum/terms-and-conditions"

LEVELS = {"grosshandel": "wholesale", "detailhandel": "retail", "patient": "patient", "patienten": "patient"}
BLOCK = re.compile(r"access denied|zugriff verweigert|too many requests|captcha|forbidden|request rejected", re.I)
COLUMNS = ["recall_id", "published", "product", "auth_no", "substance_text", "holder", "batches", "n_batches",
           "level", "reason", "title", "url", "source", "copy_date"]


class Stop(RuntimeError):
    """Something on the site said no: stop the pass and report, do not retry."""


# ---------------------------------------------------------------- parse

class _Page(HTMLParser):
    """Collects the h1, the first <time>, the first table's cells and the rich-text paragraphs."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.h1 = ""
        self.time = ""
        self.rows: list[list[str]] = []
        self.paras: list[str] = []
        self._in = {"h1": False, "cell": False, "p": False}
        self._tables = 0
        self._table_depth = 0
        self._rich = 0
        self._buf: list[str] = []

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "h1":
            self._in["h1"], self._buf = True, []
        elif tag == "time" and not self.time:
            self.time = a.get("datetime", "")
        elif tag == "table":
            self._tables += 1
            self._table_depth += 1
        elif tag == "tr" and self._tables == 1 and self._table_depth:
            self.rows.append([])
        elif tag in ("td", "th") and self._tables == 1 and self._table_depth:
            self._in["cell"], self._buf = True, []
        elif tag == "br" and (self._in["cell"] or self._in["p"]):
            self._buf.append("\n")
        elif tag == "section" and "rich-text-block" in (a.get("class") or ""):
            self._rich += 1
        elif tag == "p" and self._rich:
            self._in["p"], self._buf = True, []

    def handle_endtag(self, tag):
        if tag == "h1" and self._in["h1"]:
            self.h1, self._in["h1"] = _clean("".join(self._buf)), False
        elif tag == "table" and self._table_depth:
            self._table_depth -= 1
        elif tag in ("td", "th") and self._in["cell"]:
            self.rows[-1].append(_clean("".join(self._buf), keep_lines=True))
            self._in["cell"] = False
        elif tag == "p" and self._in["p"]:
            self.paras.append(_clean("".join(self._buf)))
            self._in["p"] = False
        elif tag == "section" and self._rich:
            self._rich -= 1

    def handle_data(self, data):
        if any(self._in.values()):
            self._buf.append(data)


def _clean(s: str, keep_lines: bool = False) -> str:
    s = html.unescape(s).replace("\xa0", " ")
    if keep_lines:
        return "\n".join(re.sub(r"\s+", " ", x).strip() for x in s.split("\n") if x.strip())
    return re.sub(r"\s+", " ", s).strip()


def split_batches(cell: str) -> list[str]:
    """'4400869, 4400443 und 4401766' -> three batches. Commas, semicolons, line breaks, 'und'/'et'/'and'."""
    parts = re.split(r"\s*(?:,|;|\n|\bund\b|\bet\b|\band\b|\be\b)\s*", cell)
    return [p.strip(" .") for p in parts if p.strip(" .")]


def _label(cell: str) -> str:
    c = cell.lower()
    for key, name in (("präparat", "product"), ("zulassungsnummer", "auth_no"), ("wirkstoff", "substance_text"),
                      ("zulassungsinhaberin", "holder"), ("charge", "batches")):
        if key in c:
            return name
    return ""


def level_of(text: str) -> str:
    m = re.search(r"auf\s+(?:die\s+)?Stufe\s+(\w+)", text, re.I)
    return LEVELS.get(m.group(1).lower(), "") if m else ""


def reason_of(paras: list[str]) -> str:
    """The sentences after the one that announces the recall, up to the 'Firmenschreiben' line: verbatim."""
    text = " ".join(p for p in paras if not re.match(r"Der Rückruf erfolgt mittels", p))
    sents = re.split(r"(?<=[.!?])\s+(?=[A-ZÄÖÜ])", text)
    i = next((k for k, s in enumerate(sents) if re.search(r"vom Markt zurück|zurückgerufen", s)), None)
    rest = sents[i + 1:] if i is not None else []
    if not rest and i is not None:  # reason in the same sentence ("…, da …" / "aufgrund …")
        m = re.search(r"((?:aufgrund|wegen|da)\b.*)", sents[i])
        rest = [m.group(1)] if m else []
    quote = " ".join(rest).strip()
    return quote if len(quote) <= 400 else quote[:399].rsplit(" ", 1)[0] + " …"


def parse(page: str, url: str, copy_date: str = "") -> list[dict]:
    """One dict per recalled product on a notice page. Raises ValueError if the page cannot be read."""
    p = _Page()
    p.feed(page)
    rows = [r for r in p.rows if r]
    if not rows or _label(rows[0][0]) != "product":
        raise ValueError("no recall table (first row is not 'Präparat')")
    products = rows[0][1:]
    if not products:
        raise ValueError("recall table has no product column")
    fields = {}
    for r in rows[1:]:
        name = _label(r[0])
        if name:
            fields[name] = r[1:] + [""] * (len(products) - len(r[1:]))
    if "batches" not in fields:
        raise ValueError("recall table has no batch row")
    try:
        published = dt.datetime.strptime(p.time, "%d.%m.%Y").date().isoformat()
    except ValueError:
        raise ValueError(f"no publication date (<time datetime=…> is {p.time!r})") from None
    text = " ".join(p.paras)
    level = level_of(text)
    if not level:
        raise ValueError("no recall level ('bis auf Stufe …') in the text")
    reason = reason_of(p.paras)
    rid = url.rstrip("/").rsplit("/", 1)[-1].removesuffix(".html")
    out = []
    for k, prod in enumerate(products):
        batches = split_batches(fields["batches"][k])
        auths = re.findall(r"\b\d{5}\b", fields.get("auth_no", [""] * len(products))[k])
        out.append({
            "recall_id": rid, "published": published, "product": prod.replace("\n", " "),
            "auth_no": ";".join(auths), "substance_text": fields.get("substance_text", [""] * len(products))[k],
            "holder": fields.get("holder", [""] * len(products))[k], "batches": ";".join(batches),
            "n_batches": len(batches), "level": level, "reason": reason, "title": p.h1, "url": url,
            "source": SOURCE, "copy_date": copy_date,
        })
    return out


# ---------------------------------------------------------------- map to substances

def register_atc(ogd_zip: Path = OGD_ZIP) -> dict[str, set[str]]:
    """Authorisation number -> ATC codes of its authorised packs (empty set: in the register without an
    ATC code), from the opendata.swiss register."""
    packs = swissmedic_ogd.tables(ogd_zip, with_substances=False)["packs"]
    out: dict[str, set[str]] = {}
    for a, c in zip(packs["Zulassungs-nummer"].str.strip().str.zfill(5), packs["ATC-Code"].fillna("").str.strip()):
        out.setdefault(a, set())
        if c:
            out[a].add(c.upper())
    return out


def map_substances(rec: pd.DataFrame, reg: dict[str, set[str]], notifiable: set[str]) -> pd.DataFrame:
    """Add atc (ATC-5 codes, ';'), atc_level and notifiable. atc_level is '5', 'group only' (ATC above
    level 5), 'no ATC' (in the register without a code), 'not in register' (no authorised pack today,
    e.g. withdrawn) or 'no auth number' (the notice gives none)."""
    rec = rec.copy()
    atc, lvl = [], []
    for a in rec["auth_no"].fillna(""):
        codes = set().union(*(reg.get(x, set()) for x in a.split(";") if x)) if a else set()
        five = sorted(c for c in codes if len(c) == 7)
        atc.append(";".join(five))
        known = any(x in reg for x in a.split(";") if x)
        lvl.append("5" if five else "group only" if codes else "no ATC" if known
                   else "not in register" if a else "no auth number")
    rec["atc"], rec["atc_level"] = atc, lvl
    rec["notifiable"] = [any(c in notifiable for c in s.split(";") if c) for s in rec["atc"]]
    return rec


# ---------------------------------------------------------------- fetch

def _get(url: str) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "de"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            if r.status != 200:
                raise Stop(f"{url}: HTTP {r.status}")
            return r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        raise Stop(f"{url}: HTTP {e.code}") from None
    except urllib.error.URLError as e:
        raise Stop(f"{url}: {e.reason}") from None


class Robots:
    """robots.txt rules for user-agent * with Google's semantics: '*' and '$', longest match wins,
    Allow wins a tie. Sitemap lines are kept."""

    def __init__(self, text: str):
        self.rules: list[tuple[bool, str]] = []
        self.sitemaps: list[str] = []
        agents, in_rules, mine = [], False, False
        for raw in text.splitlines():
            line = raw.split("#", 1)[0].strip()
            if ":" not in line:
                continue
            key, val = (x.strip() for x in line.split(":", 1))
            key = key.lower()
            if key == "sitemap":
                self.sitemaps.append(val)
            elif key == "user-agent":
                if in_rules:
                    agents, in_rules = [], False
                agents.append(val)
                mine = "*" in agents
            elif key in ("allow", "disallow"):
                in_rules = True
                if mine and val:
                    self.rules.append((key == "allow", val))

    @staticmethod
    def _match(rule: str, path: str) -> bool:
        pat = re.escape(rule).replace(r"\*", ".*")
        if pat.endswith(r"\$"):
            pat = pat[:-2] + "$"
        return re.match(pat, path) is not None

    def allowed(self, url: str) -> bool:
        path = re.sub(r"^https?://[^/]+", "", url) or "/"
        hits = [(len(r), allow) for allow, r in self.rules if self._match(r, path)]
        if not hits:
            return True
        best = max(h[0] for h in hits)
        return any(allow for n, allow in hits if n == best)


def sitemap_locs(xml: str) -> list[str]:
    return re.findall(r"<loc>\s*([^<\s]+)\s*</loc>", xml)


def recall_urls(sitemap: str) -> list[str]:
    locs = sitemap_locs(sitemap)
    out = [u for u in locs if u.startswith(LIST_URL + "/") and not u.rstrip("/").lower().endswith("/archiv")]
    return sorted({u.removesuffix(".html") for u in out})


def check_page(page: str, url: str) -> None:
    if BLOCK.search(page[:5000]) and "Chargenrückruf" not in page:
        raise Stop(f"{url}: the answer looks like a block page")


def stored_pages(data: Path) -> dict[str, Path]:
    """Newest stored copy of each recall page, over all day folders."""
    out: dict[str, Path] = {}
    for day in sorted((data / "raw").glob("????-??-??")):
        for f in (day / "pages").glob("*.html"):
            out[f.stem] = f
    return out


def fetch(data: Path = DATA, today: dt.date | None = None, get=_get, pause: float = PAUSE) -> dict:
    """Today's pass. Leaves an existing copy for the day alone. Returns what it did."""
    day = (today or dt.date.today()).isoformat()
    folder = data / "raw" / day
    if (folder / "sitemap.xml").exists():
        return {"day": day, "skipped": True, "new": 0}
    have = stored_pages(data)

    robots_txt = get(ROBOTS)
    rb = Robots(robots_txt)
    if not rb.allowed(LIST_URL + ".html"):
        raise Stop("robots.txt now disallows the recall pages")
    index = [u for u in rb.sitemaps if u.startswith(BASE)]
    if not index:
        raise Stop("robots.txt names no sitemap any more: check by hand")
    time.sleep(pause)
    index_xml = get(index[0])
    german = [u for u in sitemap_locs(index_xml) if u.startswith(BASE + "/de/") and u.endswith(".xml")]
    if not german:
        raise Stop("the sitemap index names no German sitemap: the site changed, check by hand")
    time.sleep(pause)
    sitemap = get(german[0])
    urls = recall_urls(sitemap)
    if not urls:
        raise Stop("the sitemap lists no recall pages: the site changed, check by hand")
    new = [u for u in urls if u.rsplit("/", 1)[-1] not in have]
    for u in new:
        if not rb.allowed(u + ".html"):
            raise Stop(f"robots.txt disallows {u}")
    pages = {}
    for u in new:
        time.sleep(pause)
        page = get(u + ".html")
        check_page(page, u)
        pages[u.rsplit("/", 1)[-1]] = page
    # write only after the whole pass worked, so a stopped pass leaves no half day behind
    (folder / "pages").mkdir(parents=True, exist_ok=True)
    for slug, page in pages.items():
        (folder / "pages" / f"{slug}.html").write_text(page, encoding="utf-8")
    (folder / "robots.txt").write_text(robots_txt, encoding="utf-8")
    (folder / "sitemap.xml").write_text(sitemap, encoding="utf-8")
    return {"day": day, "skipped": False, "listed": len(urls), "new": len(new)}


# ---------------------------------------------------------------- build

def build(data: Path = DATA) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Parse every stored page. Returns (recalls, unreadable): nothing is dropped silently."""
    rows, bad = [], []
    for slug, f in sorted(stored_pages(data).items()):
        url = f"{LIST_URL}/{slug}"
        try:
            rows += parse(f.read_text(encoding="utf-8"), url, f.parent.parent.name)
        except ValueError as e:
            bad.append({"recall_id": slug, "url": url, "copy_date": f.parent.parent.name, "problem": str(e)})
    rec = pd.DataFrame(rows, columns=COLUMNS)
    return rec.sort_values(["published", "recall_id"]).reset_index(drop=True), pd.DataFrame(
        bad, columns=["recall_id", "url", "copy_date", "problem"])


def notifiable_units() -> set[str]:
    return {u["atc"] for u in substances.load()}


def summary(rec: pd.DataFrame) -> str:
    notices = rec.drop_duplicates("recall_id")
    lines = [f"{len(notices)} recall notices, {len(rec)} recalled products, "
             f"{notices.published.min()} to {notices.published.max()}", "", "Notices per month:"]
    for m, n in notices.groupby(notices.published.str[:7]).size().items():
        lines.append(f"  {m}  {n}")
    lines.append("Levels: " + ", ".join(f"{k} {v}" for k, v in notices.level.value_counts().items()))
    mapped = rec.atc_level.eq("5")
    lines += ["",
              f"Products mapped to a substance (ATC-5): {mapped.sum()} of {len(rec)}",
              "  not mapped: " + (", ".join(f"{r.product} ({r.atc_level})" for r in rec[~mapped].itertuples()) or "none"),
              f"Products of a notifiable substance: {rec.notifiable.sum()} of {len(rec)} "
              f"({rec[rec.notifiable].recall_id.nunique()} notices)"]
    for r in rec[rec.notifiable].itertuples():
        lines.append(f"  {r.published}  {r.atc}  {r.product}")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--offline", action="store_true", help="parse stored copies, fetch nothing")
    ap.add_argument("--data", type=Path, default=DATA, help="folder for raw copies and recalls.csv")
    a = ap.parse_args(argv)
    t0 = time.time()
    if not a.offline:
        try:
            r = fetch(a.data)
        except Stop as e:
            print(f"STOPPED: {e}\nNothing was written for today. Report this before running again.")
            return 2
        print("fetch:", r)
    rec, bad = build(a.data)
    if rec.empty and bad.empty:
        print(f"no stored recall pages under {a.data / 'raw'}")
        return 1
    rec = map_substances(rec, register_atc(), notifiable_units())
    rec.to_csv(a.data / "recalls.csv", index=False)
    bad.to_csv(a.data / "recalls_unreadable.csv", index=False)
    print(summary(rec))
    print(f"\nUnreadable notices: {len(bad)}")
    for r in bad.itertuples():
        print(f"  {r.recall_id}: {r.problem}")
    print(f"\nWrote {a.data / 'recalls.csv'} ({time.time() - t0:.1f} s)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
