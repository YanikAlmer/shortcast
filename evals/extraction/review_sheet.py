"""Writes REVIEW_SHEET.md: 15 extraction cases for a person (ideally a pharmacist) to check the labels against.

    python -m evals.extraction.review_sheet
"""
from __future__ import annotations

from pathlib import Path

from evals.extraction.eval import load_cases

PICK = ["bfarm-LE2026004486", "bfarm-LE2026002896", "bfarm-LE2026004174", "bfarm-LE2026000473", "bfarm-LE2026003881",
        "bwl-40310980", "bwl-5097f89e", "bwl-3851b860", "bwl-061168f9", "bwl-01a1d022",
        "page-ansm-diprostene", "page-ansm-benzathine", "page-aifa-carboplatino", "page-basg-imurek", "page-bfarm-depotpenicillin"]


def show(v: list) -> str:
    return " or ".join("no date / not stated" if x is None else str(x) for x in v)


def main() -> None:
    cases = {c["id"]: c for c in load_cases()}
    out = ["# Extraction labels: check sheet", "",
           "The labels in `cases.jsonl` were written by the author of the eval, not by a pharmacist. Please check these 15.",
           "For each case, read the text at the link (or in `cases.jsonl`) and tick or correct each field.",
           "Corrections are listed as label errors in the next report; the frozen case file is not edited after a scored run.", "",
           "Reasons: manufacturing_problem, discontinuation, export_ban, foreign_shortage, regulator_rule, demand_surge, recall, other.",
           "Where the text states no cause, `other` and `foreign_shortage` are both accepted.", ""]
    for i, cid in enumerate(PICK, 1):
        c = cases[cid]
        lab = c["label"]
        excerpt = (c["item"]["title"] + " — " + c["item"]["text"]).replace("\n", " · ")[:500]
        out += [f"## {i}. `{cid}` ({c['lang']})", "", f"Source: {c['source']}. <{c['item']['url']}>", "", f"> {excerpt}", "",
                "| Field | Label | OK? | Correction |", "|---|---|---|---|",
                f"| Substance (INN, English) | {show(lab['substance'])} | ☐ | |",
                f"| Expected end | {show(lab['expected_end'])} | ☐ | |",
                f"| Reason | {show(lab['kind'])} | ☐ | |",
                f"| Country | {show(lab['country'])} | ☐ | |", "",
                "Checked by: ________  Date: ________", ""]
    Path(__file__).with_name("REVIEW_SHEET.md").write_text("\n".join(out), encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
