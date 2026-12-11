"""Pharmaceutical form names of Swissmedic's register in German, French and Italian, mapped to one key.

The register writes a pack's form in the language of its authorisation: "Filmtabletten", "comprimés
pelliculés", "compresse rivestite con film". `early_warning.stockup.form_key` gives the form as written (lower
case, strength removed). This table maps those names to a key, so that the same form in another language, in
the singular or with a spelling mistake compares as the same form.

Used by the stock-up list (`early_warning.stockup.alternative`) and the shortage resolver (`resolver.tools`,
which imports it as `resolver.forms`). It lives here because the resolver imports `early_warning`, not the
other way round (ARC-77).

How it was built: the distinct form names of the register of 30 November 2026 were listed by number of packs
(`python -m resolver.forms` prints the list and the coverage), and the names were assigned by hand, by a
language model. No pharmacist has checked the table.

What it does not do:
  - A name that is not in the table is never the same form as a different name. It only equals itself, as
    written. A pack without a form name equals nothing.
  - Names that differ in more than language keep their own key: "Kapseln" and "Hartkapseln", "Tabletten" and
    "teilbare Tabletten", a solution for injection and the same in a pre-filled syringe, a route in brackets
    ("Injektionslösung (s.c.)"), a flavour. Whether such forms may replace each other is the pharmacist's call.
  - Brand names of forms (Lactab, Depotabs, MUPS) are not mapped.
"""
from __future__ import annotations

FORMS: dict[str, tuple[str, ...]] = {
    # ---- tablets
    "tablet": ("tabletten", "tablette", "comprimés", "comprimé", "compresse"),
    "tablet, divisible": ("teilbare tabletten", "comprimés sécables"),
    "film-coated tablet": ("filmtabletten", "filmtablette", "filmabletten", "fimtabletten", "comprimés pelliculés",
                           "comprimé pelliculé", "comprimés pélliculés", "comprimés pellicués", "comprimés filmés",
                           "compresse rivestite con film", "compressa rivestita con film", "compresse filmate",
                           "compresse pellicolari"),
    "film-coated tablet, divisible": ("filmtabletten (teilbar)", "teilbare filmtabletten", "comprimés pelliculés sécables"),
    "coated tablet": ("dragées", "überzogene tabletten", "überzogene tablette", "comprimés enrobés", "compresse rivestite"),
    "prolonged-release tablet": ("retardtabletten", "tabletten retard", "depot-tabletten", "depottabletten",
                                 "comprimés à libération prolongée", "comprimés retard",
                                 "compresse a rilascio prolungato", "compressa a rilascio prolungato"),
    "modified-release tablet": ("tabletten mit veränderter wirkstofffreisetzung", "tablette mit veränderter wirkstofffreisetzung",
                                "comprimés à libération modifiée", "compressa a rilascio modificato"),
    "controlled-release tablet": ("tabletten mit kontrollierter wirkstoff-freigabe", "comprimés à libération contrôlée"),
    "gastro-resistant tablet": ("magensaftresistente tabletten", "magensaftresistente tablette", "magensaftesistente tablette",
                                "magensaftresitente tabletten", "comprimés gastro-résistants"),
    "gastro-resistant film-coated tablet": ("magensaftresistente filmtabletten",),
    "orodispersible tablet": ("schmelztabletten", "schmelztablette", "comprimés orodispersibles", "comprimé orodispersible"),
    "effervescent tablet": ("brausetabletten", "brausetablette", "comprimés effervescents", "compresse effervescenti",
                            "compressa effervescente"),
    "chewable tablet": ("kautabletten", "comprimés à croquer"),
    "lozenge": ("lutschtabletten", "lutschtablette", "lutschtabletten ()", "comprimés à sucer"),
    "dispersible tablet": ("dispergierbare tabletten", "compressa dispersibile"),
    "sublingual tablet": ("sublingualtabletten", "compresse sublinguali"),
    "buccal tablet": ("buccaltabletten",),
    "vaginal tablet": ("vaginaltabletten", "vaginaltablette"),
    "pastille": ("pastillen", "pastilles"),
    # ---- capsules
    "capsule": ("kapseln", "capsules", "capsule", "capsula"),
    "hard capsule": ("hartkapseln", "hartkapsel", "gélules", "gélule", "capsula rigida", "capsule rigide"),
    "soft capsule": ("weichkapseln", "weichkapsel", "weichgelatinekapseln", "capsules molles", "capsule de gélatine molle",
                     "capsula molle", "capsule molle", "capsule molli"),
    "prolonged-release capsule": ("retardkapseln", "kapseln retard", "retard-kapseln"),
    "prolonged-release hard capsule": ("hartkapseln, retardiert", "hartkapsel, retardiert", "retardierte hartkapseln",
                                       "hartkapseln retardiert"),
    "modified-release hard capsule": ("hartkapseln mit veränderter wirkstofffreisetzung",
                                      "hartkapsel mit veränderter wirkstofffreisetzung", "gélules à libération modifiée",
                                      "gélule à libération modifiée", "capsule rigide a rilascio modificato"),
    "gastro-resistant capsule": ("magensaftresistente kapseln",),
    "gastro-resistant hard capsule": ("magensaftresistente hartkapseln", "magensaftresistente hartkapsel",
                                      "gélules gastro-résistantes"),
    "gastro-resistant soft capsule": ("magensaftresistente weichkapseln", "magensaftresistente weichkapsel"),
    # ---- injection and infusion
    "solution for injection": ("injektionslösung", "injektionslöung", "solution injectable", "solution pour injection",
                               "soluzione iniettabile", "soluzione per iniezione"),
    "solution for infusion": ("infusionslösung", "solution pour perfusion", "solution pour infusion", "solution for infusion",
                              "soluzione per infusione", "soluzione per perfusione"),
    "solution for injection or infusion": ("injektions-/infusionslösung", "injektions- / infusionslösung",
                                           "injektions- bzw. infusionslösung", "solution injectable/pour perfusion",
                                           "solution injectable / pour perfusion", "soluzione iniettabile o per infusione",
                                           "soluzione per iniezione/infusione"),
    "concentrate for solution for infusion": ("konzentrat zur herstellung einer infusionslösung", "infusionskonzentrat",
                                              "infusionslösungskonzentrat", "konzentrat für infusionslösung",
                                              "konzentrat für infusionslösungen", "solution à diluer pour perfusion",
                                              "concentré pour solution pour perfusion", "concentré pour solution de perfusion",
                                              "concentré pour perfusion", "concentrato per soluzione per infusione",
                                              "concentrato di perfusione"),
    "concentrate for solution for injection or infusion": ("konzentrat zur herstellung einer injektions-/infusionslösung",
                                                           "konzentrat zur herstellung einer injektions- /infusionslösung",
                                                           "concentrato per soluzione iniettabile/per infusione"),
    "powder for concentrate for solution for infusion": (
        "pulver für ein konzentrat zur herstellung einer infusionslösung", "pulver für konzentrat zur herstellung einer infusionslösung",
        "pulver zur herstellung eines infusionslösungskonzentrates", "pulver zur herstellung eines infusionslösungkonzentrats",
        "poudre pour solution à diluer pour perfusion",
        "poudre pour un concentré destiné à la préparation d'une solution pour perfusion"),
    "powder for solution for infusion": ("pulver zur herstellung einer infusionslösung", "poudre pour solution pour perfusion",
                                         "polvere per soluzione per infusione"),
    "powder for solution for injection": ("pulver zur herstellung einer injektionslösung", "pulver zur herstellung einer lnjektionslösung",
                                          "poudre pour solution injectable", "polvere per soluzione iniettabile"),
    "powder for solution for injection or infusion": (
        "pulver zur herstellung einer injektions-/infusionslösung", "pulver zur herstellung einer injektions-/ infusionslösung",
        "pulver zur herstellung einer injektions- oder infusionslösung", "pulver zur herstellung einer infusions-/injektionslösung",
        "poudre pour solution injectable/pour perfusion", "poudre pour solution injectable / pour perfusion",
        "poudre pour solution injectable ou pour perfusion", "poudre pour solution pour injection/perfusion",
        "poudre pour injection ou perfusion"),
    "powder and solvent for solution for injection": ("pulver und lösungsmittel zur herstellung einer injektionslösung",
                                                      "poudre et solvant pour solution injectable",
                                                      "poudre et solvent pour solution injectable",
                                                      "polvere e solvente per soluzione iniettabile"),
    "powder and solvent for solution for infusion": ("pulver und lösungsmittel zur herstellung einer infusionslösung",
                                                     "poudre et solvant pour solution pour perfusion",
                                                     "polvere e solvente per soluzione per infusione"),
    "powder and solvent for solution for injection or infusion": (
        "pulver und lösungsmittel zur herstellung einer injektions-/infusionslösung",
        "pulver und lösungsmittel zur herstellung einer injektions- oder infusionslösung",
        "poudre et solvant pour solution injectable/pour perfusion"),
    "powder and solvent for suspension for injection": ("pulver und lösungsmittel zur herstellung einer injektionssuspension",
                                                        "poudre et solvant pour suspension injectable"),
    "solution for injection in pre-filled syringe": (
        "injektionslösung in einer fertigspritze", "injektionslösung in fertigspritze", "injektionslösung in fertigspritzen",
        "injektionslösung in der fertigspritze", "injektionslösung (fertigspritzen)", "injektionslsöung in einer fertigspritze",
        "lnjektionslösung in einer fertigspritze", "solution injectable en seringue préremplie",
        "solution injectable en seringue pré-remplie", "solution pour injection en seringue préremplie",
        "solution pour injection en seringue pré-remplie", "soluzione iniettabile in siringa preriempita",
        "soluzione iniettabile (siringa di iniezione preriempita)"),
    "solution for injection in pre-filled pen": (
        "injektionslösung im fertigpen", "injektionslösung in einem fertigpen", "injektionslösung in fertigpen",
        "injektionslösung in einem pen", "lnjektionslösung in einem fertigpen", "solution injectable en stylo prérempli",
        "solution injectable en stylo pré-rempli", "solution pour injection en stylo prérempli"),
    "solution for injection in cartridge": ("injektionslösung in einer patrone", "injektionslösung in patronen",
                                            "solution injectable en cartouche"),
    "solution for injection in vial": ("injektionslösung in einer durchstechflasche", "injektionslösung in durchstechflasche"),
    "suspension for injection": ("injektionssuspension", "suspension zur injektion", "suspension injectable"),
    "suspension for injection in pre-filled syringe": (
        "injektionssuspension in einer fertigspritze", "injektionssuspension in fertigspritze", "injektionssuspension in fertigspritzen",
        "suspension injectable en seringue préremplie", "suspension injectable en seringue pré-remplie"),
    "emulsion for infusion": ("infusionsemulsion", "emulsion zur infusion", "emulsion pour perfusion"),
    "dispersion for injection or infusion": ("dispersion zur injektion/infusion",),
    "prolonged-release suspension for injection": ("depot-injektionssuspension",),
    "prolonged-release suspension for injection in pre-filled syringe": ("depot-injektionssuspension in einer fertigspritze",),
    "peritoneal dialysis solution": ("peritonealdialyselösung",),
    # ---- oral liquids and powders
    "oral drops": ("tropfen zum einnehmen", "tropfen zum einnehmn", "tropfen zu einnehmen", "tropfen zum einnehm",
                   "gouttes buvables"),
    "oral drops, solution": ("tropfen zum einnehmen, lösung", "solution buvable en gouttes"),
    "oral solution": ("lösung zum einnehmen", "trinklösung", "lösung oral", "solution buvable", "soluzione orale"),
    "oral suspension": ("suspension zum einnehmen", "orale suspension", "suspension buvable"),
    "syrup": ("sirup", "sirop", "sciroppo"),
    "powder for oral suspension": ("pulver zur herstellung einer suspension zum einnehmen",
                                   "pulver zur zubereitung einer suspension zum einnehmen", "pulver für orale suspension",
                                   "polvere per sospensione orale"),
    "powder for oral solution": ("pulver zur herstellung einer lösung zum einnehmen", "pulver zum herstellen einer lösung zum einnehmen",
                                 "poudre pour solution buvable", "polvere per soluzione orale"),
    "granules for oral solution": ("granulat zur herstellung einer lösung zum einnehmen", "granulé pour solution buvable",
                                   "granulés pour solution buvable", "granulato per soluzione orale"),
    "granules for oral suspension": ("granulat zur herstellung einer suspension zum einnehmen",),
    "granules": ("granulat", "granulé", "granulato"),
    "oral powder": ("pulver zum einnehmen", "poudre orale", "polvere orale"),
    "effervescent powder": ("brausepulver", "poudre effervescente"),
    "powder": ("pulver", "poudre"),
    "drops": ("tropfen", "gouttes", "gocce"),
    "solution": ("lösung", "solution", "soluzione"),
    "suspension": ("suspension",),
    "herbal tea": ("arzneitee",),
    "globules": ("globuli", "globules"),
    # ---- skin, eye, nose, other
    "cream": ("creme", "crème", "crema"),
    "ointment": ("salbe", "pommade", "unguento"),
    "gel": ("gel",),
    "cutaneous solution": ("lösung zur anwendung auf der haut", "solution pour application cutanée",
                           "solution pour aplication cutanée"),
    "cutaneous emulsion": ("emulsion zur anwendung auf der haut", "emulsion cutanée"),
    "rectal ointment": ("rektalsalbe", "pommade rectale", "unguento rettale"),
    "suppository": ("suppositorien", "zäpfchen", "supposte"),
    "vaginal cream": ("vaginalcreme", "vaginalcrème"),
    "vaginal ring": ("vaginalring", "anneau vaginal"),
    "shampoo": ("shampoo", "shampoing"),
    "eye drops": ("augentropfen", "collyre"),
    "eye drops, solution": ("augentropfen, lösung", "collyre en solution"),
    "eye drops, suspension": ("augentropfensuspension",),
    "eye ointment": ("augensalbe",),
    "eye gel": ("augengel", "gel ophtalmique", "gel ophthalmique"),
    "nasal spray": ("nasenspray", "spray nasale"),
    "nasal spray, solution": ("nasenspray, lösung", "spray nasal, solution", "spray nasale, soluzione",
                              "solution pour pulvérisation nasale"),
    "nasal spray, suspension": ("nasenspray, suspension", "suspension pour pulvérisation nasale"),
    "oromucosal spray": ("spray zur anwendung in der mundhöhle",),
    "oromucosal spray, solution": ("spray zur anwendung in der mundhöhle, lösung", "solution pour pulvérisation buccale"),
    "transdermal patch": ("transdermales pflaster", "transdermale pflaster", "transdermales patch", "dispositif transdermique",
                          "patch transdermique", "cerotto transdermico"),
    "medicated plaster": ("wirkstoffhaltiges pflaster", "emplâtre médicamenteux", "emplâtre contenant des principes actifs",
                          "cerotto medicato"),
    "medicated chewing gum": ("wirkstoffhaltiges kaugummi", "wirkstoffhaltiger kaugummi", "gomme à mâcher médicamenteuse"),
    "inhalation powder": ("pulver zur inhalation", "poudre pour inhalation"),
    "prick test solution": ("pricktestlösung", "pricktestösung"),
}

KEY: dict[str, str] = {}
for _key, _names in FORMS.items():
    for _n in _names:
        if _n in KEY:
            raise ValueError(f"form name '{_n}' is under two keys: {KEY[_n]} and {_key}")
        KEY[_n] = _key


def _norm(form_as_written: str | None) -> str:
    return " ".join((form_as_written or "").lower().split())


def mapped(form_as_written: str | None) -> bool:
    return _norm(form_as_written) in KEY


def canon(form_as_written: str | None) -> str | None:
    """The key two forms are compared by: the table's key, or the name itself ('=' in front) when the table
    does not know it. None for a pack without a form name, which is the same form as nothing."""
    f = _norm(form_as_written)
    if not f:
        return None
    return KEY.get(f) or f"={f}"


def same_form(a: str | None, b: str | None) -> bool:
    ka, kb = canon(a), canon(b)
    return ka is not None and ka == kb


def coverage(register) -> dict:
    """How much of a register (one row per pack, column form_key) the table covers."""
    fk = register.form_key.fillna("").map(_norm)
    known = fk.map(lambda f: f in KEY)
    counts = fk[~known & (fk != "")].value_counts()
    german_only = {n for names in FORMS.values() for n in names}
    multi = {k for k, names in FORMS.items() if len(names) > 1}
    return {"packs": int(len(fk)), "packs_mapped": int(known.sum()), "packs_without_form": int((fk == "").sum()),
            "packs_unmapped": int((~known & (fk != "")).sum()),
            "names_in_register": int(fk[fk != ""].nunique()), "names_in_table": len(german_only),
            "names_in_table_seen": int(fk[known].nunique()), "keys": len(FORMS), "keys_with_several_names": len(multi),
            "packs_under_keys_with_several_names": int(fk.map(lambda f: KEY.get(f) in multi).sum()),
            "unmapped_most_common": [(n, int(c)) for n, c in counts.head(25).items()]}
