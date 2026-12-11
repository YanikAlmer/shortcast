"""Publish the slip forecast to Supabase, where the app reads it.

    python -m predict.publish --dry-run   # score and print, write nothing
    python -m predict.publish             # one model_run (kind 'slip') + its forecast rows

Trains on the committed labels (data/labels.jsonl, Keenable stored vs live Pharmaca
Fennica pages), scores every active human-medicine shortage in pack_index (register.py)
and writes the run and all its forecasts in one SQL statement, so the app never sees a
slip run without forecasts. The app shows the newest slip run (max model_run.id).
Rollback: delete from model_run where id = <run id> (forecasts cascade).

Talks to the database through DATABASE_URL when psycopg is installed (make forecast runs it
with the pipeline's .venv), otherwise through the Supabase Management API (stdlib, no driver):
SUPABASE_URL gives the project ref, SUPABASE_ACCESS_TOKEN authorises. All from .env.
Abstained (R8) packs get no row: the app would print their probability anyway.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import urllib.error
import urllib.request
from datetime import date

from . import keenable  # noqa: F401  (loads .env)
from .backtest import run as backtest
from .labels import load_labels
from .model import L2, SlipModel
from .register import ACTIVE_SQL, score


def sql(query: str) -> list[dict]:
    """Run one SQL statement: through DATABASE_URL when psycopg is installed (the pipeline's
    .venv), otherwise through the Management API (stdlib only)."""
    dsn = os.environ.get("DATABASE_URL")
    if dsn:
        try:
            import psycopg
            from psycopg.rows import dict_row
        except ImportError:
            psycopg = None
        if psycopg:
            try:
                conn = psycopg.connect(dsn, row_factory=dict_row, prepare_threshold=None, connect_timeout=15)
            except psycopg.OperationalError as e:  # e.g. the IPv6-only direct host; try the API instead
                if not os.environ.get("SUPABASE_ACCESS_TOKEN"):
                    raise
                print(f"DATABASE_URL unreachable ({type(e).__name__}); using the Management API")
            else:
                with conn:  # commits on success, rolls back on error
                    cur = conn.execute(query)
                    rows = cur.fetchall() if cur.description else []
                return [{k: v.isoformat() if hasattr(v, "isoformat") else v for k, v in r.items()} for r in rows]
    url = os.environ.get("SUPABASE_URL", "")
    token = os.environ.get("SUPABASE_ACCESS_TOKEN")
    m = re.search(r"https://([a-z0-9]+)\.supabase\.co", url)
    if not (m and token):
        raise SystemExit("set DATABASE_URL (with psycopg) or SUPABASE_URL + SUPABASE_ACCESS_TOKEN in .env")
    req = urllib.request.Request(
        f"https://api.supabase.com/v1/projects/{m.group(1)}/database/query",
        data=json.dumps({"query": query}).encode(), method="POST",
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json",
                 "User-Agent": "shortcast-predict"})
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            return json.loads(resp.read())
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"Supabase query failed: HTTP {e.code} {e.read()[:400]!r}") from e


def _lit(obj) -> str:
    """JSON as a dollar-quoted SQL literal (no string escaping to get wrong)."""
    text = json.dumps(obj, ensure_ascii=False)
    tag = "$j$"
    assert tag not in text
    return f"{tag}{text}{tag}::jsonb"


def metrics_from(res: dict) -> dict:
    s, e, m = res["slip_probability"], res["end_date_error_days_on_still_short"], res["measured"]
    return {
        "source": "predict/ (ARC-6): Keenable stored vs live Pharmaca Fennica pages",
        "validation": res["validation"],
        "measured": {
            "labelled_end_dates": m["packages"], "slipped": m["slipped"], "products": m["pages"],
            "median_slip_months": m["median_slip_months"],
            "official_end_passed": m["official_end_passed"],
            "official_end_passed_still_short": m["official_end_passed_still_short"],
            "capture_gap_days": [m["capture_gap_days"][0], m["capture_gap_days"][-1]],
        },
        "backtest": {
            "brier": {"model": s["model"]["brier"], "base_rate": s["constant_base_rate"]["brier"],
                      "trust_the_date": s["trust_official_date"]["brier"]},
            "auc": s["model"]["auc"],
            "flagged_likely_to_slip": s["flagged_likely_to_slip"],
            "precision_of_flags": s["precision_of_flags"], "recall_of_flags": s["recall_of_flags"],
            "end_date_mae_days": {"model": e["model_mae"], "trust_the_date": e["trust_official_date_mae"], "n": e["n"]},
        },
        "calibration": s["calibration"],
        "caveats": "Slip rate is a lower bound (a shortage that slipped and then ended counts as not slipped); "
                   "slips are observed over one capture gap; company track records are concurrent, not strictly earlier.",
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--today")
    a = ap.parse_args()
    today = date.fromisoformat(a.today) if a.today else date.today()

    labels = load_labels()
    rows = sql(ACTIVE_SQL)
    scored = score(rows, labels, today)
    published = [f for f in scored if not f["abstained"]]
    res = backtest(labels)
    metrics = metrics_from(res) | {"scored": len(published), "abstained": len(scored) - len(published),
                                   "likely_to_slip": sum(f["likely_to_slip"] for f in published)}
    params = {"publisher": "predict",  # required by the model_run_slip_publisher trigger (0007)
              "model": "L2 logistic regression (stdlib) + empirical-Bayes slip size",
              "l2": L2, "features": SlipModel(labels).names, "labels": len(labels),
              "decision_threshold": 0.5, "code": "predict/register.py, predict/publish.py"}

    print(f"{len(rows)} active shortages, {len(published)} scored, "
          f"{metrics['likely_to_slip']} likely to slip; backtest Brier {metrics['backtest']['brier']}, "
          f"AUC {metrics['backtest']['auc']}")
    if a.dry_run:
        for f in sorted(published, key=lambda f: -f["probability"])[:10]:
            print(f["vnr"], f["probability"], f["predicted_end"], f["rationale"][:120])
        return

    payload = [{k: f[k] for k in ("vnr", "probability", "horizon_days", "predicted_end", "abstained", "drivers", "explanation")}
               for f in published]
    out = sql(f"""
        with run as (
          insert into model_run (kind, as_of, params, metrics)
          values ('slip', '{today.isoformat()}', {_lit(params)}, {_lit(metrics)}) returning id),
        ins as (
          insert into forecast (run_id, vnr, kind, probability, horizon_days, predicted_end, abstained, drivers, explanation)
          select run.id, f.vnr, 'slip', f.probability, f.horizon_days, f.predicted_end, f.abstained, f.drivers, f.explanation
          from run, jsonb_to_recordset({_lit(payload)}) as f(vnr text, probability real, horizon_days int,
                                                              predicted_end date, abstained boolean, drivers jsonb,
                                                              explanation jsonb)
          returning 1)
        select (select id from run) as run_id, (select count(*) from ins) as forecasts""")
    print(f"published slip model_run {out[0]['run_id']} with {out[0]['forecasts']} forecasts")


if __name__ == "__main__":
    main()
