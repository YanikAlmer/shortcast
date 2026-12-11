"""Illness surge forecast: how much more respiratory illness in the next two weeks than in the last two?

Pure functions, standard library only, so the backtest runs offline (pipeline/test_surge_model.py).
pipeline/forecast_surge.py fetches THL through Keenable and publishes the result.

Data: THL Finnish National Infectious Diseases Register, weekly lab-confirmed cases.
Model, per pathogen, at the last complete week t (two-week windows, log ratios):

    g  = log(cases t-1..t   / cases t-3..t-2)     recent growth
    s  = median over PRIOR seasons of log(cases w+1..w+2 / cases w-1..w) at the same ISO week
    y  = log(cases t+1..t+2 / cases t-1..t)       target
    y_hat = a*g + b*s, ridge least squares, refit every season on earlier seasons only.

Horizon h (weeks, default 2): the target window is the two weeks ending h weeks after t,
y = log(cases t+h-1..t+h / cases t-1..t), and s uses the same window. h=2 is the model above,
unchanged; h=4 asks how high illness will be in weeks 3-4 from now. Training only uses rows
whose target window ended before the test season (or before the last complete week).

Data: THL for Finland (parse_thl); BAG's IDD exports for Switzerland arrive in the same shape
(experiments/tslm/fetch_idd.load), so every function here takes them unchanged.

Baselines: persistence (y_hat = 0), seasonal naive (y_hat = s), growth only (y_hat = g).
Season 2020/21 (pandemic, almost no flu or RSV) is left out of training and test.
Weather (dew-point anomaly) was tested in 8 variants and never helped, so it is not used.
"""
from __future__ import annotations

import csv
import math
import re
import statistics
from dataclasses import dataclass, field
from datetime import date, timedelta

K = 5.0                 # smoothing added to every two-week count
SURGE = math.log(1.5)   # event: next two weeks >= 1.5x the last two
ALERT = math.log(1.25)  # alert threshold on y_hat
MIN_CASES = 50          # events and alerts need at least this many cases in the next two weeks
PANDEMIC_SEASON = 2020  # season 2020/21
SHORT = {"Influenza": "flu", "RSV": "rsv", "Coronavirus SARS-CoV-2": "covid",
         "Rhinovirus": "rhino", "Mycoplasma": "mycoplasma"}
LABEL = {v: k for k, v in SHORT.items()}
# Pathogens where the model beat persistence in the backtest. Rhinovirus and mycoplasma did not,
# so the nowcast holds them at today's level (ratio_used = 1).
VALIDATED = ("flu", "rsv", "covid")

_TIME = re.compile(r"Year (\d{4}) Week (\d{1,2})")

Series = dict[date, float | None]


def season_of(d: date) -> int:
    """Season s runs from ISO week 27 of year s to week 26 of year s+1."""
    y, w, _ = d.isocalendar()
    return y if w >= 27 else y - 1


def in_season(d: date) -> bool:
    """Respiratory season weeks (ISO 40 to 20), where pharmacy demand moves."""
    w = d.isocalendar()[1]
    return w >= 40 or w <= 20


def parse_thl(text: str) -> dict[str, Series]:
    """THL pivot CSV ('Reporting group;Time;val') -> {pathogen: {monday: cases or None}}."""
    out: dict[str, Series] = {}
    lines = [l for l in text.splitlines() if l and not l.startswith("#")]
    for row in csv.DictReader(lines, delimiter=";"):
        m = _TIME.search(row.get("Time") or "")
        if not m or not row.get("Reporting group"):
            continue
        monday = date.fromisocalendar(int(m.group(1)), int(m.group(2)), 1)
        v = (row.get("val") or "").strip()
        name = SHORT.get(row["Reporting group"], row["Reporting group"])
        out.setdefault(name, {})[monday] = float(v) if v else None
    return out


def last_complete_week(today: date) -> date:
    """Monday of the newest week whose Sunday is at least 3 days before today.
    The current week is always partial in THL's register, so it is never used."""
    sunday = today - timedelta(days=3)
    sunday -= timedelta(days=(sunday.weekday() + 1) % 7)
    return sunday - timedelta(days=6)


def _two(series: Series, end: date) -> float | None:
    """Cases in the two weeks ending with the week starting `end` (None if any week is unknown)."""
    a, b = series.get(end), series.get(end - timedelta(weeks=1))
    return None if a is None or b is None else a + b


def growth(series: Series, t: date) -> float | None:
    now, before = _two(series, t), _two(series, t - timedelta(weeks=2))
    return None if now is None or before is None else math.log((now + K) / (before + K))


def target(series: Series, t: date, horizon: int = 2) -> float | None:
    """log(cases in the two weeks ending `horizon` weeks after t / cases in the two weeks to t)."""
    now, nxt = _two(series, t), _two(series, t + timedelta(weeks=horizon))
    return None if now is None or nxt is None else math.log((nxt + K) / (now + K))


def seasonal(series: Series, t: date, min_seasons: int = 2, horizon: int = 2) -> tuple[float, int]:
    """Median log ratio at the same ISO week in prior seasons (pandemic season skipped).

    Looks back to the first year of the series (THL's starts in 2018; BAG's flu series in 2013)."""
    week, s_now, vals = t.isocalendar()[1], season_of(t), []
    first = min((d.isocalendar()[0] for d in series), default=t.year)
    for yr in range(first, t.year + 1):
        try:
            past = date.fromisocalendar(yr, week, 1)
        except ValueError:
            continue
        s = season_of(past)
        if s >= s_now or s == PANDEMIC_SEASON:
            continue
        y = target(series, past, horizon)
        if y is not None:
            vals.append(y)
    return (statistics.median(vals), len(vals)) if len(vals) >= min_seasons else (0.0, len(vals))


@dataclass
class Row:
    pathogen: str
    t: date
    g: float
    s: float
    y: float | None
    now: float          # cases in the last two weeks
    nxt: float | None   # cases in the target window (backtest only)


def rows(data: dict[str, Series], horizon: int = 2) -> list[Row]:
    out = []
    for p, series in data.items():
        for t in sorted(series):
            g = growth(series, t)
            if g is None:
                continue
            out.append(Row(p, t, g, seasonal(series, t, horizon=horizon)[0], target(series, t, horizon),
                           _two(series, t), _two(series, t + timedelta(weeks=horizon))))
    return out


def usable(r: Row) -> bool:
    return season_of(r.t) != PANDEMIC_SEASON


def fit(train: list[Row], ridge: float = 1.0) -> list[float]:
    """Two-feature least squares, no intercept, small ridge penalty (closed form)."""
    xs = [(r.g, r.s) for r in train if r.y is not None]
    ys = [r.y for r in train if r.y is not None]
    a11 = sum(g * g for g, _ in xs) + ridge
    a22 = sum(s * s for _, s in xs) + ridge
    a12 = sum(g * s for g, s in xs)
    b1 = sum(g * y for (g, _), y in zip(xs, ys))
    b2 = sum(s * y for (_, s), y in zip(xs, ys))
    det = a11 * a22 - a12 * a12
    return [(b1 * a22 - b2 * a12) / det, (a11 * b2 - a12 * b1) / det]


def predict(coef: list[float], r: Row) -> float:
    return coef[0] * r.g + coef[1] * r.s


def is_alert(y_hat: float, now: float) -> bool:
    """Predicted ratio >= 1.25 AND predicted cases next two weeks >= MIN_CASES (no alert on a 20 -> 26 blip)."""
    return y_hat >= ALERT and (now + K) * math.exp(y_hat) - K >= MIN_CASES


def is_event(r: Row) -> bool:
    return r.y is not None and r.y >= SURGE and (r.nxt or 0) >= MIN_CASES


@dataclass
class Score:
    n: int = 0
    abs_err: float = 0.0
    events: int = 0
    hits: int = 0
    alerts: int = 0
    true_alerts: int = 0

    def add(self, y: float, y_hat: float, event: bool, now: float) -> None:
        alert = is_alert(y_hat, now)
        self.n += 1
        self.abs_err += abs(y - y_hat)
        self.events += event
        self.hits += event and alert
        self.alerts += alert
        self.true_alerts += alert and event

    def summary(self) -> dict:
        return {"n": self.n, "mae_log_ratio": round(self.abs_err / max(self.n, 1), 3),
                "surge_events": self.events, "caught": self.hits,
                "recall": round(self.hits / max(self.events, 1), 2), "alerts": self.alerts,
                "precision": round(self.true_alerts / max(self.alerts, 1), 2)}


def backtest(data: dict[str, Series], pathogens: tuple[str, ...] = VALIDATED, first_season: int = 2019,
             horizon: int = 2) -> dict:
    """Walk-forward by season: fit on rows whose target window ended before the season starts."""
    all_rows = [r for r in rows(data, horizon) if usable(r)]
    scores = {k: Score() for k in ("persistence", "seasonal_naive", "growth_only", "model")}
    per_pathogen = {p: Score() for p in pathogens}
    persistence_by_pathogen = {p: Score() for p in pathogens}
    unvalidated = {p: {"persistence": Score(), "model": Score()} for p in data if p not in pathogens}
    coefs = {}
    last_season = max(season_of(r.t) for r in all_rows)
    for season in range(first_season, last_season + 1):
        if season == PANDEMIC_SEASON:
            continue
        start = date.fromisocalendar(season, 27, 1)
        train = [r for r in all_rows if r.y is not None and r.t + timedelta(weeks=horizon) < start]
        if len(train) < 50:
            continue
        coef = fit(train)
        coefs[str(season)] = [round(c, 3) for c in coef]
        for r in all_rows:
            if season_of(r.t) != season or r.y is None or not in_season(r.t):
                continue
            ev, y_hat = is_event(r), predict(coef, r)
            if r.pathogen in unvalidated:
                unvalidated[r.pathogen]["persistence"].add(r.y, 0.0, ev, r.now)
                unvalidated[r.pathogen]["model"].add(r.y, y_hat, ev, r.now)
                continue
            if r.pathogen not in pathogens:
                continue
            scores["persistence"].add(r.y, 0.0, ev, r.now)
            scores["seasonal_naive"].add(r.y, r.s, ev, r.now)
            scores["growth_only"].add(r.y, r.g, ev, r.now)
            scores["model"].add(r.y, y_hat, ev, r.now)
            per_pathogen[r.pathogen].add(r.y, y_hat, ev, r.now)
            persistence_by_pathogen[r.pathogen].add(r.y, 0.0, ev, r.now)
    window = "next 2 weeks" if horizon == 2 else f"weeks {horizon - 1}-{horizon} ahead"
    return {
        "horizon_weeks": horizon,
        "scores": {k: v.summary() for k, v in scores.items()},
        "model_by_pathogen": {k: v.summary() for k, v in per_pathogen.items()},
        "persistence_by_pathogen": {k: v.summary() for k, v in persistence_by_pathogen.items()},
        "unvalidated": {p: {k: v.summary()["mae_log_ratio"] for k, v in d.items()} for p, d in unvalidated.items()},
        "coefficients_by_season": coefs,
        "seasons": f"{first_season}/{str(first_season + 1)[2:]}..{last_season}/{str(last_season + 1)[2:]} (2020/21 left out)",
        "definitions": {"target": f"log(cases {window} / last 2 weeks)",
                        "surge_event": (f"next two weeks >= 1.5x the last two and >= {MIN_CASES} cases" if horizon == 2 else
                                        f"cases {window} >= 1.5x the last two weeks and >= {MIN_CASES}"),
                        "alert": f"predicted ratio >= 1.25 and predicted cases >= {MIN_CASES}",
                        "weeks": "ISO 40-20 only"},
    }


def thl_row(pathogen: str, monday: date, value: float | None) -> str:
    """The THL CSV line for one week, as the register prints it (R1: verbatim quote)."""
    y, w, _ = monday.isocalendar()
    return f"{LABEL.get(pathogen, pathogen)};Year {y} Week {w:02d};{'' if value is None else int(value)}"


def fit_now(data: dict[str, Series], today: date, horizon: int = 2) -> list[float]:
    """Coefficients from every non-pandemic row whose target window ended by the last complete week."""
    t = last_complete_week(today)
    return fit([r for r in rows(data, horizon) if usable(r) and r.y is not None and r.t + timedelta(weeks=horizon) <= t])


def nowcast(data: dict[str, Series], today: date, coef: list[float] | None = None, horizon: int = 2,
            quote_row=thl_row, unit: dict[str, str] | None = None,
            validated_for: tuple[str, ...] = VALIDATED) -> list[dict]:
    """Predicted illness ratio (target window / last two weeks) per pathogen, with the source rows behind it.
    Pass `coef` to apply the national model to a county's series (fitted at the same horizon).
    `quote_row(pathogen, monday, value)` returns the source's own line for a week (THL by default) and
    `unit` names what a pathogen's values count (default 'lab-confirmed cases'). `validated_for` lists the
    pathogens whose backtest beat 'no change' in that country; the others are held at today's level."""
    t = last_complete_week(today)
    coef = coef or fit_now(data, today, horizon)
    out = []
    for p, series in data.items():
        g = growth(series, t)
        if g is None:
            continue
        s, _ = seasonal(series, t, horizon=horizon)
        now = _two(series, t) or 0.0
        prev = _two(series, t - timedelta(weeks=2))
        validated = p in validated_for
        y_hat = coef[0] * g + coef[1] * s if validated else 0.0
        ratio = math.exp(y_hat)
        moves_stock = validated and (now + K) * ratio - K >= MIN_CASES
        week = t.isocalendar()
        start = t + timedelta(weeks=horizon - 1)
        out.append({
            "pathogen": p,
            "validated": validated,
            "last_complete_week": t,
            "forecast_start": start,
            "forecast_end": start + timedelta(days=13),
            "cases_last_2w": int(now),
            "cases_prev_2w": int(prev) if prev is not None else None,
            "predicted_ratio": round(ratio, 2),
            "ratio_used": round(ratio, 2) if moves_stock else 1.0,
            "surge_alert": is_alert(y_hat, now),
            "summary": f"{LABEL.get(p, p)}: {int(prev) if prev is not None else '?'} → {int(now)} {(unit or {}).get(p, 'lab-confirmed cases')} "
                       f"in the two weeks to {week[0]}-W{week[1]:02d}",
            "quote": "\n".join(quote_row(p, t - timedelta(weeks=k), series.get(t - timedelta(weeks=k))) for k in (3, 2, 1, 0)),
        })
    return out
