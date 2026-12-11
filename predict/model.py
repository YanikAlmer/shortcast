"""Logistic slip model on notice features (stdlib only).

Every feature is known when the forecast is made (at t0, or today in production):

  age          how long the shortage has already lasted (log days)
  form         depot / slow-release, injection or infusion, capsule, liquid, other (tablet = base)
  breadth      how many packs of the product are short on the page (capped at 4)
  parallel     parallel import (importer in brackets in the name)
  month_end    end date is the last day of a month (a placeholder-style estimate)
  alternatives interchangeable / same-substance products listed as available
  company      company's shrunk slip log-odds, learned from the training labels only

Small L2-regularised logistic regression, fitted by gradient descent on
standardised features. Weights are readable: each forecast lists its top drivers.

Deliberately left out: days left to the announced end and announced length.
"Slipped" is observed as "still listed today with a later date", so how far the
official end lies from today partly encodes how the label is measured. Dropping
both cost almost nothing in the backtest (Brier 0.1518 -> 0.1535).
"""
from __future__ import annotations

import math
import re
from datetime import date, timedelta

FORMS = ("depot", "injection", "capsule", "liquid", "other")  # tablet is the base level
L2 = 30.0  # chosen by the brand-grouped CV in backtest.py (1, 3, 10, 30, 100 tried)
COMPANY_PRIOR = 4.0


def form_of(product: str) -> str:
    p = product.lower()
    if re.search(r"depot|säädell|pitkävaik|enterokap|depotkapseli", p):
        return "depot"
    if re.search(r"injek|infuus", p):
        return "injection"
    if "tablet" in p:
        return "tablet"
    if "kapsel" in p:
        return "capsule"
    if re.search(r"liuos|suspen|sirup|tipat|tippa", p):
        return "liquid"
    return "other"


# Register (marketing-authorisation holder) names -> the local company Pharmaca Fennica lists
COMPANY_ALIAS = {"RATIOPHARM": "TEVA", "ACTAVIS": "TEVA", "HEXAL": "SANDOZ", "MYLAN": "VIATRIS"}
_SKIP = {"NV", "AS", "UAB", "B", "LE", "LA", "THE", "LABORATOIRE", "LABORATOIRES", "LABORATORIOS"}


def _company_key(c: str | None) -> str:
    """First distinctive word of a company name, e.g. 'Teva Finland Oy' and 'ratiopharm GmbH' -> 'TEVA'.

    Pharmaca Fennica lists the local company, the register the authorisation holder,
    so a two-word key matched only 217 of 705 active shortages; this matches 491."""
    words = [re.sub(r"[^A-Z0-9]", "", w) for w in (c or "").upper().split()]
    words = [w for w in words if w and w not in _SKIP]
    return COMPANY_ALIAS.get(words[0], words[0]) if words else "?"


def _logit(p: float) -> float:
    p = min(max(p, 1e-4), 1 - 1e-4)
    return math.log(p / (1 - p))


def features(*, product: str, start: str | None, official_end: str | None, when: date,
             n_short_on_page: int, alt_interchangeable: int | None,
             alt_same_substance: int | None, company_logodds: float) -> dict[str, float]:
    s = date.fromisoformat(start) if start else when
    e = date.fromisoformat(official_end) if official_end else when
    f = {
        "age": math.log1p(max((when - s).days, 0)),
        "breadth": float(min(n_short_on_page or 1, 4)),
        "parallel": float("(" in product),
        "month_end": float((e + timedelta(days=1)).day == 1),
        "alt_known": float(alt_interchangeable is not None),
        "alt_interchangeable": float(bool(alt_interchangeable)),
        "alt_same_substance": float(bool(alt_same_substance)),
        "company": company_logodds,
    }
    form = form_of(product)
    for fm in FORMS:
        f["form_" + fm] = float(form == fm)
    return f


class SlipModel:
    def __init__(self, labels: list[dict], l2: float = L2, iters: int = 1500, lr: float = 0.2):
        self.labels = labels
        n, s = len(labels), sum(r["slipped"] for r in labels)
        self.p_global = (s + 1) / (n + 2)
        groups: dict[str, list[bool]] = {}
        for r in labels:
            groups.setdefault(_company_key(r.get("company")), []).append(r["slipped"])
        self.company = {
            k: _logit((sum(v) + COMPANY_PRIOR * self.p_global) / (len(v) + COMPANY_PRIOR)) - _logit(self.p_global)
            for k, v in groups.items()
        }
        self.company_n = {k: (len(v), sum(v)) for k, v in groups.items()}
        X = [self._row_features(r, loo=True) for r in labels]
        y = [float(r["slipped"]) for r in labels]
        self.names = list(X[0])
        cols = list(zip(*[[x[k] for k in self.names] for x in X]))
        self.mu = [sum(c) / len(c) for c in cols]
        self.sd = [max((sum((v - m) ** 2 for v in c) / len(c)) ** 0.5, 1e-6) for c, m in zip(cols, self.mu)]
        Z = [self._z(x) for x in X]
        self.w = [0.0] * len(self.names)
        self.b = _logit(self.p_global)
        m = len(Z)
        for _ in range(iters):
            gw = [0.0] * len(self.w)
            gb = 0.0
            for z, t in zip(Z, y):
                p = 1 / (1 + math.exp(-(self.b + sum(wi * zi for wi, zi in zip(self.w, z)))))
                d = p - t
                gb += d
                for i, zi in enumerate(z):
                    gw[i] += d * zi
            self.b -= lr * gb / m
            self.w = [wi - lr * (g / m + l2 * wi / m) for wi, g in zip(self.w, gw)]

    def _company_logodds(self, company: str | None, exclude: dict | None = None) -> float:
        k = _company_key(company)
        if k not in self.company_n:
            return 0.0
        n, s = self.company_n[k]
        if exclude is not None:  # leave the row itself out of its own company encoding
            n, s = n - 1, s - int(exclude["slipped"])
            if n <= 0:
                return 0.0
        return _logit((s + COMPANY_PRIOR * self.p_global) / (n + COMPANY_PRIOR)) - _logit(self.p_global)

    def _row_features(self, r: dict, loo: bool = False) -> dict[str, float]:
        return features(
            product=r["product"], start=r["start"], official_end=r["official_end_t0"],
            when=date.fromisoformat(r["t0"]), n_short_on_page=r.get("n_short_on_page", 1),
            alt_interchangeable=r.get("alt_interchangeable"), alt_same_substance=r.get("alt_same_substance"),
            company_logodds=self._company_logodds(r.get("company"), exclude=r if loo else None),
        )

    def _z(self, x: dict[str, float]) -> list[float]:
        return [(x[k] - m) / s for k, m, s in zip(self.names, self.mu, self.sd)]

    def predict_features(self, x: dict[str, float]) -> tuple[float, list[tuple[str, float]]]:
        z = self._z(x)
        contrib = [(k, wi * zi) for k, wi, zi in zip(self.names, self.w, z)]
        logit = self.b + sum(c for _, c in contrib)
        return 1 / (1 + math.exp(-logit)), sorted(contrib, key=lambda kv: -abs(kv[1]))

    def predict_row(self, r: dict) -> float:
        x = features(
            product=r["product"], start=r["start"], official_end=r["official_end_t0"],
            when=date.fromisoformat(r["t0"]), n_short_on_page=r.get("n_short_on_page", 1),
            alt_interchangeable=r.get("alt_interchangeable"), alt_same_substance=r.get("alt_same_substance"),
            company_logodds=self._company_logodds(r.get("company")),
        )
        return self.predict_features(x)[0]

    def weights(self) -> list[tuple[str, float]]:
        return sorted(zip(self.names, self.w), key=lambda kv: -abs(kv[1]))


DRIVER_TEXT = {
    "form_depot": ("slow-release form", "not a slow-release form"),
    "form_injection": ("injection or infusion", None),
    "form_capsule": ("capsule", None),
    "form_liquid": ("liquid form", None),
    "form_other": ("uncommon form", None),
    "length": ("long announced shortage", "short announced shortage"),
    "remaining": ("end date still far off", "end date close"),
    "age": ("already long-running", "recently started"),
    "breadth": ("several packs short", "only one pack short"),
    "parallel": ("parallel import", None),
    "month_end": ("end date set to a month end", None),
    "alt_interchangeable": ("no interchangeable product available", "interchangeable products available"),
    "alt_same_substance": (None, "same-substance products available"),
    "alt_known": (None, None),
    "company": ("company's track record", "company's good track record"),
}


def describe(contrib: list[tuple[str, float]], top: int = 3) -> list[str]:
    """Plain-language drivers, e.g. ['slow-release form (+)', 'company's track record (+)']."""
    out = []
    for name, c in contrib:
        up, down = DRIVER_TEXT.get(name, (name, name))
        text = up if c > 0 else down
        if text and abs(c) > 0.05:
            out.append(f"{text} ({'+' if c > 0 else '-'})")
        if len(out) == top:
            break
    return out
