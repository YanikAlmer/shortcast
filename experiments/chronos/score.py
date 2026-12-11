"""Score the Chronos-2 pilot (ARC-28) against the surge model. Rule: docs/DECISIONS.md, 8 Dec 2026.

    python -m experiments.chronos.score            # data/chronos/results.json + the tables as markdown

Needs numpy only (the main .venv is fine); reads data/chronos/pred_<variant>_<country>.jsonl.

Primary: mean absolute error on surge_model.target over the rule rows of each country, Chronos-2 `G`
against the surge model, paired bootstrap with ISO weeks as blocks (2,000 resamples, seed 20261206).
`G` replaces the surge model only if the 95% interval of the difference is entirely below zero in both
countries.
"""
from __future__ import annotations

import json
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path

import numpy as np

from experiments.chronos import backtest as B
from experiments.chronos import rows as R
from experiments.tslm.cases import direction
from experiments.tslm.score import macro_f1

SEED = 20261206
N_BOOT = 2000
VARIANTS = ("U", "G")
MAIN_VIRUSES = ("flu_a", "flu_b", "covid")


def load_preds(variant: str, country: str) -> dict[str, np.ndarray]:
    p = B.pred_path(variant, country)
    if not p.exists():
        return {}
    out = {}
    for line in p.read_text(encoding="utf-8").splitlines():
        if line.strip():
            d = json.loads(line)
            out[d["id"]] = np.array([d["q10"], d["q50"], d["q90"]]).T
    return out


def bootstrap_mae_diff(rows: list[R.TestRow], err_a: dict[str, float], err_b: dict[str, float],
                       n: int = N_BOOT, seed: int = SEED) -> dict:
    """mean(|err a| - |err b|) over rows, 95% interval from resampling ISO weeks (blocks) with replacement."""
    weeks = sorted({r.t for r in rows})
    idx = {w: i for i, w in enumerate(weeks)}
    sums, counts = np.zeros(len(weeks)), np.zeros(len(weeks))
    for r in rows:
        i = idx[r.t]
        sums[i] += abs(err_a[r.id()]) - abs(err_b[r.id()])
        counts[i] += 1
    rng = np.random.default_rng(seed)
    reps = np.empty(n)
    for k in range(n):
        pick = rng.integers(0, len(weeks), len(weeks))
        reps[k] = sums[pick].sum() / counts[pick].sum()
    lo, hi = np.percentile(reps, [2.5, 97.5])
    return {"diff": round(float(sums.sum() / counts.sum()), 4), "ci95": [round(float(lo), 4), round(float(hi), 4)],
            "n_rows": len(rows), "n_weeks": len(weeks), "below_zero": bool(hi < 0)}


def errors(rows: list[R.TestRow], preds: dict[str, np.ndarray], steps: tuple[int, int]) -> tuple[dict, dict]:
    """{row id: y_hat - y} and {row id: realised two-week sum inside the 10-90% band}."""
    err, inside = {}, {}
    for r in rows:
        q = preds.get(r.id())
        if q is None:
            continue
        t = B.to_target(q, r.now, steps)
        err[r.id()] = t["y_hat"] - r.y
        inside[r.id()] = r.nxt is not None and t["lo"] <= r.nxt <= t["hi"]
    return err, inside


def group_of(r: R.TestRow) -> str:
    where = "national" if r.region in ("FI", "CH") else "cantons"
    return f"{where}, {'>= 50' if r.dense else '< 50'} cases"


def mae(rs, err) -> float | None:
    vals = [abs(err[r.id()]) for r in rs if r.id() in err]
    return round(sum(vals) / len(vals), 3) if vals else None


def table(rows: list[R.TestRow], errs: dict[str, dict], keyfn) -> list[dict]:
    groups = defaultdict(list)
    for r in rows:
        groups[keyfn(r)].append(r)
    out = []
    for g in sorted(groups):
        rs = groups[g]
        out.append({"group": g, "n": len(rs), **{name: mae(rs, e) for name, e in errs.items()}})
    return out


def score_country(country: str, fi=None, ch=None) -> dict:
    res = {}
    for h, steps in ((2, (1, 2)), (4, (3, 4))):
        rows = R.test_rows(country, h, fi, ch)
        preds = {v: load_preds(v, country) for v in VARIANTS}
        errs = {"surge": {r.id(): r.surge - r.y for r in rows}, "no_change": {r.id(): -r.y for r in rows}}
        bands = {}
        for v in VARIANTS:
            errs[v], bands[v] = errors(rows, preds[v], steps)
        rule = [r for r in rows if r.in_rule]
        missing = {v: sum(r.id() not in errs[v] for r in rule) for v in VARIANTS}
        block = {
            "n_rule_rows": len(rule), "missing_predictions": missing,
            "mae": {name: mae(rule, e) for name, e in errs.items()},
            "by_pathogen": table(rule, errs, lambda r: r.pathogen),
            "by_count_group": table(rule, errs, group_of),
            "by_pathogen_and_group": table(rule, errs, lambda r: f"{r.pathogen} | {group_of(r)}"),
            "band_10_90": {v: round(sum(bands[v][r.id()] for r in rule if r.id() in bands[v]) /
                                    max(sum(r.id() in bands[v] for r in rule), 1), 3) for v in VARIANTS},
        }
        apart = [r for r in rows if not r.in_rule]
        if apart:
            block["outside_rule"] = table(apart, errs, lambda r: r.pathogen)
        if not any(missing.values()):
            block["bootstrap"] = {f"{v}_minus_surge": bootstrap_mae_diff(rule, errs[v], errs["surge"]) for v in VARIANTS}
        res[f"h{h}"] = block
    return res


def score_ww() -> dict:
    """Direction macro-F1 and MAE on experiments/tslm/ww_cases' usable test cases: C, G and U."""
    cases = B.ww_test_cases()
    pc = load_preds("C", "CH")
    pg, pu = load_preds("G", "CH"), load_preds("U", "CH")
    base_file = R.data_root() / "tslm" / "ww" / "baselines.json"
    base = json.loads(base_file.read_text(encoding="utf-8"))["groups"] if base_file.exists() else {}
    out = {}
    for name, sel in (("flu A + flu B + SARS-CoV-2", lambda c: c["virus"] in MAIN_VIRUSES),
                      ("rsv", lambda c: c["virus"] == "rsv")):
        cs = [c for c in cases if sel(c)]
        g = {}
        for v, preds, pid in (("C", pc, lambda c: c["id"]),
                              ("G", pg, lambda c: f"CH|{B.ww_key(c)}|{(date.fromisoformat(c['day_end']) - timedelta(days=6)).isoformat()}"),
                              ("U", pu, lambda c: f"CH|{B.ww_key(c)}|{(date.fromisoformat(c['day_end']) - timedelta(days=6)).isoformat()}")):
            pairs, abs_err = [], []
            for c in cs:
                q = preds.get(pid(c))
                if q is None:
                    continue
                now = c["w16"][-1] + c["w16"][-2]
                y_hat = B.to_target(q, now, (1, 2))["y_hat"]
                pairs.append((c["cases_2w"], direction(y_hat)))
                abs_err.append(abs(y_hat - c["cases_2w_log_ratio"]))
            g[v] = {"n": len(pairs), "macro_f1": round(macro_f1(pairs), 4) if pairs else None,
                    "mae": round(sum(abs_err) / len(abs_err), 3) if abs_err else None}
        for m in ("LR cases", "LR cases+WW lag7", "surge model", "no change"):
            if name in base and m in base[name]:
                g[m] = {"n": base[name][m]["n"], "macro_f1": base[name][m]["macro_f1"]}
        out[name] = {"cases": len(cs), "models": g}
    return out


def compute_summary() -> dict:
    d = B.out_dir()
    out = {}
    for f in sorted(d.glob("compute_*.json")):
        out[f.stem.removeprefix("compute_")] = json.loads(f.read_text(encoding="utf-8"))
    dl = d / "model_download.json"
    if dl.exists():
        out["model"] = json.loads(dl.read_text(encoding="utf-8"))
    return out


def run() -> dict:
    fi, ch = R.load_fi(), R.load_ch()
    res = {"rule": "docs/DECISIONS.md, 8 Dec 2026 (ARC-28)", "seed": SEED, "resamples": N_BOOT,
           "FI": score_country("FI", fi=fi), "CH": score_country("CH", ch=ch), "wastewater": score_ww(),
           "compute": compute_summary()}
    boots = [res[c]["h2"].get("bootstrap", {}).get("G_minus_surge") for c in ("FI", "CH")]
    if all(boots):
        passed = all(b["below_zero"] for b in boots)
        worse = all(b["ci95"][0] > 0 for b in boots)
        res["outcome"] = {"passes": passed, "FI": boots[0], "CH": boots[1],
                          "verdict": ("Chronos-2 G beats the surge model in both countries" if passed else
                                      "Chronos-2 G is worse than the surge model in both countries; the surge model stays" if worse else
                                      "a pretrained forecaster ties our small regression; the surge model stays")}
    (B.out_dir() / "results.json").write_text(json.dumps(res, indent=2), encoding="utf-8")
    return res


def fmt(v) -> str:
    return "-" if v is None else f"{v:.3f}" if isinstance(v, float) else str(v)


def markdown(res: dict) -> str:
    lines = []
    for h in ("h2", "h4"):
        lines.append(f"\n### {'Two weeks (primary)' if h == 'h2' else 'Four weeks (weeks 3-4, secondary)'}\n")
        lines.append("| Country | Group | Rows | Surge model | No change | Chronos-2 U | Chronos-2 G |")
        lines.append("|---|---|---:|---:|---:|---:|---:|")
        for c in ("FI", "CH"):
            b = res[c][h]
            m = b["mae"]
            lines.append(f"| {c} | **all rule rows** | {b['n_rule_rows']} | {fmt(m['surge'])} | {fmt(m['no_change'])} | {fmt(m['U'])} | **{fmt(m['G'])}** |")
            for key in ("by_pathogen", "by_count_group"):
                for t in b[key]:
                    lines.append(f"| {c} | {t['group']} | {t['n']} | {fmt(t['surge'])} | {fmt(t['no_change'])} | {fmt(t['U'])} | {fmt(t['G'])} |")
            for t in b.get("outside_rule", []):
                lines.append(f"| {c} | {t['group']} (outside the rule) | {t['n']} | {fmt(t['surge'])} | {fmt(t['no_change'])} | {fmt(t['U'])} | {fmt(t['G'])} |")
        lines.append("\n| Country | Difference | Mean | 95% interval | Weeks | Entirely below 0 |")
        lines.append("|---|---|---:|---|---:|---|")
        for c in ("FI", "CH"):
            for k, b in res[c][h].get("bootstrap", {}).items():
                lines.append(f"| {c} | {k.replace('_minus_surge', '')} minus surge | {b['diff']:+.4f} | "
                             f"[{b['ci95'][0]:+.4f}, {b['ci95'][1]:+.4f}] | {b['n_weeks']} | {'yes' if b['below_zero'] else 'no'} |")
        lines.append("\n| Country | Realised sum inside 10-90% band, U | G |")
        lines.append("|---|---:|---:|")
        for c in ("FI", "CH"):
            bb = res[c][h]["band_10_90"]
            lines.append(f"| {c} | {bb['U']:.1%} | {bb['G']:.1%} |")
    lines.append("\n### Wastewater test cases (Switzerland, direction in two weeks)\n")
    lines.append("| Cases | Model | n | Macro-F1 | MAE |")
    lines.append("|---|---|---:|---:|---:|")
    for g, d in res["wastewater"].items():
        for mname, s in d["models"].items():
            lines.append(f"| {g} | {mname} | {s['n']} | {fmt(s.get('macro_f1'))} | {fmt(s.get('mae'))} |")
    return "\n".join(lines)


def main() -> None:
    res = run()
    print(markdown(res))
    if "outcome" in res:
        print("\n" + json.dumps(res["outcome"], indent=2))


if __name__ == "__main__":
    main()
