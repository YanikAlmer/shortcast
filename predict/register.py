"""Score every active Finnish shortage from the Fimea register in Supabase (pack_index).

The model is trained on Pharmaca Fennica pages read through Keenable (labels.py);
in production the same features are rebuilt from the register, one row per pack (VNR):

  page feature                  register equivalent
  product name + form           name + form (form_of reads the Finnish form words)
  parallel import "(...)"       parallel_import
  packs short on the page       short packs with the same name and form (a page covers all strengths)
  interchangeable available     on-market packs in the same substitution group that are not short
  same substance available      other products with the same substances, outside that group, not short
  company (Yhteystiedot)        marketing-authorisation holder, normalised by model._company_key

Only human medicines: Pharmaca Fennica, and so the training labels, cover human medicines.
"""
from __future__ import annotations

from datetime import date

from .estimator import SLIP_DECISION, SlipEstimator
from .model import SlipModel, _company_key, describe, features

ACTIVE_SQL = """
select p.vnr, p.name, p.strength, p.form, p.size_text, p.mah, p.parallel_import,
       p.shortage_start::text, p.shortage_end::text,
       (select count(*) from pack_index q
         where q.on_market and q.human and p.substitution_group is not null
           and q.substitution_group = p.substitution_group and q.vnr <> p.vnr
           and not coalesce(q.shortage_active, false))::int as alt_interchangeable,
       (select count(*) from pack_index q
         where q.on_market and q.human and q.substance_ids = p.substance_ids and q.product_id <> p.product_id
           and q.substitution_group is distinct from p.substitution_group
           and not coalesce(q.shortage_active, false))::int as alt_same_substance,
       (select count(*) from pack_index q
         where q.shortage_active and upper(q.name) = upper(p.name) and q.form is not distinct from p.form)::int
         as n_short_on_page
from pack_index p
where p.shortage_active and p.human and p.shortage_end is not null
"""


def product_text(row: dict) -> str:
    text = f"{row['name']} {row.get('form') or ''}".strip()
    return text + " (rinnakkaistuonti)" if row.get("parallel_import") else text


def company_line(mdl: SlipModel, r: dict) -> list[dict]:
    """The labels behind the model's company driver (the estimator groups register names differently)."""
    key = _company_key(r.get("mah"))
    if key not in mdl.company_n:
        return []
    n, s = mdl.company_n[key]
    srcs = sorted({x["url"] for x in mdl.labels if _company_key(x.get("company")) == key})[:5]
    return [{"text": f"{key.title()}: {s} of {n} earlier end dates moved later", "sources": srcs}]


def score(rows: list[dict], labels: list[dict], today: date | None = None) -> list[dict]:
    """One forecast per pack, in the shape of the app's `forecast` table (plus a rationale)."""
    today = today or date.today()
    mdl, est = SlipModel(labels), SlipEstimator(labels)
    out = []
    for r in rows:
        product = product_text(r)
        x = features(product=product, start=r.get("shortage_start"), official_end=r["shortage_end"], when=today,
                     n_short_on_page=r.get("n_short_on_page") or 1,
                     alt_interchangeable=r.get("alt_interchangeable"),
                     alt_same_substance=r.get("alt_same_substance"),
                     company_logodds=mdl._company_logodds(r.get("mah")))
        p, contrib = mdl.predict_features(x)
        f = est.predict(product=product, package=" ".join(filter(None, (r.get("strength"), r.get("size_text")))),
                        official_end=r["shortage_end"], company=r.get("mah"),
                        brand=(r["name"].split() or [""])[0].upper(), today=today,
                        start=r.get("shortage_start"), model_p=p, drivers=describe(contrib))
        top = [(k, c) for k, c in contrib if abs(c) > 0.05][:3]
        drivers = describe(contrib, top=4)
        out.append({
            "vnr": r["vnr"],
            "probability": f.slip_probability,
            "horizon_days": (date.fromisoformat(r["shortage_end"]) - today).days,
            # Official end unless the model calls a slip, as in the backtest (SLIP_DECISION).
            "predicted_end": f.realistic_end,
            "abstained": f.abstained,
            "drivers": [{"feature": k, "value": round(c, 2)} for k, c in top],
            "rationale": f.rationale,
            # Shown on the pack page (ARC-33): only what the model and the labels say, nothing generated.
            "explanation": {
                "drivers": drivers,
                "evidence": [e for e in f.evidence if not e["text"].startswith("main drivers")] + company_line(mdl, r),
                "rationale": f.rationale,
                "official_end": r["shortage_end"],
                "end_if_slips": f.end_if_slips,
                "expected_slip_days": f.expected_slip_days,
            },
            "likely_to_slip": f.slip_probability >= SLIP_DECISION and not f.abstained,
        })
    return out
