"""The resolver's tools: narrow, read-only, each answering one question about one pack.

  get_shortage(gtin)            BWL's reports: is the pack listed, since when, the announced end, BWL's remark;
                                other packs of the substance that are listed
  get_forecast(gtin)            BWL's announced end read with its track record (predict_ch.calibrated): how many
                                past reports with such a date were still short after 30 and 90 days
  find_interchangeable(gtin)    Swissmedic's register: other authorised packs of the same substance (same ATC code
                                and same declared substances), grouped by what the register can show (same strength
                                and form / other / not comparable), the closest first, each marked when it is on
                                BWL's list itself or was reported withdrawn
  check_partial_quantity(gtin)  BWL's substance list for partial quantities (the copy in the rules assistant's corpus)
  search_guidance(question)     the rules assistant's search over official documents (rag.search): passages to quote
  check_foreign_pack(gtin)      cannot be answered by a program: says why and where the pharmacist looks by hand

Every result is a dict that goes to the model as JSON and into the run log unchanged. Each one names its
source (label, URL, date). A tool that cannot answer raises ToolError; the harness hands the message to the
model as text ("what went wrong, what to try").

Nothing here calls swissmedic.ch, drugshortage.ch or any other website. search_guidance reads the project's
database (the ch_rag_* tables) through rag.search.
"""
from __future__ import annotations

import re

import pandas as pd

from resolver import forms
from resolver.data import BWL_CUBE, BWL_LABEL, PLACEHOLDER_YEAR, REGISTER_LABEL, REGISTER_URL, Snapshot

GTIN = re.compile(r"7680\d{9}")
MAX_SAME, MAX_OTHER, MAX_UNKNOWN = 12, 10, 10
PASSAGE_CHARS = 1700
SWISSMEDIC_OOS_PAGE = ("https://www.swissmedic.ch/swissmedic/de/home/humanarzneimittel/marktueberwachung/"
                       "out-of-stock.html")
TOOLS = ("get_shortage", "get_forecast", "find_interchangeable", "check_partial_quantity", "search_guidance",
         "check_foreign_pack")
NOT_VERIFIED = ("The register lists authorised packs. It does not say whether a pack is on the market, on the "
                "Spezialitätenliste or in stock at the wholesaler: the pharmacist checks that.")


class ToolError(Exception):
    """A tool could not answer. The message says what went wrong and what to try."""


def _day(x) -> str | None:
    return None if x is None or pd.isna(x) else pd.Timestamp(x).strftime("%Y-%m-%d")


def _s(x) -> str:
    return "" if x is None or (isinstance(x, float) and pd.isna(x)) else str(x)


def _pack(snap: Snapshot, gtin: str) -> pd.Series:
    gtin = (gtin or "").strip()
    if not GTIN.fullmatch(gtin):
        raise ToolError(f"'{gtin}' is not a Swiss GTIN (13 digits starting with 7680). Use the GTIN you were given.")
    p = snap.pack(gtin)
    if p is None:
        raise ToolError(f"GTIN {gtin} is not in Swissmedic's register of {snap.register_date}. Check the number; "
                        f"a pack that is not authorised has no register entry.")
    return p


def _col(row, name: str):
    """A register column that older frames (the unit tests' made-up register) may not have."""
    v = row.get(name) if isinstance(row, pd.Series) else getattr(row, name, None)
    return None if v is None or (isinstance(v, float) and pd.isna(v)) else v


def substance_key(row) -> str:
    """The pack's declared substances as one comparable text (early_warning.stockup.substance_key)."""
    from early_warning.stockup import substance_key as key
    return _s(_col(row, "substance_key")) or key(_s(_col(row, "substance")))


def _pack_brief(p: pd.Series) -> dict:
    """The short pack. `strength_source` says where the strength comes from: 'name' (stated with its unit),
    'name_and_register' (a bare number the register's declaration confirms) or 'register' (the name has none;
    the declared amount of a single-dose solid form). `declared` is the register's declaration as one line."""
    return {"gtin": p.gtin, "name": p["name"], "pack_size": _s(p.pack_size), "holder": _s(p.holder),
            "substance": _s(p.substance), "atc": _s(p.atc), "strength": _s(p.strength) or None,
            "form": _s(p.form), "dispensing_category": _s(p.dispensing),
            "strength_source": _s(_col(p, "strength_source")) or ("name" if _s(p.strength) else None),
            "declared": _s(_col(p, "declared_text")) or None}


def _end(r: pd.Series) -> tuple[str | None, str]:
    if pd.isna(r.expected):
        return None, "BWL gives no expected end."
    if r.expected.year >= PLACEHOLDER_YEAR:
        return None, f"BWL's end date is {_day(r.expected)}, the placeholder it writes when no date is known."
    return _day(r.expected), f"BWL's expected end: {_day(r.expected)}."


def _obs_url(r: pd.Series) -> str:
    return r.obs if isinstance(r.obs, str) and r.obs.startswith("http") else BWL_CUBE


def _withdrawn(remark: str) -> bool:
    from predict_ch.duration import WITHDRAWN
    return bool(WITHDRAWN.search(remark or ""))


def _available(remark: str) -> bool:
    """BWL's remark says the pack can be delivered ("Wieder lieferbar", "Aktuell lieferbar") and nothing that
    predict_ch reads first (a withdrawal, compulsory stock, another supplier, limited delivery)."""
    from predict_ch.duration import remark_of
    return remark_of(remark or "") == "available"


def shortage_state(snap: Snapshot, gtin: str) -> tuple[str, pd.Series | None]:
    """(status, the report row). The status is one of

      open              BWL lists a report for the pack that has started
      announced         its report starts after the snapshot day
      closed_withdrawn  BWL reported the product as withdrawn from the market at any time in the copy, and the
                        pack has no open report today. The report can have left BWL's list long ago
      closed_back       BWL shows the report as closed and its remark says the pack is available
      closed_unclear    BWL shows the report as closed with another remark ("Bei anderen Anbietern beziehen",
                        compulsory stock, "In Abklärung"): it does not say the pack is back (27 of the 100
                        closures in the copy), so the ladder stays
      not_listed        no report for the pack
    """
    own = snap.open[snap.open.gtin == gtin]
    if len(own):
        r = own.sort_values("start").iloc[0]
        future = pd.notna(r.start) and r.start.date() > snap.bwl_day
        return ("announced" if future else "open"), r
    gone = snap.withdrawal(gtin)
    if gone is not None:
        return "closed_withdrawn", gone
    done = snap.closed[snap.closed.gtin == gtin]
    if len(done):
        r = done.iloc[0]
        if _withdrawn(_s(r.remark)):
            return "closed_withdrawn", r
        return ("closed_back" if _available(_s(r.remark)) else "closed_unclear"), r
    return "not_listed", None


def _withdrawal_brief(r: pd.Series) -> dict:
    return {"remark": _s(r.remark).strip() or None, "from": _day(r.start), "last_listed": _day(r.validFrom),
            "source_url": _obs_url(r)}


def get_shortage(snap: Snapshot, gtin: str) -> dict:
    p = _pack(snap, gtin)
    status, r = shortage_state(snap, p.gtin)
    out = {"pack": _pack_brief(p), "bwl_snapshot": snap.bwl_day.isoformat(), "status": status,
           "source": {"label": BWL_LABEL, "url": BWL_CUBE, "date": snap.bwl_day.isoformat()}}
    if r is not None:
        end, end_text = _end(r)
        out.update({"since": _day(r.start), "expected_end": end, "expected_end_note": end_text,
                    "bwl_remark": _s(r.remark).strip() or None, "last_updated": _day(r.updated),
                    "packs_in_report": [g.strip() for g in _s(snap.bwl[snap.bwl.rid == r.rid].gtin.iloc[-1]).split(",")
                                        if g.strip()]})
        out["source"]["url"] = _obs_url(r)
        listed_until = r.validFrom.date() if pd.notna(r.get("validFrom")) else snap.bwl_day
        if status == "closed_back":
            out["note"] = "BWL shows this report as closed and its remark says the pack is available again."
        elif status == "closed_unclear":
            out["note"] = ("BWL shows this report as closed. Its remark does not say the pack is available again, "
                           "so the pack may still be short.")
        elif status == "closed_withdrawn" and listed_until < snap.bwl_day:
            out["last_listed"] = listed_until.isoformat()
            out["note"] = (f"BWL reported this product as withdrawn from the market. The report is no longer on "
                           f"BWL's list (last listed {listed_until.isoformat()}).")
        elif status == "closed_withdrawn":
            out["note"] = "BWL shows this report as closed because the product leaves the market."
        elif _withdrawn(_s(r.remark)):
            out["note"] = "BWL's remark says the product is withdrawn or its distribution ends."
        other = snap.withdrawal(p.gtin) if status in ("open", "announced") else None
        if other is not None and other.rid != r.rid:
            out["withdrawal_report"] = _withdrawal_brief(other)
            out["note"] = (f"BWL also reported this product as withdrawn from the market"
                           + (f" from {_day(other.start)}" if _day(other.start) else "")
                           + f", in another report (last listed {_day(other.validFrom)}).")
    else:
        covered = p.atc in snap.notifiable
        out["bwl_covers_substance"] = covered
        out["note"] = ("No open BWL report for this pack. BWL lists vital medicines only; this substance is "
                       + ("one of them, so a shortage would have to be reported there."
                          if covered else "not among them, so the missing report says nothing about availability."))
    others = snap.open[(snap.open.atc == p.atc) & (snap.open.gtin != p.gtin)]
    names = snap.register.set_index("gtin")["name"]
    out["other_listed_packs_of_substance"] = [
        {"gtin": o.gtin, "name": names.get(o.gtin, o.name), "since": _day(o.start)}
        for o in others.drop_duplicates("gtin").sort_values("gtin").head(12).itertuples(index=False)]
    return out


NO_OPEN_REPORT = "No forecast: the table describes open BWL reports, and this pack has none."
FORECAST_NOTE = "A count of past reports, not a date. It says nothing about which alternative to use."
FACT_NOTE = "A fact from BWL's report, not a forecast."


def get_forecast(snap: Snapshot, gtin: str) -> dict:
    """The calibrated reading of BWL's date: for the pack's open report, how many past reports whose date lay
    after (or before) 30 and 90 days were still short then. A withdrawal or a report without an end date is
    stated as a fact, with no share. The logistic model in predict_ch/duration.py was tested against this table
    and did not beat it on new reports (docs/course/model-audit-switzerland.md, section 2); it is not shown."""
    from predict_ch.calibrated import accuracy_text, describe
    p = _pack(snap, gtin)
    status, r = shortage_state(snap, p.gtin)
    src = {"label": "BWL's announced end dates and how past BWL reports turned out (predict_ch.calibrated)",
           "url": BWL_CUBE, "date": snap.bwl_day.isoformat()}
    if status not in ("open", "announced"):
        return {"gtin": p.gtin, "forecast": None, "source": src, "note": NO_OPEN_REPORT}
    # A withdrawal BWL reported for the pack in another report counts here too: the open report's end date is
    # then not a return date (Moxifloxacin-Mepha: open to 13 Dec 2026, withdrawn from 14 Dec 2026).
    gone = snap.withdrawal(p.gtin)
    remark = _s(r.remark) if gone is None or _withdrawn(_s(r.remark)) else f"{_s(r.remark)}  {_s(gone.remark)}"
    f = describe(snap.calibrated(), r.expected, remark, pd.Timestamp(snap.bwl_day))
    end, end_text = _end(r)
    dated = f["status"] == "dated"
    return {"gtin": p.gtin, "source": src,
            "forecast": {"basis": "calibrated_bwl_date", "status": f["status"], "horizons": f["horizons"],
                         "text": f["text"], "counted_from": snap.bwl_day.isoformat()},
            "announced_end": end, "announced_end_note": end_text,
            "accuracy": accuracy_text(snap.new_report_scores()) if dated else "",
            "note": FORECAST_NOTE if dated else FACT_NOTE}


_VOLUME = re.compile(r"\d[\d.]*\s?(?:ml|l)", re.I)        # "100 ml": a stated volume. A bare "ml" is "per ml"


def same_strength(a: str | None, b: str | None) -> str | None:
    """'same' when the register shows the same strength for both packs, 'notation' when one name gives the
    amount alone and the other the same amount in a stated volume ('500 mg' and '500 mg/100 ml'), else None.
    A combination ('25 mg/100 mg') and a concentration per ml ('10 mg/ml') only match themselves."""
    a, b = (_s(a)).strip().lower(), (_s(b)).strip().lower()
    if not a or not b:
        return None
    if a == b:
        return "same"
    pa, pb = [x.strip() for x in a.split("/")], [x.strip() for x in b.split("/")]
    if pa[0] != pb[0] or {len(pa), len(pb)} != {1, 2}:
        return None
    rest = (pa if len(pa) == 2 else pb)[1]
    return "notation" if _VOLUME.fullmatch(rest) else None


def strength_match(p, c) -> str | None:
    """same_strength() of two register rows, unless the register contradicts it: when both packs declare the
    substance with amounts and no amount is common to both, the names agree on a number that does not mean the
    same thing ('25 ug/h' patches with 4.2 mg and 2.75 mg of fentanyl), and the packs are not the same strength."""
    from early_warning.stockup import declared_differ
    how = same_strength(_col(p, "strength"), _col(c, "strength"))
    return None if how and declared_differ(_col(p, "declared"), _col(c, "declared")) else how


def closeness(p: pd.Series, c) -> tuple[int, str, bool]:
    """(rank, strength match, same form) of pack c against the short pack p. Rank 0 is the closest:
    0 same strength and form, 1 same strength, 2 same amount in another notation and same form, 3 same amount
    in another notation, 4 same form, 5 the rest."""
    st = strength_match(p, c)
    fm = forms.same_form(_s(p.form_key), _s(c.form_key))
    rank = {("same", True): 0, ("same", False): 1, ("notation", True): 2, ("notation", False): 3,
            (None, True): 4, (None, False): 5}[(st, fm)]
    return rank, (st or ("unknown" if not _s(c.strength) or not _s(p.strength) else "other")), fm


def other_form(a: str | None, b: str | None) -> bool:
    """Both form names are in the table and name different forms. A name the table does not know may still be the
    same form, so it is never "clearly another form"."""
    return forms.mapped(a) and forms.mapped(b) and forms.canon(a) != forms.canon(b)


def _declared_names(row) -> list[str]:
    return sorted(x.strip().lower() for x in re.split(r"[,;]", _s(_col(row, "substance"))) if x.strip())


def _group(df: pd.DataFrame, p: pd.Series, listed: set[str], cap: int, gone: frozenset[str] | set[str] = frozenset()) -> dict:
    """The group's packs, closest to the short pack first; then packs that can be offered (not on BWL's list,
    not reported withdrawn) before the others; then packs of the short pack's own dispensing category and pack
    size; then by holder and name. Cut at `cap`. The result says how many packs the group has, how many of them
    can be offered and how many were cut."""
    rows = []
    for c in df.itertuples(index=False):
        rank, st, fm = closeness(p, c)
        out = c.gtin in listed or c.gtin in gone
        rows.append((rank, out, _s(c.dispensing) != _s(p.dispensing), _s(c.pack_size) != _s(p.pack_size), _s(c.holder), c.name, c.gtin,
                     {"gtin": c.gtin, "name": c.name, "pack_size": _s(c.pack_size), "holder": _s(c.holder),
                      "strength": _s(c.strength) or None, "form": _s(c.form), "same_holder": c.holder_key == p.holder_key,
                      "on_bwl_list": c.gtin in listed, "strength_match": st, "same_form": fm,
                      "withdrawn": c.gtin in gone, "dispensing_category": _s(c.dispensing),
                      "declared": _s(_col(c, "declared_text")) or None,
                      "strength_source": _s(_col(c, "strength_source")) or ("name" if _s(c.strength) else None),
                      "same_declaration": _declared_names(c) == _declared_names(p)}))
    rows.sort(key=lambda r: r[:7])
    shown = rows[:cap]
    out = {"total": len(rows), "on_bwl_list": sum(1 for r in rows if r[7]["on_bwl_list"]),
           "withdrawn": sum(1 for r in rows if r[7]["withdrawn"]), "available": sum(1 for r in rows if not r[1]),
           "shown": len(shown), "cut": len(rows) - len(shown), "packs": [r[7] for r in shown]}
    if out["cut"]:
        out["cut_note"] = (f"{out['cut']} more packs of this group are not shown. The ones shown are the closest to the "
                           f"short pack; no pack that is cut is closer than one that is shown.")
    return out


def same_substance(snap: Snapshot, p: pd.Series) -> tuple[pd.DataFrame, int]:
    """(the other packs of the same substance, how many packs with the pack's ATC code were left out).

    Same substance means the same ATC code and the same set of declared active substances. An ATC code alone can
    cover several substances (B02BD02 holds lonoctocog alfa, turoctocog alfa pegol, human factor VIII and seven
    more) and says nothing about a solvent (Rocephin i.m. declares lidocaine, Rocephin i.v. does not). A pack
    without a declaration matches nothing."""
    reg = snap.register
    sib = reg[(reg.atc == p.atc) & (reg.gtin != p.gtin)]
    if not _s(p.atc):
        return sib.iloc[0:0], 0
    key = substance_key(p)
    keys = sib.substance_key if "substance_key" in sib.columns else sib.apply(substance_key, axis=1)
    keep = sib[(keys == key).to_numpy()] if key and len(sib) else sib.iloc[0:0]
    return keep, len(sib) - len(keep)


def interchangeable_groups(snap: Snapshot, p: pd.Series) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """(same strength and form, other strength or form, not comparable): the other packs of the same substance
    (same_substance). The strength is the one early_warning.stockup.strength gives; two packs with the same
    strength whose declarations contradict each other are not the same strength (strength_match). Forms are
    compared through the table in resolver/forms.py (German, French and Italian names of one form; a name the
    table does not know only equals itself). 'not comparable' holds the packs where either pack has no strength
    and the form may be the same; a pack whose form is clearly another (other_form) is 'other strength or form'
    whatever its strength (ARC-128)."""
    sib, _ = same_substance(snap, p)
    own_fk = _s(p.form_key)
    elsewhere = sib.form_key.map(lambda fk: other_form(own_fk, _s(fk))).astype(bool) if len(sib) else sib.gtin.isna()
    if not _s(p.strength):
        return sib.iloc[0:0], sib[elsewhere], sib[~elsewhere]
    has = sib.strength.map(lambda v: bool(_s(v))).astype(bool) if len(sib) else sib.gtin.isna()
    known = sib[has]
    own = forms.canon(own_fk)
    is_same = [own is not None and forms.canon(_s(c.form_key)) == own and strength_match(p, c) == "same"
               for c in known.itertuples(index=False)]
    same = known[is_same] if len(known) else known
    other = sib[(has | elsewhere) & ~sib.index.isin(same.index)]
    return same, other, sib[~has & ~elsewhere]


def find_interchangeable(snap: Snapshot, gtin: str) -> dict:
    p = _pack(snap, gtin)
    if not _s(p.atc):
        raise ToolError(f"The register gives no ATC code for {p['name']}, so packs of the same substance cannot "
                        f"be found by code. Nothing else to try with this tool.")
    listed, gone = set(snap.open.gtin), snap.gone()
    same, other, unknown = interchangeable_groups(snap, p)
    out = {"pack": _pack_brief(p), "pack_on_bwl_list": p.gtin in listed,
           "same_strength_and_form": _group(same, p, listed, MAX_SAME, gone),
           "other_strength_or_form": _group(other, p, listed, MAX_OTHER, gone),
           "not_comparable": _group(unknown, p, listed, MAX_UNKNOWN, gone),
           "other_substance_same_atc": same_substance(snap, p)[1],
           "how_grouped": ("Same substance means the same ATC code and the same declared active substances (salt "
                           "and hydrate words aside); packs with the same ATC code that declare other substances "
                           "are left out and counted in other_substance_same_atc. Strength is read from the "
                           "register name by a program; a bare number counts only when the register's declared "
                           "amount confirms it, and two packs whose declared amounts contradict each other are not "
                           "the same strength. Forms are compared through a table of form names in German, French "
                           "and Italian; a name the table does not know only equals itself. 'not_comparable' holds "
                           "packs where a name gives no strength and the form may be the same: they are to be "
                           "compared by hand. A pack whose form is clearly another is under other_strength_or_form "
                           "even without a strength. A pack marked on_bwl_list or withdrawn cannot be offered. Each "
                           "group lists the closest packs first (same strength, then the same amount in another "
                           "notation, then the same form), then packs of the short pack's own dispensing category "
                           "and pack size, and says how many it cut."),
           "form_in_table": forms.mapped(_s(p.form_key)),
           "not_verified": NOT_VERIFIED,
           "source": {"label": REGISTER_LABEL, "url": REGISTER_URL, "date": snap.register_date}}
    if not _s(p.strength):
        out["note"] = ("This pack's register name gives no strength, so no pack can be confirmed as the same "
                       "strength: the packs under not_comparable are to be compared by hand.")
    return out


def check_partial_quantity(snap: Snapshot, gtin: str) -> dict:
    p = _pack(snap, gtin)
    pl = snap.partial
    entry = pl["entries"].get(_s(p.atc))
    return {"gtin": p.gtin, "atc": _s(p.atc), "substance": _s(p.substance), "on_list": entry is not None,
            "list_entry": entry, "list_valid_from": pl["valid_from"], "passage": pl["chunk_id"],
            "note": ("The list names substances, not packs or forms. The conditions for dispensing and billing a "
                     "partial quantity are in the official guidance (search_guidance)."
                     if entry else "This substance is not on BWL's list, so its recommendation for partial "
                                   "quantities does not cover this pack."),
            "source": {"label": pl["title"], "url": pl["url"], "date": pl["valid_from"]}}


def search_guidance(snap: Snapshot, question: str, searcher=None) -> dict:
    """The rules assistant's search (rag.search). Returns passages to quote, not conclusions."""
    question = (question or "").strip()
    if len(question) < 8:
        raise ToolError("Give a full question in German, French or Italian, e.g. 'In welcher Reihenfolge sind "
                        "Alternativen bei einem Lieferengpass zu prüfen?'")
    from rag import retrieval
    try:
        results = (searcher or retrieval.search)(question, 5)
    except Exception as e:  # noqa: BLE001  the database or the embedding model is not reachable
        raise ToolError(f"The guidance search failed ({type(e).__name__}). Continue without it; do not retry "
                        f"more than once.") from e
    src = {"label": "Shortcast rules assistant: official Swiss documents (Fedlex, BAG, BWL), copy of 7 Dec 2026",
           "url": "rag/README.md", "date": "2026-12-07"}
    if not results or not retrieval.relevant(results):
        return {"question": question, "found": False, "passages": [], "source": src,
                "note": "Not in the sources: no passage is close enough to the question. Try other words once, "
                        "or leave it."}
    return {"question": question, "found": True, "source": src,
            "passages": [{"id": c["id"], "where": c["context"], "publisher": c.get("publisher") or "",
                          "date": c.get("doc_date") or "", "url": c["url"], "text": c["text"][:PASSAGE_CHARS]}
                         for c in results],
            "note": "Passages are excerpts to quote word for word. A passage about a related topic proves nothing."}


def check_foreign_pack(snap: Snapshot, gtin: str) -> dict:
    p = _pack(snap, gtin)
    return {"gtin": p.gtin, "authorisation_number": _s(p.auth_no), "checked": False,
            "why": "Whether Swissmedic approved a pack in foreign packaging for this shortage (Art. 9b para. 2 HMG) "
                   "is published on swissmedic.ch only. Its terms of use forbid automated queries, so this tool "
                   "does not look.",
            "manual_check": {"page": SWISSMEDIC_OOS_PAGE,
                             "look_for": f"authorisation number {_s(p.auth_no)} or the product name '{p['name']}'"},
            "note": "Not a result. The pharmacist opens the page and checks by hand.",
            "source": {"label": "Swissmedic, out-of-stock approvals (to be read by hand)", "url": SWISSMEDIC_OOS_PAGE,
                       "date": None}}


def run_tool(snap: Snapshot, name: str, args: dict, searcher=None) -> dict:
    """Dispatch by name. Raises ToolError for an unknown tool or a missing argument."""
    if name not in TOOLS:
        raise ToolError(f"Unknown tool '{name}'. The tools are: {', '.join(TOOLS)}.")
    try:
        if name == "search_guidance":
            return search_guidance(snap, args.get("question") or "", searcher)
        return globals()[name](snap, args.get("gtin") or "")
    except ToolError:
        raise
    except Exception as e:  # noqa: BLE001  a bug in a tool must reach the model as text and the log as an error
        raise ToolError(f"{name} failed inside ({type(e).__name__}: {str(e)[:120]}). Go on without it.") from e
