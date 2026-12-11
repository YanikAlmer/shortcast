"""Test rows of the Chronos-2 pilot (ARC-28) with the surge model's prediction per row.

Standard library only. The rule in docs/DECISIONS.md (8 Dec 2026) fixes the rows: exactly the test rows
of `surge_model.backtest` as the code builds them.

    Finland      backtest(thl_weekly.csv), rule rows = flu, RSV, COVID; rhinovirus and mycoplasma apart
    Switzerland  national: backtest(CH flu, RSV, COVID), as forecast_surge.run_bag
                 cantons:  backtest over the 26 cantons' flu and COVID pooled, as forecast_surge.canton_backtest

`surge_rows` walks the same seasons with the same training cut as `surge_model.backtest` and keeps each
row's prediction; `check_reproduces` compares its aggregates with backtest()'s own output.

    python -m experiments.chronos.rows      # prints the reproduction check per country
"""
from __future__ import annotations

import os
import subprocess
import sys
from dataclasses import dataclass, asdict
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "pipeline"))
import surge_model as m  # noqa: E402

from experiments.tslm import fetch_idd  # noqa: E402

FIXTURE = ROOT / "pipeline" / "fixtures" / "thl_weekly.csv"
CH_PATHOGENS = ("flu", "rsv", "covid")          # forecast_surge.BAG_PATHOGENS
CANTON_PATHOGENS = ("flu", "covid")             # forecast_surge.canton_backtest
BAG_VERSION = "20261202"                        # fixed in the rule


def data_root() -> Path:
    """data/ is gitignored and lives in the main checkout; a worktree finds it through git."""
    env = os.environ.get("SHORTCAST_DATA")
    if env:
        return Path(env)
    if (ROOT / "data" / "ch" / "idd").exists():     # a worktree's data/ holds only the few tracked files
        return ROOT / "data"
    common = subprocess.run(["git", "rev-parse", "--git-common-dir"], cwd=ROOT, capture_output=True,
                            text=True, check=True).stdout.strip()
    return (ROOT / common).resolve().parent / "data"


def idd_dir() -> Path:
    return data_root() / "ch" / "idd"


@dataclass
class TestRow:
    country: str        # FI | CH
    key: str            # series key: FI "flu"; CH "CH:flu", "ZH:covid"
    region: str
    pathogen: str
    t: date
    y: float
    surge: float        # the surge model's y_hat for this row
    now: float
    nxt: float | None
    dense: bool         # series' median in-season two-week count >= MIN_CASES
    in_rule: bool

    def id(self) -> str:
        return f"{self.country}|{self.key}|{self.t.isoformat()}"

    def as_dict(self) -> dict:
        d = asdict(self)
        d["t"] = self.t.isoformat()
        return d


def median_two(series: m.Series) -> float:
    """forecast_surge._median_two."""
    vals = sorted(v for v in (m._two(series, t) for t in series if m.in_season(t)) if v is not None)
    return vals[len(vals) // 2] if vals else 0.0


def surge_rows(data: dict[str, m.Series], horizon: int = 2, first_season: int = 2019) -> list[tuple[m.Row, float]]:
    """(row, y_hat) for every scored row of m.backtest(data, ..., horizon), all pathogens in `data`.
    Same loop as surge_model.backtest: walk-forward by season, training cut at the season start."""
    all_rows = [r for r in m.rows(data, horizon) if m.usable(r)]
    out = []
    last_season = max(m.season_of(r.t) for r in all_rows)
    for season in range(first_season, last_season + 1):
        if season == m.PANDEMIC_SEASON:
            continue
        start = date.fromisocalendar(season, 27, 1)
        train = [r for r in all_rows if r.y is not None and r.t + timedelta(weeks=horizon) < start]
        if len(train) < 50:
            continue
        coef = m.fit(train)
        for r in all_rows:
            if m.season_of(r.t) != season or r.y is None or not m.in_season(r.t):
                continue
            out.append((r, m.predict(coef, r)))
    return out


def load_fi() -> dict[str, m.Series]:
    return m.parse_thl(FIXTURE.read_text(encoding="utf-8"))


def load_ch(dest: Path | None = None) -> dict[str, dict[str, m.Series]]:
    """forecast_surge.load_bag(download=False): {region: {pathogen: series}} for flu, RSV, COVID."""
    dest = Path(dest or idd_dir())
    version = fetch_idd.data_version(dest)
    if version != BAG_VERSION:
        raise RuntimeError(f"BAG data version {version} in {dest}, the rule fixes {BAG_VERSION}")
    data = {r: {p: s for p, s in by_p.items() if p in CH_PATHOGENS} for r, by_p in fetch_idd.load(dest).items()}
    return {r: d for r, d in data.items() if d}


def fi_series(fi: dict[str, m.Series]) -> dict[str, m.Series]:
    return dict(fi)


def ch_series(ch: dict) -> dict[str, m.Series]:
    """Every Swiss series the surge model reads, keyed 'REGION:pathogen' (the G group)."""
    out = {f"CH:{p}": s for p, s in ch["CH"].items()}
    for c in fetch_idd.CANTONS:
        for p in CANTON_PATHOGENS:
            if p in ch.get(c, {}):
                out[f"{c}:{p}"] = ch[c][p]
    return out


def test_rows(country: str, horizon: int = 2, fi: dict | None = None, ch: dict | None = None) -> list[TestRow]:
    out: list[TestRow] = []
    if country == "FI":
        data = fi if fi is not None else load_fi()
        dense = {p: median_two(s) >= m.MIN_CASES for p, s in data.items()}
        for r, y_hat in surge_rows(data, horizon):
            out.append(TestRow("FI", r.pathogen, "FI", r.pathogen, r.t, r.y, y_hat, r.now, r.nxt,
                               dense[r.pathogen], r.pathogen in m.VALIDATED))
        return out
    data = ch if ch is not None else load_ch()
    national = data["CH"]
    for r, y_hat in surge_rows(national, horizon):
        out.append(TestRow("CH", f"CH:{r.pathogen}", "CH", r.pathogen, r.t, r.y, y_hat, r.now, r.nxt,
                           median_two(national[r.pathogen]) >= m.MIN_CASES, r.pathogen in m.VALIDATED))
    pooled = {k: s for k, s in ch_series(data).items() if not k.startswith("CH:")}
    dense = {k: median_two(s) >= m.MIN_CASES for k, s in pooled.items()}
    for r, y_hat in surge_rows(pooled, horizon):
        region, pathogen = r.pathogen.split(":")
        out.append(TestRow("CH", r.pathogen, region, pathogen, r.t, r.y, y_hat, r.now, r.nxt, dense[r.pathogen], True))
    return out


def mae(pairs) -> float:
    pairs = list(pairs)
    return sum(abs(a - b) for a, b in pairs) / max(len(pairs), 1)


def check_reproduces(country: str, horizon: int = 2, fi: dict | None = None, ch: dict | None = None) -> dict:
    """Our per-row predictions against surge_model.backtest's own aggregates (3 decimals, as it rounds)."""
    rows = test_rows(country, horizon, fi, ch)
    res = {}
    if country == "FI":
        data = fi if fi is not None else load_fi()
        groups = {"FI": (m.backtest(data, horizon=horizon), [r for r in rows if r.in_rule])}
    else:
        data = ch if ch is not None else load_ch()
        pooled = {k: s for k, s in ch_series(data).items() if not k.startswith("CH:")}
        groups = {"CH national": (m.backtest(data["CH"], horizon=horizon), [r for r in rows if r.region == "CH"]),
                  "CH cantons": (m.backtest(pooled, pathogens=tuple(pooled), horizon=horizon),
                                 [r for r in rows if r.region != "CH"])}
    for name, (bt, rs) in groups.items():
        ours = {"model": round(mae((r.y, r.surge) for r in rs), 3), "persistence": round(mae((r.y, 0.0) for r in rs), 3),
                "n": len(rs)}
        theirs = {"model": bt["scores"]["model"]["mae_log_ratio"], "persistence": bt["scores"]["persistence"]["mae_log_ratio"],
                  "n": bt["scores"]["model"]["n"]}
        res[name] = {"ours": ours, "backtest": theirs, "equal": ours == theirs}
    return res


def main() -> None:
    fi, ch = load_fi(), load_ch()
    for h in (2, 4):
        print(f"horizon {h}")
        for c in ("FI", "CH"):
            for name, r in check_reproduces(c, h, fi, ch).items():
                print(f"  {name:12s} ours {r['ours']}  backtest {r['backtest']}  equal={r['equal']}")


if __name__ == "__main__":
    main()
