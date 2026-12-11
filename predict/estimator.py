"""Empirical-Bayes slip estimator: will the announced end date hold?

Slip probability starts from how long the shortage has already lasted (the
strongest signal: old shortages keep slipping), shrunk to the global rate:

    p_age  = rate in the shortage's age band, shrunk to the global rate
    odds   = odds(p_age) x company factor x brand factor

A factor is (slips + k) / (slips expected for those notices' ages + k), so a
company with one notice stays near 1x and never forces 0% or 100%. The size of the slip is
shrunk the same way (global median -> company -> brand). Every number the
forecast shows comes with the labels behind it (evidence + source URLs).

Duration buckets map to the pharmacy action and the Heads-up call script:
    short  <= 30 days    wait, set the next pack aside
    medium <= 90 days    other pack size / strength (pharmacist)
    long   >  90 days    new prescription via the doctor
"""
from __future__ import annotations

from dataclasses import dataclass, field, asdict
from datetime import date, timedelta
from statistics import median

PRIOR_STRENGTH = 4.0  # pseudo-notices pulling a group toward its parent level
AGE_BANDS = (0, 90, 180, 365)  # days the shortage had lasted when forecast
SIZE_STRENGTH = 2.0
SLIP_DECISION = 0.5  # above this, the realistic end moves past the official one
HOLD_BELOW = 0.35  # below this we call the official date "likely to hold"
SHORT_DAYS, MEDIUM_DAYS = 30, 90


def bucket(days: int) -> str:
    return "short" if days <= SHORT_DAYS else "medium" if days <= MEDIUM_DAYS else "long"


@dataclass
class Forecast:
    product: str
    package: str
    company: str | None
    country: str
    official_end: str | None
    realistic_end: str | None
    end_if_slips: str | None
    slip_probability: float
    expected_slip_days: int
    days_until_realistic_end: int | None
    duration_bucket: str | None
    abstained: bool
    rationale: str
    evidence: list[dict] = field(default_factory=list)
    n: dict = field(default_factory=dict)
    source_url: str | None = None
    method: str = "empirical-Bayes slip estimator (shortage age band x company x brand factors)"

    def to_dict(self) -> dict:
        return asdict(self)


def _norm_company(c: str | None) -> str | None:
    return " ".join(c.upper().split()[:2]) if c else None


class SlipEstimator:
    def __init__(self, labels: list[dict]):
        self.labels = labels
        n = len(labels)
        s = sum(r["slipped"] for r in labels)
        self.p_global = (s + 1) / (n + 2)
        sizes = [r["slip_days"] for r in labels if r["slipped"]]
        self.size_global = float(median(sizes)) if sizes else 60.0
        self.age_groups: dict[int, list[dict]] = {}
        for r in labels:
            a = self._age_band(r.get("start"), date.fromisoformat(r["t0"]))
            self.age_groups.setdefault(a, []).append(r)
        self.p_age = {a: self._shrink_p(g, self.p_global) for a, g in self.age_groups.items()}

    @staticmethod
    def _age_band(start: str | None, when: date) -> int:
        if not start:
            return -1
        age = (when - date.fromisoformat(start)).days
        return max(b for b in AGE_BANDS if age >= b) if age >= 0 else 0

    def _expected(self, r: dict) -> float:
        a = self._age_band(r.get("start"), date.fromisoformat(r["t0"]))
        return self.p_age.get(a, self.p_global)

    def _factor(self, group: list[dict]) -> float:
        s = sum(r["slipped"] for r in group)
        e = sum(self._expected(r) for r in group)
        return (s + PRIOR_STRENGTH * 0.3) / (e + PRIOR_STRENGTH * 0.3)

    def _group(self, field_: str, value: str | None, exclude_url: str | None) -> list[dict]:
        if not value:
            return []
        norm = _norm_company if field_ == "company" else (lambda x: x)
        v = norm(value)
        return [r for r in self.labels
                if norm(r.get(field_)) == v and r["url"] != exclude_url]

    @staticmethod
    def _shrink_p(group: list[dict], parent: float) -> float:
        s = sum(r["slipped"] for r in group)
        return (s + PRIOR_STRENGTH * parent) / (len(group) + PRIOR_STRENGTH)

    @staticmethod
    def _shrink_size(group: list[dict], parent: float) -> float:
        sizes = [r["slip_days"] for r in group if r["slipped"]]
        return (sum(sizes) + SIZE_STRENGTH * parent) / (len(sizes) + SIZE_STRENGTH)

    def predict(self, *, product: str, package: str, official_end: str | None,
                company: str | None, brand: str | None, today: date | None = None,
                start: str | None = None, source_url: str | None = None,
                exclude_url: str | None = None, country: str = "FI",
                model_p: float | None = None, drivers: list[str] | None = None) -> Forecast:
        """exclude_url drops labels from the same page (used by the backtest).

        model_p / drivers: slip probability and its main drivers from model.SlipModel.
        When given, they replace the age x company x brand probability; the slip size,
        evidence and R8 check still come from this estimator."""
        today = today or date.today()
        comp = self._group("company", company, exclude_url)
        brd = self._group("brand", brand, exclude_url)
        band = self._age_band(start, today)
        age_grp = self.age_groups.get(band, [])
        p_age = self.p_age.get(band, self.p_global)
        f_c, f_b = self._factor(comp), self._factor(brd)
        odds = p_age / (1 - p_age) * f_c * f_b  # factors act on the odds, so p stays in (0, 1)
        p = min(0.97, max(0.03, odds / (1 + odds)))
        if model_p is not None:
            p = min(0.97, max(0.03, model_p))
        size_c = self._shrink_size(comp, self.size_global)
        size = self._shrink_size(brd, size_c)

        evidence = []
        if drivers:
            evidence.append({"text": "main drivers: " + ", ".join(drivers), "sources": []})
        if age_grp:
            k = sum(r["slipped"] for r in age_grp)
            label = {0: "under 3 months", 90: "3-6 months", 180: "6-12 months", 365: "over a year"}[band]
            evidence.append({
                "text": f"shortages already {label} old: {k} of {len(age_grp)} end dates moved later",
                "sources": [],
            })
        for name, grp, fac in ((brand, brd, f_b), (company, comp, f_c)):
            if grp:
                k = sum(r["slipped"] for r in grp)
                evidence.append({
                    "text": f"{name}: {k} of {len(grp)} earlier end dates moved later ({fac:.1f}x the usual rate)",
                    "sources": sorted({r["url"] for r in grp})[:5],
                })
        n = {"age_band": len(age_grp), "brand": len(brd), "company": len(comp), "global": len(self.labels)}

        # R8: a high slip call needs evidence beyond the global base rate.
        abstained = p >= SLIP_DECISION and not (brd or comp or age_grp)

        if official_end is None:
            realistic = if_slips = None
        else:
            oe = date.fromisoformat(official_end)
            if_slips = oe + timedelta(days=round(size))
            realistic = if_slips if p >= SLIP_DECISION and not abstained else oe
            if oe < today and realistic <= today:
                # Still listed after its own end date: it has already slipped. Never call it "short".
                p = max(p, 0.97)
                if_slips = realistic = today + timedelta(days=round(size))
        days_left = (realistic - today).days if realistic else None

        if official_end is None:
            why = "No end date announced."
        elif date.fromisoformat(official_end) < today:
            why = (f"Official end {official_end} has already passed and it is still listed; "
                   f"realistically about {realistic.isoformat()}.")
        elif abstained:
            why = "Insufficient evidence for this company; showing the official date."
        elif p >= SLIP_DECISION:
            why = (f"Official end {official_end}; realistically {realistic.isoformat()} "
                   f"({p:.0%} chance it slips, typically by {size / 30.44:.1f} months).")
        elif p >= HOLD_BELOW:
            why = (f"Official end {official_end} is uncertain: {p:.0%} chance it slips, "
                   f"and if it does, to about {if_slips.isoformat()}.")
        else:
            why = f"Official end {official_end} is likely to hold ({p:.0%} chance it slips)."
        if evidence:
            why += " " + "; ".join(e["text"] for e in evidence) + "."
        else:
            why += f" Based on the overall rate: {self.p_global:.0%} of {len(self.labels)} tracked Finnish end dates slipped."

        return Forecast(
            product=product, package=package, company=company, country=country,
            official_end=official_end,
            realistic_end=realistic.isoformat() if realistic else None,
            end_if_slips=if_slips.isoformat() if if_slips else None,
            slip_probability=round(p, 3), expected_slip_days=round(size),
            days_until_realistic_end=days_left,
            duration_bucket=bucket(max(days_left, 0)) if days_left is not None else "long",
            abstained=abstained, rationale=why, evidence=evidence, n=n, source_url=source_url,
            **({"method": "logistic slip model on notice features + empirical-Bayes slip size"}
               if model_p is not None else {}),
        )
