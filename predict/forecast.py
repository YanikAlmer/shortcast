"""Forecast how long a shortage will last, for one Pharmaca Fennica product page.

    python -m predict.forecast https://pharmacafennica.fi/spc/2955617
    python -m predict.forecast --file page.md      (offline, from saved page text)

Reads the page live through Keenable, parses each short package and returns
the Forecast contract (see estimator.Forecast) as JSON.
"""
from __future__ import annotations

import argparse
import json
from datetime import date

from .estimator import SlipEstimator
from .labels import load_labels
from .model import SlipModel, describe, features
from .pf_parse import parse_page


def forecast_page(text: str, source_url: str | None = None, today: date | None = None,
                  estimator: SlipEstimator | None = None, model: SlipModel | None = None) -> list[dict]:
    labels = None if (estimator and model) else load_labels()
    est = estimator or SlipEstimator(labels)
    mdl = model or SlipModel(labels)
    today = today or date.today()
    page = parse_page(text)
    out = []
    for ln in page["lines"]:
        x = features(product=ln.product, start=ln.start, official_end=ln.end, when=today,
                     n_short_on_page=len(page["lines"]),
                     alt_interchangeable=page["alt_interchangeable"],
                     alt_same_substance=page["alt_same_substance"],
                     company_logodds=mdl._company_logodds(page["company"]))
        p, contrib = mdl.predict_features(x)
        f = est.predict(product=ln.product, package=ln.package, official_end=ln.end,
                        company=page["company"], brand=page["brand"], today=today, start=ln.start,
                        source_url=source_url, model_p=p, drivers=describe(contrib))
        out.append(f.to_dict() | {"start": ln.start, "quote": ln.quote})
    return out


def forecast_url(url: str, today: date | None = None) -> list[dict]:
    from . import keenable
    res = keenable.fetch([url], max_age_hours=0, max_chars=200_000)  # contact block sits at the end of long monographs
    if not res or not res[0].get("content"):
        raise RuntimeError(f"could not read {url}: {res}")
    return forecast_page(res[0]["content"], source_url=url, today=today)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("url", nargs="?")
    ap.add_argument("--file")
    ap.add_argument("--today")
    a = ap.parse_args()
    today = date.fromisoformat(a.today) if a.today else None
    if a.file:
        with open(a.file, encoding="utf-8") as fh:
            out = forecast_page(fh.read(), today=today)
    else:
        out = forecast_url(a.url, today=today)
    print(json.dumps(out, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
