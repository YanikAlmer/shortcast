"""Demand surge: publish the illness forecast that drives each pharmacy's sell-out dates.

    python pipeline/forecast_surge.py                 # Keenable fetch of THL (live) -> backtest -> model_run + illness_forecast
    python pipeline/forecast_surge.py --dry-run       # same, print instead of writing to the database
    python pipeline/forecast_surge.py --thl pipeline/fixtures/thl_weekly.csv --dry-run   # offline
    python pipeline/forecast_surge.py --source bag --dry-run             # Switzerland: BAG download -> backtest at 2 and 4 weeks
    python pipeline/forecast_surge.py --source bag --dry-run --cantons   # also the pooled canton backtest and canton nowcasts

THL publishes weekly lab-confirmed cases as open data (sampo.thl.fi pivot API). We read it with Keenable
fetch (max_age_hours=0, live), refit the walk-forward model in surge_model.py, store the backtest as the
run's metrics, and store one row per pathogen for the whole country plus every county a pharmacy is in.
The app combines the national ratio with the pharmacist's own stock and usage (web/lib/surge.ts).

Switzerland (--source bag): BAG's infectious-disease portal, downloaded and parsed by
experiments/tslm/fetch_idd.py (pinned data version in data/ch/idd/). Flu and COVID are lab-confirmed
cases from mandatory reporting (CH and 26 cantons); RSV is detections in Sentinella samples (CH only).
Swiss runs are dry-run only: writing them needs the app's migration (early-warning plan, task E6).
Every run also prints the backtest at a four-week horizon next to the two-week one.
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import io
import json
import sys
from pathlib import Path

import surge_model as m

HORIZONS = (2, 4)

PATHOGENS = {"Influenza": 877719, "RSV": 877997, "Coronavirus SARS-CoV-2": 877943, "Rhinovirus": 1131307, "Mycoplasma": 878195}
THL_URL = ("https://sampo.thl.fi/pivot/prod/en/ttr/casesweek/fact_ttr_casesweek.csv"
           "?row=yearweek-1240687L&column=nidrreportgroup-" + ".".join(str(s) for s in PATHOGENS.values())
           + "&filter=measure-877837")

# THL wellbeing services counties (hva dimension sids).
COUNTIES = {
    "East Uusimaa": 837181, "Central Uusimaa": 837147, "West Uusimaa": 839479, "Vantaa and Kerava": 838611,
    "Southwest Finland": 838879, "Satakunta": 838312, "Kanta-Häme": 840691, "Pirkanmaa": 838364,
    "Päijät-Häme": 836484, "Kymenlaakso": 838636, "South Karelia": 837587, "South Savo": 838539,
    "North Savo": 841279, "North Karelia": 836414, "Central Finland": 836460, "South Ostrobothnia": 841691,
    "Ostrobothnia": 836916, "Central Ostrobothnia": 838714, "North Ostrobothnia": 836191, "Kainuu": 840852,
    "Lapland": 838893, "City of Helsinki": 839511, "Åland": 840333,
}
CITY_COUNTY = {
    "helsinki": "City of Helsinki", "helsingfors": "City of Helsinki",
    **dict.fromkeys(["espoo", "esbo", "kauniainen", "grankulla", "lohja", "kirkkonummi", "vihti", "siuntio", "inkoo",
                     "raasepori", "hanko", "karkkila"], "West Uusimaa"),
    **dict.fromkeys(["vantaa", "vanda", "kerava"], "Vantaa and Kerava"),
    **dict.fromkeys(["järvenpää", "tuusula", "nurmijärvi", "hyvinkää", "mäntsälä", "pornainen"], "Central Uusimaa"),
    **dict.fromkeys(["porvoo", "borgå", "sipoo", "loviisa"], "East Uusimaa"),
    **dict.fromkeys(["turku", "åbo", "salo", "kaarina", "raisio", "naantali"], "Southwest Finland"),
    **dict.fromkeys(["tampere", "nokia", "ylöjärvi", "kangasala", "lempäälä"], "Pirkanmaa"),
    "oulu": "North Ostrobothnia", "jyväskylä": "Central Finland", "kuopio": "North Savo", "lahti": "Päijät-Häme",
    "pori": "Satakunta", "joensuu": "North Karelia", "lappeenranta": "South Karelia", "vaasa": "Ostrobothnia",
    "kotka": "Kymenlaakso", "kouvola": "Kymenlaakso", "seinäjoki": "South Ostrobothnia", "rovaniemi": "Lapland",
    "hämeenlinna": "Kanta-Häme", "mikkeli": "South Savo", "kajaani": "Kainuu", "kokkola": "Central Ostrobothnia",
    "mariehamn": "Åland", "maarianhamina": "Åland",
}
THL_SOURCE = "https://sampo.thl.fi/pivot/prod/en/ttr/casesweek/fact_ttr_casesweek"


def county_url(county: str) -> str:
    return THL_URL + f"&filter=hva-{COUNTIES[county]}"


def fetch(k, url: str) -> str:
    """Keenable fetch, live. Raises if the CSV came back cut off or empty."""
    res = k.fetch([url], max_age_hours=0, max_chars=2_000_000)
    if not res or not res[0].get("content"):
        raise RuntimeError(f"Keenable returned no content for {url}")
    if res[0].get("truncated"):
        raise RuntimeError(f"Keenable truncated {url}")
    return res[0]["content"]


def check_complete(data: dict, today: dt.date, what: str) -> None:
    """Refuse to publish from a partial file: every pathogen must reach the last complete week."""
    t = m.last_complete_week(today)
    missing = [p for p in m.VALIDATED if t not in data.get(p, {})]
    if missing:
        raise RuntimeError(f"{what}: THL series for {missing} stops before {t}; not publishing")


def file_header(text: str, key: str) -> str | None:
    """'# key: value' lines that surge files carry (source URL, when Keenable fetched it)."""
    for line in text.splitlines():
        if line.startswith(f"# {key}:"):
            return line.split(":", 1)[1].strip()
    return None


# ---------------------------------------------------------------- Switzerland (BAG)

BAG_PATHOGENS = ("flu", "rsv", "covid")   # flu_consult (extrapolated GP consultations) is not scored
BAG_SOURCE = "https://api.idd.bag.admin.ch/api/v1/export/{version}/{export}/csv"
BAG_UNIT = {"flu": "lab-confirmed cases", "covid": "lab-confirmed cases", "rsv": "RSV detections in Sentinella samples"}
# Where the Swiss backtest beat 'no change' at two weeks. RSV did not: BAG only has Sentinella detections,
# a median of 3 per two weeks, so the nowcast holds it at today's level.
BAG_VALIDATED = ("flu", "covid")


def _idd():
    root = Path(__file__).resolve().parent.parent
    if str(root) not in sys.path:
        sys.path.insert(0, str(root))
    from experiments.tslm import fetch_idd
    return fetch_idd


def bag_lines(dest: Path | None = None) -> dict[str, dict[tuple[str, dt.date], str]]:
    """{region: {(pathogen, monday): the export's own CSV line for that week}}, for verbatim quotes (R1)."""
    f = _idd()
    dest = Path(dest or f.IDD_DIR)
    out = {}
    for name, (pathogen, _, keep) in f.EXPORTS.items():
        if pathogen not in BAG_PATHOGENS:
            continue
        text = (dest / f"{name}.csv").read_text(encoding="utf-8")
        lines = text.splitlines()
        for i, row in enumerate(csv.DictReader(io.StringIO(text)), start=1):
            if row.get("georegion") in f.REGIONS and all(row.get(k) == v for k, v in keep.items()):
                monday = f.week_monday(row.get("temporal") or "")
                if monday:
                    out.setdefault(row["georegion"], {})[(pathogen, monday)] = lines[i]
    return out


def bag_source_url(pathogen: str, version: str) -> str:
    f = _idd()
    export = next(n for n, (p, _, _) in f.EXPORTS.items() if p == pathogen)
    return BAG_SOURCE.format(version=version, export=export)


def load_bag(download: bool = True) -> tuple[dict, str]:
    """{region: {pathogen: series}} for flu, RSV and COVID, and the BAG data version."""
    f = _idd()
    version = f.download() if download else f.data_version()
    if version is None:
        raise RuntimeError(f"no BAG data in {f.IDD_DIR}: run without --offline once")
    data = {r: {p: s for p, s in by_p.items() if p in BAG_PATHOGENS} for r, by_p in f.load().items()}
    return {r: d for r, d in data.items() if d}, version


def canton_backtest(data: dict, horizon: int) -> dict:
    """One model pooled over the 26 cantons (flu, COVID), scored per pathogen; RSV has no canton series.
    Also scored on the series whose median in-season two-week count reaches MIN_CASES ('dense')."""
    f = _idd()
    pooled = {f"{c}:{p}": s for c in f.CANTONS for p, s in data.get(c, {}).items() if p in ("flu", "covid")}
    bt = m.backtest(pooled, pathogens=tuple(pooled), horizon=horizon)
    out = {}
    for p in ("flu", "covid"):
        for label, keys in (("all", [k for k in pooled if k.endswith(":" + p)]),
                            ("dense", [k for k in pooled if k.endswith(":" + p) and _median_two(pooled[k]) >= m.MIN_CASES])):
            n = sum(bt["model_by_pathogen"][k]["n"] for k in keys)
            if not n:
                out[f"{p}_{label}"] = {"series": len(keys), "n": 0}
                continue
            mae = lambda which: round(sum(bt[which][k]["mae_log_ratio"] * bt[which][k]["n"] for k in keys) / n, 3)
            out[f"{p}_{label}"] = {"series": len(keys), "n": n, "model": mae("model_by_pathogen"),
                                   "no_change": mae("persistence_by_pathogen")}
    return out


def _median_two(series: m.Series) -> float:
    vals = [m._two(series, t) for t in series if m.in_season(t)]
    vals = sorted(v for v in vals if v is not None)
    return vals[len(vals) // 2] if vals else 0.0


def coverage(data: dict) -> dict:
    """Per national series: weeks, first and last week, unknown weeks, and how many rows the backtest can score."""
    out = {}
    for p, s in data.items():
        known = [d for d, v in s.items() if v is not None]
        scored = [r for r in m.rows({p: s}) if m.usable(r) and r.y is not None and m.in_season(r.t)
                  and m.season_of(r.t) >= 2019]
        out[p] = {"weeks": len(s), "first": f"{min(s):%G-W%V}", "last": f"{max(s):%G-W%V}",
                  "unknown": len(s) - len(known), "scorable_rows": len(scored),
                  "median_two_week_count_in_season": _median_two(s)}
    return out


def run_bag(today: dt.date, download: bool, cantons: bool) -> dict:
    data, version = load_bag(download)
    national = data["CH"]
    check_complete(national, today, "CH")
    metrics = m.backtest(national)
    metrics["by_horizon"] = {h: _horizon_summary(m.backtest(national, horizon=h)) for h in HORIZONS}
    metrics["coverage"] = coverage(national)
    coef = m.fit_now(national, today)
    lines = bag_lines()

    def quote_for(region: str):
        own = lines.get(region, {})
        return lambda p, monday, v: own.get((p, monday), f"{p} {monday:%G-W%V}: not in the export")

    regions = {"CH": m.nowcast(national, today, coef, quote_row=quote_for("CH"), unit=BAG_UNIT, validated_for=BAG_VALIDATED)}
    if cantons:
        metrics["cantons_by_horizon"] = {h: canton_backtest(data, h) for h in HORIZONS}
        f = _idd()
        for c in f.CANTONS:
            if c in data:
                regions[c] = m.nowcast(data[c], today, coef, unit=BAG_UNIT, quote_row=quote_for(c), validated_for=BAG_VALIDATED)
    s = metrics["scores"]
    metrics["headline"] = (f"BAG walk-forward {metrics['seasons']}, flu + RSV + COVID: MAE {s['model']['mae_log_ratio']} vs "
                           f"{s['persistence']['mae_log_ratio']} for 'no change'; caught {s['model']['caught']} of "
                           f"{s['model']['surge_events']} surges at precision {s['model']['precision']}.")
    params = {"coef_growth_seasonal": [round(c, 3) for c in coef], "source": BAG_SOURCE.split("{version}")[0],
              "data_version": version, "source_urls": {p: bag_source_url(p, version) for p in BAG_PATHOGENS},
              "regions": list(regions)}
    return {"as_of": today.isoformat(), "params": params, "metrics": metrics, "illness": regions}


def _horizon_summary(bt: dict) -> dict:
    """Error against 'no change' per pathogen and overall, for one horizon."""
    out = {p: {"n": bt["model_by_pathogen"][p]["n"], "model": bt["model_by_pathogen"][p]["mae_log_ratio"],
               "no_change": bt["persistence_by_pathogen"][p]["mae_log_ratio"],
               "surges": bt["model_by_pathogen"][p]["surge_events"], "caught": bt["model_by_pathogen"][p]["caught"],
               "precision": bt["model_by_pathogen"][p]["precision"]}
           for p in bt["model_by_pathogen"]}
    s = bt["scores"]
    out["all"] = {"n": s["model"]["n"], "model": s["model"]["mae_log_ratio"], "no_change": s["persistence"]["mae_log_ratio"],
                  "seasonal_naive": s["seasonal_naive"]["mae_log_ratio"], "growth_only": s["growth_only"]["mae_log_ratio"],
                  "surges": s["model"]["surge_events"], "caught": s["model"]["caught"], "precision": s["model"]["precision"]}
    return out


# ---------------------------------------------------------------- Finland (THL)

def run(today: dt.date, thl_text: str | None, counties: list[str], dry_run: bool) -> dict:
    fetched_at = dt.datetime.now(dt.timezone.utc)
    if thl_text and file_header(thl_text, "fetched_at"):  # offline file: keep the time Keenable actually read THL
        fetched_at = dt.datetime.fromisoformat(file_header(thl_text, "fetched_at").split(" ")[0])
    k = None
    if thl_text is None:
        from keenable import Keenable
        k = Keenable("shortcast-surge")
        thl_text = fetch(k, THL_URL)
    national = m.parse_thl(thl_text)
    check_complete(national, today, "national")

    metrics = m.backtest(national)
    by_horizon = {h: _horizon_summary(m.backtest(national, horizon=h)) for h in HORIZONS}
    coef = m.fit_now(national, today)
    regions = {"FI": (THL_URL, m.nowcast(national, today, coef))}
    for c in counties:
        if k is None:
            break  # offline run: no county files
        data = m.parse_thl(fetch(k, county_url(c)))
        check_complete(data, today, c)
        regions[c] = (county_url(c), m.nowcast(data, today, coef))  # national model, county counts

    s = metrics["scores"]
    metrics["headline"] = (f"Walk-forward {metrics['seasons']}, flu + RSV + COVID: MAE {s['model']['mae_log_ratio']} vs "
                           f"{s['persistence']['mae_log_ratio']} for 'no change'; caught {s['model']['caught']} of "
                           f"{s['model']['surge_events']} surges at precision {s['model']['precision']}.")
    params = {"coef_growth_seasonal": [round(c, 3) for c in coef], "source": THL_SOURCE,
              "regions": list(regions), "fetched_via": "keenable fetch, max_age_hours=0" if k else f"saved Keenable fetch from {fetched_at.isoformat()}"}
    out = {"as_of": today.isoformat(), "params": params, "metrics": metrics, "by_horizon": by_horizon,
           "illness": {r: rows for r, (_, rows) in regions.items()}}
    if dry_run:
        return out

    from psycopg.types.json import Jsonb
    from db import connect, log
    with connect() as conn:
        run_id = conn.execute("insert into model_run (kind, as_of, params, metrics) values ('surge', %s, %s, %s) returning id",
                              (today, Jsonb(params), Jsonb(metrics))).fetchone()[0]
        with conn.cursor() as cur:
            cur.executemany(
                "insert into illness_forecast (run_id, region, pathogen, validated, last_complete_week, forecast_start, "
                "forecast_end, cases_last_2w, cases_prev_2w, predicted_ratio, ratio_used, surge_alert, summary, source_url, "
                "quote, fetched_at) values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                [(run_id, region, r["pathogen"], r["validated"], r["last_complete_week"], r["forecast_start"], r["forecast_end"],
                  r["cases_last_2w"], r["cases_prev_2w"], r["predicted_ratio"], r["ratio_used"], r["surge_alert"], r["summary"],
                  url, r["quote"], fetched_at)
                 for region, (url, rows) in regions.items() for r in rows])
        fi = {r["pathogen"]: r for r in regions["FI"][1]}
        alerts = [p for p, r in fi.items() if r["surge_alert"]]
        log(conn, "forecast", f"Illness forecast from THL via Keenable: "
            + ", ".join(f"{p} ×{fi[p]['ratio_used']}" + ("" if fi[p]["ratio_used"] == fi[p]["predicted_ratio"] else f" (×{fi[p]['predicted_ratio']} predicted, under 50 cases)")
                        for p in m.VALIDATED if p in fi)
            + (f" (surge alert: {', '.join(alerts)})" if alerts else ""), {"run_id": run_id})
    out["run_id"] = run_id
    return out


def pharmacy_counties() -> list[str]:
    from db import connect
    with connect() as conn:
        cities = [r[0] for r in conn.execute("select distinct lower(trim(city)) from pharmacy where city is not null")]
    return sorted({CITY_COUNTY[c] for c in cities if c in CITY_COUNTY})


def print_horizons(by_horizon: dict) -> None:
    print("  error against 'no change' (mean absolute log ratio, in-season weeks):")
    for h, rows in by_horizon.items():
        for p, r in rows.items():
            extra = f"  seasonal {r['seasonal_naive']}  growth-only {r['growth_only']}" if p == "all" else ""
            print(f"    {h} weeks  {p:<6} n={r['n']:<4} model {r['model']:<6} no change {r['no_change']:<6}"
                  f" surges caught {r['caught']}/{r['surges']}  precision {r['precision']}{extra}")


def main() -> None:
    # The summaries contain '→'. A Windows console or pipe defaults to cp1252, which cannot encode it.
    if (sys.stdout.encoding or "").lower().replace("-", "") != "utf8":
        sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", choices=("thl", "bag"), default="thl", help="thl: Finland (default); bag: Switzerland")
    ap.add_argument("--offline", action="store_true", help="bag: use data/ch/idd/ as it is, no download")
    ap.add_argument("--cantons", action="store_true", help="bag: also the canton backtest and canton nowcasts")
    ap.add_argument("--thl", help="offline: read THL CSV from this file instead of Keenable")
    ap.add_argument("--today", help="YYYY-MM-DD (default: today)")
    ap.add_argument("--county", action="append", default=[], help="extra county to publish (repeatable)")
    ap.add_argument("--dry-run", action="store_true", help="print, don't write to the database")
    a = ap.parse_args()
    today = dt.date.fromisoformat(a.today) if a.today else dt.date.today()
    if a.source == "bag":
        if not a.dry_run:
            ap.error("--source bag runs with --dry-run only: publishing Swiss forecasts needs the app migration (task E6)")
        out = run_bag(today, download=not a.offline, cantons=a.cantons)
        print(out["metrics"]["headline"])
        print_horizons(out["metrics"]["by_horizon"])
        for p, c in out["metrics"]["coverage"].items():
            print(f"  coverage {p:<6} {c}")
        for h, rows in out["metrics"].get("cantons_by_horizon", {}).items():
            for k, r in rows.items():
                print(f"  cantons {h} weeks {k:<12} {r}")
        for region, rows in out["illness"].items():
            for r in rows:
                print(f"  {region:<4}{r['pathogen']:<7} ×{r['predicted_ratio']:<5} used ×{r['ratio_used']:<5}"
                      f"{' ALERT' if r['surge_alert'] else ''}  {r['summary']}")
        print(json.dumps(out["params"]))
        return
    thl = Path(a.thl).read_text(encoding="utf-8") if a.thl else None
    counties = sorted(set(a.county) | (set() if a.dry_run or thl else set(pharmacy_counties())))
    out = run(today, thl, counties, a.dry_run)
    print(out["metrics"]["headline"])
    print_horizons(out["by_horizon"])
    for region, rows in out["illness"].items():
        for r in rows:
            print(f"  {region:<18}{r['pathogen']:<11} ×{r['predicted_ratio']:<5} used ×{r['ratio_used']:<5}"
                  f"{' ALERT' if r['surge_alert'] else ''}  {r['summary']}")
    if a.dry_run:
        print(json.dumps(out["params"]))


if __name__ == "__main__":
    main()
