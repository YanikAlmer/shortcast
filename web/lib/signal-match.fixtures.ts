// Real rows from the team database, read on 9 Dec 2026 (ARC-125): a report (signal) and one Finnish product it is
// tied to (signal_product), with what the rule and the label must say. Shared by the unit test and the database test.

export type Pair = {
  signal: number; match_on: string; product_text: string | null; company: string | null; substance_text: string | null;
  pack: string; route: string | null; form: string | null;
  otherRoute: boolean; label: "company" | "substance" | "other";
};

const S187 = {
  signal: 187, product_text: "Moxifloxacin, Injection, 400mg per 250mL (NDC 63323-850-74)", company: "Fresenius Kabi USA, LLC",
  substance_text: "moxifloxacin",
};

export const PAIRS: Pair[] = [
  // The reviewer's case: a US notice about an infusion bag, tied to all ten moxifloxacin products.
  { ...S187, match_on: "substance", pack: "Avelox", route: "Suun kautta", form: "tabletti, kalvopäällysteinen", otherRoute: true, label: "other" },
  { ...S187, match_on: "substance", pack: "Avelox", route: null, form: "tabletti, kalvopäällysteinen", otherRoute: true, label: "other" },
  { ...S187, match_on: "substance", pack: "Moxifloxacin STADA", route: "Suun kautta", form: "tabletti, kalvopäällysteinen", otherRoute: true, label: "other" },
  { ...S187, match_on: "substance", pack: "Moxifloxacin Krka", route: "Suun kautta", form: "tabletti, kalvopäällysteinen", otherRoute: true, label: "other" },
  { ...S187, match_on: "substance", pack: "Moxifloxacin Orion", route: "Suun kautta", form: "tabletti, kalvopäällysteinen", otherRoute: true, label: "other" },
  { ...S187, match_on: "substance", pack: "Moxifloxacin SanoSwiss", route: "Suun kautta", form: "tabletti, kalvopäällysteinen", otherRoute: true, label: "other" },
  { ...S187, match_on: "substance", pack: "Avelox", route: null, form: "infuusioneste, liuos", otherRoute: false, label: "other" },
  { ...S187, match_on: "substance", pack: "Moxifloxacin Krka", route: "Laskimoon", form: "infuusioneste, liuos", otherRoute: false, label: "other" },
  { ...S187, match_on: "substance+company", pack: "Moxifloxacin Fresenius Kabi", route: "Laskimoon", form: "infuusioneste, liuos", otherRoute: false, label: "company" },
  // Eye drops are neither route: the rule says nothing, the label does.
  { ...S187, match_on: "substance", pack: "Vigamox", route: "Silmän pinnalle", form: "silmätipat, liuos", otherRoute: false, label: "other" },

  // The reverse: tablets named, an injection on the shelf.
  { signal: 1549, match_on: "substance", product_text: "Lasix 40 mg tabl. 50", company: null, substance_text: "furosemide",
    pack: "Dimazon vet", route: "Lihakseen", form: "injektioneste, liuos", otherRoute: true, label: "other" },
  { signal: 1549, match_on: "substance", product_text: "Lasix 40 mg tabl. 50", company: null, substance_text: "furosemide",
    pack: "Furesis", route: "Suun kautta", form: "tabletti", otherRoute: false, label: "other" },
  { signal: 2256, match_on: "substance", product_text: "CICLOSPORIN VIATRIS 50MG CPS MOL 50", company: null, substance_text: "ciclosporin",
    pack: "Sandimmun", route: "Laskimoon", form: "infuusiokonsentraatti, liuosta varten", otherRoute: true, label: "other" },
  { signal: 39, match_on: "substance", product_text: "Desmopressin acetate (Minirin) Tab 100 mcg", company: null, substance_text: "desmopressin",
    pack: "Minirin", route: null, form: "injektioneste, liuos", otherRoute: true, label: "substance" },
  // A tablet under the tongue is not "by mouth" in the register. The rule leaves it alone.
  { signal: 39, match_on: "substance", product_text: "Desmopressin acetate (Minirin) Tab 100 mcg", company: null, substance_text: "desmopressin",
    pack: "Desmopressin STADA", route: "Kielen alle", form: "resoribletti", otherRoute: false, label: "other" },

  // Other languages and short forms.
  { signal: 1821, match_on: "substance", product_text: "Ciprofloxacin Kabi 400 mg/200 ml Infusionslösung", company: "Kabi", substance_text: "ciprofloxacin sulfate",
    pack: "Ciprofloxacin Sandoz", route: null, form: "tabletti, kalvopäällysteinen", otherRoute: true, label: "other" },
  { signal: 2505, match_on: "substance", product_text: "Methofill 50 mg/ml inj. sol. s.c. pre-filled syr. 0.45 ml", company: null, substance_text: "methotrexate",
    pack: "Jylamvo", route: "Suun kautta", form: "oraaliliuos", otherRoute: true, label: "other" },
  { signal: 502, match_on: "substance", product_text: "intramuscular olanzapine", company: null, substance_text: "olanzapine",
    pack: "Zyprexa", route: "Suun kautta", form: "tabletti, päällystetty", otherRoute: true, label: "other" },
  { signal: 502, match_on: "substance", product_text: "intramuscular olanzapine", company: null, substance_text: "olanzapine",
    pack: "Zyprexa", route: "Lihakseen", form: "injektiokuiva-aine, liuosta varten", otherRoute: false, label: "other" },
  // The company matches and the route does not: the injection still does not belong on the melting tablets.
  { signal: 482, match_on: "substance+company", product_text: "Zyprexa 10 mg powder for solution for injection", company: "Cheplapharm", substance_text: "olanzapine",
    pack: "ZYPREXA VELOTAB", route: "Suun kautta", form: "tabletti, suussa hajoava", otherRoute: true, label: "company" },

  // Unclear text stays on the pack: both forms named, no form named, a brand that only contains "vial".
  { signal: 1259, match_on: "substance+company", product_text: "Zithromax tablet 250 mg and 500 mg; Zithromax IV injection 500 mg/5 mL", company: "Pfizer Inc.", substance_text: "azithromycin",
    pack: "Zithromax", route: "Suun kautta", form: "tabletti, kalvopäällysteinen", otherRoute: false, label: "company" },
  { signal: 3109, match_on: "substance", product_text: "Zyprexa Relprevv", company: null, substance_text: "olanzapine",
    pack: "ZYPREXA VELOTAB", route: "Suun kautta", form: "tabletti, suussa hajoava", otherRoute: false, label: "substance" },
  { signal: 3947, match_on: "substance", product_text: "NOVIAL", company: null, substance_text: "desogestrel",
    pack: "Cerazette", route: "Suun kautta", form: "tabletti, kalvopäällysteinen", otherRoute: false, label: "other" },
  { signal: 4134, match_on: "substance", product_text: "Concerta and generics", company: "Mallinckrodt, Lannett, Sun Pharma, Teva, Trigen, Rhodes", substance_text: "methylphenidate",
    pack: "Concerta", route: "Suun kautta", form: "depottabletti", otherRoute: false, label: "substance" },
  { signal: 2181, match_on: "substance", product_text: "AZACTAM 1g and 2g powder for solution for infusion", company: "Laboratoires DELBERT", substance_text: "aztreonam",
    pack: "Cayston", route: "Inhalaatioon", form: "jauhe ja liuotin sumutinliuosta varten", otherRoute: false, label: "other" },

  // Labels: the report names this pack's own name, names nothing, or names only a company that is not the pack's.
  { signal: 331, match_on: "substance", product_text: "Adempas 1 mg film-coat. tabl. 42", company: null, substance_text: "riociguat",
    pack: "Adempas", route: "Suun kautta", form: "tabletti, kalvopäällysteinen", otherRoute: false, label: "substance" },
  { signal: 3, match_on: "substance", product_text: "Duloxetine Krka 60 mg hard gastro-resist. caps. 100", company: "Krka", substance_text: "duloxetine",
    pack: "Duloxetine Krka", route: "Suun kautta", form: "enterokapseli, kova", otherRoute: false, label: "substance" },
  { signal: 25, match_on: "substance", product_text: "AVELOX 400MG/250ML INF SOL 1X250ML", company: null, substance_text: "moxifloxacin",
    pack: "Avelox", route: "Suun kautta", form: "tabletti, kalvopäällysteinen", otherRoute: true, label: "substance" },
  { signal: 16, match_on: "substance", product_text: null, company: null, substance_text: "duloxetine",
    pack: "Cymbalta", route: "Suun kautta", form: "enterokapseli, kova", otherRoute: false, label: "substance" },
  { signal: 37, match_on: "substance", product_text: null, company: "Akorn", substance_text: "alfentanil",
    pack: "Rapifen", route: "Laskimoon", form: "injektioneste, liuos", otherRoute: false, label: "other" },
];
