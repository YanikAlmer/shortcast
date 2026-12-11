"""Products as code, offline: the catalog stays in step with the app and never talks to live CREEM.

    python3 -m unittest discover -s billing/tests -t .
"""
from __future__ import annotations

import os
import re
import unittest

from billing import catalog
from billing.creem import Client

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


class Catalog(unittest.TestCase):
    def test_credit_amounts_match_the_app(self):
        ts = open(os.path.join(ROOT, "web", "lib", "creem-events.ts"), encoding="utf-8").read()
        per_month = int(re.search(r"CREDITS_PER_MONTH = (\d+)", ts).group(1))
        per_pack = int(re.search(r"CREDITS_PER_PACK = (\d+)", ts).group(1))
        self.assertEqual(catalog.by_key("pharmacy")["credits_per_unit"], per_month)
        self.assertEqual(catalog.by_key("credit_pack")["credits_per_unit"], per_pack)

    def test_env_names_are_the_apps(self):
        env = open(os.path.join(ROOT, ".env.example"), encoding="utf-8").read()
        for name in catalog.ENV_IDS.values():
            self.assertIn(f"{name}=", env)

    def test_products_carry_no_creem_credit_feature(self):
        for p in catalog.PRODUCTS:
            self.assertNotIn("features", catalog.api_body(p))

    def test_live_api_is_refused(self):
        with self.assertRaises(ValueError):
            Client(api_key="creem_test_x", base_url="https://api.creem.io")


if __name__ == "__main__":
    unittest.main()
