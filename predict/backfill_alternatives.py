"""Recover the alternatives block as it stood at capture time (t0).

Our first collection stored only the shortage lines. Keenable's stored copy has
since been replaced by our own live fetch, but its *search index* still holds
the May 2026 text. For each page we search for it with `acquired_before`, check
that the snippet shows exactly the same shortage lines as our stored excerpt
(same version), and save its alternatives block to data/alternatives_t0.jsonl.

Usage:  python -m predict.backfill_alternatives
"""
from __future__ import annotations

import json
import os
import sys

from . import keenable
from .collect import DATA, SNAPSHOTS
from .pf_parse import excerpt, norm, parse_page

ALTERNATIVES = os.path.join(DATA, "alternatives_t0.jsonl")


def main(before: str = "2026-08-01") -> None:
    done: set[str] = set()
    if os.path.exists(ALTERNATIVES):
        done = {json.loads(l)["url"] for l in open(ALTERNATIVES, encoding="utf-8") if l.strip()}
    recs = [json.loads(l) for l in open(SNAPSHOTS, encoding="utf-8") if l.strip()]
    found = 0
    with open(ALTERNATIVES, "a", encoding="utf-8") as fh:
        for rec in recs:
            url = rec["url"]
            stored = parse_page(rec["stored"]["content"])
            if url in done or not stored["lines"]:
                continue
            if stored["alt_interchangeable"] is not None:
                text = rec["stored"]["content"]  # already has the block
            else:
                try:
                    res = keenable.search(stored["lines"][0].product + " saatavuushäiriö",
                                          site="pharmacafennica.fi", acquired_before=before,
                                          max_results=10, snippet_max_length=10000)
                except RuntimeError as e:
                    print("search failed:", url, e, file=sys.stderr)
                    continue
                hit = next((r for r in res if r["url"].split("?")[0] == url), None)
                if not hit:
                    continue
                snip = parse_page(hit["snippet"])
                same = {norm(l.quote) for l in snip["lines"]} == {norm(l.quote) for l in stored["lines"]}
                if not same or snip["alt_interchangeable"] is None:
                    continue
                text = excerpt(hit["snippet"])
            p = parse_page(text)
            fh.write(json.dumps({"url": url, "alt_interchangeable": p["alt_interchangeable"],
                                 "alt_same_substance": p["alt_same_substance"],
                                 "text": text}, ensure_ascii=False) + "\n")
            found += 1
    print(f"alternatives recovered for {found} more pages -> {ALTERNATIVES}", file=sys.stderr)


if __name__ == "__main__":
    main()
