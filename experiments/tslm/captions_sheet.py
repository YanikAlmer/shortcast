"""Blind grading sheet for the captions (opentslm-plan.md, section 4 "Measures", task T5).

    python -m experiments.tslm.captions_sheet            # data/tslm/captions.csv and captions_key.csv

One row per caption from every pred_<reader>__caption.jsonl, shuffled with a fixed seed, with the
reader's name replaced by an item code. Two people fill in the four yes/no columns on 20 captions each.
captions_key.csv maps the item code back to the reader; keep it closed while grading.
"""
from __future__ import annotations

import argparse
import csv
import random
from pathlib import Path

from experiments.tslm.score import DATA, by_id, prediction_files, read_jsonl

SEED = 20261206
QUESTIONS = ("direction_right", "peak_mentioned_if_in_window", "no_number_not_in_data", "usable_for_pharmacist")


def build_sheet(d: Path, seed: int = SEED) -> tuple[list[dict], list[dict]]:
    cases = by_id(read_jsonl(Path(d) / "caption_cases.jsonl"))
    items = []
    for reader, kinds in prediction_files(d).items():
        if "caption" not in kinds:
            continue
        for i, row in by_id(read_jsonl(kinds["caption"])).items():
            if i in cases and isinstance(row.get("answer"), str):
                items.append((reader, cases[i], row["answer"]))
    items.sort(key=lambda x: (x[1]["id"], x[0]))
    random.Random(seed).shuffle(items)
    sheet, key = [], []
    for n, (reader, case, text) in enumerate(items, 1):
        code = f"C{n:03d}"
        sheet.append({"item": code, "case": case["id"], "unit": case.get("unit", ""),
                      "last_16_weeks": " ".join(str(v) for v in case["w16"]),
                      "last_64_weeks": " ".join(str(v) for v in case["w64"]),
                      "caption": text, **{q: "" for q in QUESTIONS}})
        key.append({"item": code, "reader": reader, "case": case["id"]})
    return sheet, key


def write_csv(path: Path, rows: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8-sig", newline="") as f:   # BOM so Excel reads umlauts
        if rows:
            w = csv.DictWriter(f, fieldnames=list(rows[0]))
            w.writeheader()
            w.writerows(rows)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--dir", type=Path, default=DATA)
    ap.add_argument("--out", type=Path, default=DATA)
    args = ap.parse_args()
    sheet, key = build_sheet(args.dir)
    write_csv(args.out / "captions.csv", sheet)
    write_csv(args.out / "captions_key.csv", key)
    print(f"{len(sheet)} captions -> {args.out / 'captions.csv'} (key: captions_key.csv)")


if __name__ == "__main__":
    main()
