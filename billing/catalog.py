"""Products as code.

    python3 -m billing.catalog                 # print the catalog
    python3 -m billing.catalog --sync          # upsert to CREEM test mode (dry run when no key)
    python3 -m billing.catalog --sync --dry-run  # with a key: ask CREEM what it would do (?dry_run=true)

Products carry NO `customerCredits` feature: the app's webhook (web/app/api/creem/webhook) grants
the credits into its own ledger, so CREEM never grants a second time. The credit amounts here must
match web/lib/creem-events.ts (billing/tests checks that). After --sync, put the printed ids in the
app's env (see ENV_IDS).
"""
from __future__ import annotations

import argparse
import json
import os

from . import config

# Our own fields (key, credits_*, grant_on) stay local; api_body() picks the CREEM ones.
PRODUCTS: list[dict] = [
    {
        "key": "pharmacy",
        "external_id": "shortcast-pharmacy-monthly",
        "name": "Shortcast Pharmacy",
        "description": "Drug-shortage forecasts for one community pharmacy location. "
                       "Includes 100 action credits per location every paid month.",
        "price": 4900,               # cents, per unit (= per location)
        "currency": "EUR",
        "billing_type": "recurring",
        "billing_period": "every-month",
        "tax_mode": "exclusive",     # B2B price, VAT on top
        "tax_category": "saas",
        "credits_per_unit": 100,
        "grant_on": "subscription.paid",
    },
    {
        "key": "credit_pack",
        "external_id": "shortcast-credit-pack-50",
        "name": "Shortcast credit pack",
        "description": "50 extra action credits (plans, heads-up calls). One-time purchase.",
        "price": 1900,
        "currency": "EUR",
        "billing_type": "onetime",
        "tax_mode": "exclusive",
        "tax_category": "saas",
        "credits_per_unit": 50,
        "grant_on": "checkout.completed",
    },
    {
        "key": "marketplace",
        "external_id": "shortcast-marketplace-signals-50",
        "name": "Shortcast shortage signals API pack",
        "description": "50 lookups of shortage signals by Finnish VNR through the Shortcast API.",
        "price": 1900,
        "currency": "EUR",
        "billing_type": "onetime",
        "tax_mode": "exclusive",
        "tax_category": "saas",
        "credits_per_unit": 50,
        "grant_on": "marketplace.grant.requested",
    },
]

API_FIELDS = ("external_id", "name", "description", "price", "currency", "billing_type",
              "billing_period", "tax_mode", "tax_category")
ENV_IDS = {"pharmacy": "CREEM_PRODUCT_PHARMACY", "credit_pack": "CREEM_PRODUCT_CREDITS",
           "marketplace": "CREEM_PRODUCT_MARKETPLACE"}  # the app's env names


def by_key(key: str) -> dict:
    for p in PRODUCTS:
        if p["key"] == key:
            return p
    raise KeyError(f"unknown product {key!r} (expected one of {[p['key'] for p in PRODUCTS]})")


def api_body(p: dict) -> dict:
    # billing_period is sent for recurring only (docs: "Required when billing_type is recurring").
    return {k: p[k] for k in API_FIELDS if k in p}


def _ids_path() -> str:
    return os.path.join(config.var_dir(), "creem_products.json")


def saved_ids() -> dict:
    """{key: prod_id} written by --sync (test mode)."""
    try:
        with open(_ids_path(), encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return {}


def _print_catalog() -> None:
    print(f"{'key':12} {'external_id':28} {'price':9} {'billing':22} credits")
    for p in PRODUCTS:
        billing = p["billing_type"] + (f"/{p['billing_period']}" if p.get("billing_period") else "")
        per = "per paid period per unit" if p["billing_type"] == "recurring" else "per pack"
        print(f"{p['key']:12} {p['external_id']:28} {p['currency']} {p['price'] / 100:5.2f} "
              f"{billing:22} {p['credits_per_unit']} {per} (granted on {p['grant_on']})")


def sync(dry_run: bool = False) -> int:
    if not config.api_key():
        print("DRY RUN (no CREEM_API_KEY): would POST https://test-api.creem.io/v1/products")
        for p in PRODUCTS:
            print(json.dumps(api_body(p), ensure_ascii=False))
        return 0
    from .creem import Client
    client = Client(timeout=20, retries=3, max_backoff=8)
    ids = saved_ids()
    for p in PRODUCTS:
        res = client.upsert_product(api_body(p), dry_run=dry_run)
        wr = res.get("write_result") or {}
        print(f"{p['key']}: {res.get('id')} {wr.get('result', '')} dry_run={wr.get('dry_run', dry_run)}")
        if not dry_run and res.get("id"):
            ids[p["key"]] = res["id"]
    if not dry_run:
        with open(_ids_path(), "w", encoding="utf-8") as fh:
            json.dump(ids, fh, indent=2)
        print(f"saved product ids to {_ids_path()}")
        print("\nfor the app's env (web/.env.local or your host):")
        for key, env in ENV_IDS.items():
            if ids.get(key):
                print(f"{env}={ids[key]}")
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--sync", action="store_true", help="upsert products to CREEM test mode")
    ap.add_argument("--dry-run", action="store_true", help="with a key: send ?dry_run=true")
    args = ap.parse_args(argv)
    _print_catalog()
    if args.sync:
        print()
        return sync(dry_run=args.dry_run)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
