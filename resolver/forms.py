"""The table of form names, as the resolver uses it. The table itself is `early_warning/forms.py`, shared with the
stock-up list (ARC-77); this module keeps the names `resolver.forms.FORMS`, `KEY`, `mapped`, `canon`,
`same_form` and `coverage`, and the command that prints the coverage:

    python -m resolver.forms [YYYY-MM-DD]     # register of that BWL snapshot (default: the newest)
"""
from __future__ import annotations

from early_warning.forms import FORMS, KEY, _norm, canon, coverage, mapped, same_form

__all__ = ["FORMS", "KEY", "_norm", "canon", "coverage", "mapped", "same_form", "main"]


def main() -> None:
    import datetime as dt
    import sys

    from resolver import data
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    snap = data.snapshot(dt.date.fromisoformat(sys.argv[1]) if len(sys.argv) > 1 else None)
    c = coverage(snap.register)
    print(f"Register of {snap.register_date}: {c['packs']} packs, {c['names_in_register']} distinct form names.")
    print(f"Table: {c['names_in_table']} names under {c['keys']} keys ({c['keys_with_several_names']} keys hold more than one name).")
    print(f"Mapped: {c['packs_mapped']} packs ({c['packs_mapped'] / c['packs']:.1%}), {c['names_in_table_seen']} names.")
    print(f"Not mapped: {c['packs_unmapped']} packs ({c['packs_unmapped'] / c['packs']:.1%}); "
          f"no form name: {c['packs_without_form']} packs.")
    print("Most common names that are not in the table:")
    for n, k in c["unmapped_most_common"]:
        print(f"  {k:5d}  {n}")


if __name__ == "__main__":
    main()
