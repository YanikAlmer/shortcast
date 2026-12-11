// Alternatives ladder and guard rules. Pure functions: no I/O, so every rule is unit-tested.
// Models predict, rules decide, pharmacists approve. Nothing here generates a therapeutic alternative.

export type Pack = {
  vnr: string;
  productId: string;
  name: string;
  strength: string | null;
  form: string | null;
  route: string | null;
  sizeText: string | null;
  substitutionGroup: string | null;
  substanceIds: number[]; // sorted active substance ids of the pack's composition
  narcotic: string | null;
  pkv: string | null;
  specialPermit: boolean;
  human: boolean;
  onMarket: boolean;
  shortage: { start: string | null; end: string | null } | null; // current Fimea shortage notice
  mah: string | null;
  marketEnd?: string | null; // last day of marketing (pack_index.market_end), when the register gives one
};

export type RegulatorRule = {
  country: string;
  substanceText: string;
  ruleText: string;
  validFrom: string | null;
  validTo: string | null;
  sourceUrl: string;
};

export type Guidance = { country: string; quote: string; sourceUrl: string; publishedAt: string | null };

export type RuleResult = { id: string; label: string; pass: boolean; detail: string };

export type Candidate = { pack: Pack; rules: RuleResult[]; manualChecks: string[] };

export type Step = {
  step: 1 | 2 | 3 | 4;
  title: string;
  whoDecides: string;
  legalBasis: { text: string; url: string };
  candidates: Candidate[];
  usable: boolean; // at least one candidate passes every rule
  note?: string;
  rules?: RegulatorRule[];
  guidance?: Guidance[];
};

export type Ladder = { target: Pack; nationalShortage: boolean; steps: Step[]; firstUsableStep: number | null };

// R2: rules are applied only from official regulator domains. Anything else is shown as news.
export const OFFICIAL_DOMAINS = [
  "fimea.fi", "finlex.fi", "kela.fi", "ema.europa.eu", "ansm.sante.fr", "bfarm.de", "hpra.ie",
  "lakemedelsverket.se", "dkma.dk", "legemiddelverket.no", "cbg-meb.nl", "aemps.gob.es", "aifa.gov.it",
  "infarmed.pt", "sukl.cz", "basg.gv.at", "swissmedic.ch", "gov.uk", "sps.nhs.uk", "pharmacafennica.fi",
];

export function isOfficial(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return OFFICIAL_DOMAINS.some((d) => host === d || host.endsWith("." + d));
}

const sameSet = (a: number[], b: number[]) => a.length === b.length && a.every((x, i) => x === b[i]);

// A pack whose marketing ends within this many days is still an answer, and its badge says when it leaves (ARC-116).
export const LEAVING_DAYS = 14;
// on_market is set when the register is loaded; a market end that has passed since then counts as not marketed.
const ended = (p: Pack, today?: string) => !!p.marketEnd && !!today && p.marketEnd < today;
const leaving = (p: Pack, today?: string) =>
  !!p.marketEnd && !!today && !ended(p, today) && (Date.parse(p.marketEnd) - Date.parse(today)) / 86_400_000 <= LEAVING_DAYS;
const available = (p: Pack, today?: string) => p.onMarket && !p.shortage && !ended(p, today);

// R1: a claim needs a source URL and a verbatim quote.
export function r1Citation(quote: string | null | undefined, url: string | null | undefined): RuleResult {
  const pass = !!quote?.trim() && !!url?.trim();
  return { id: "R1", label: "Citation", pass, detail: pass ? "source and quote present" : "could not confirm: no source quote" };
}

export function r2Official(url: string): RuleResult {
  const pass = isOfficial(url);
  return { id: "R2", label: "Official source", pass, detail: pass ? new URL(url).hostname : "not an official regulator domain: shown as news only" };
}

// R3: today must sit inside the rule's validity window.
export function r3Valid(rule: Pick<RegulatorRule, "validFrom" | "validTo">, today: string): RuleResult {
  const okFrom = !rule.validFrom || rule.validFrom <= today;
  const okTo = !rule.validTo || rule.validTo >= today;
  const pass = okFrom && okTo;
  return {
    id: "R3", label: "Valid today", pass,
    detail: pass ? `valid ${rule.validFrom ?? "…"} → ${rule.validTo ?? "…"}` : `outside validity ${rule.validFrom ?? "…"} → ${rule.validTo ?? "…"}`,
  };
}

// R4: same molecule. Step 1 also needs the same Fimea substitution group (same strength and form).
export function r4SameMolecule(target: Pack, c: Pack, requireGroup: boolean): RuleResult {
  if (!sameSet(target.substanceIds, c.substanceIds))
    return { id: "R4", label: "Same molecule", pass: false, detail: "different active substance" };
  if (requireGroup && (!target.substitutionGroup || target.substitutionGroup !== c.substitutionGroup))
    return { id: "R4", label: "Same molecule", pass: false, detail: "not in the same substitution group" };
  return { id: "R4", label: "Same molecule", pass: true, detail: requireGroup ? `substitution group ${c.substitutionGroup}` : "same active substance" };
}

// A pack that leaves the market soon still passes: failing it in step 1 would call the shortage national (and open
// 57 f §) while an interchangeable pack is still marketed. The badge names the date instead (ARC-116).
const AVAILABLE = "Available";
export function availability(c: Pack, today?: string): RuleResult {
  if (!c.onMarket) return { id: "AV", label: AVAILABLE, pass: false, detail: "not marketed in Finland" };
  if (ended(c, today)) return { id: "AV", label: `Marketing ended ${c.marketEnd}`, pass: false, detail: `marketing in Finland ended on ${c.marketEnd}` };
  if (c.shortage) return { id: "AV", label: `Short until ${c.shortage.end ?? "?"}`, pass: false, detail: `on Fimea's shortage list until ${c.shortage.end ?? "unknown"}` };
  if (leaving(c, today)) return { id: "AV", label: `Leaves the market ${c.marketEnd}`, pass: true, detail: `marketed until ${c.marketEnd}, not on Fimea's shortage list (wholesaler stock not checked)` };
  return { id: "AV", label: AVAILABLE, pass: true, detail: "marketed, not on Fimea's shortage list (wholesaler stock not checked)" };
}

// Lääkelaki 57 f § (in force 1.1.2026): the pharmacist may deviate from the prescription in pack size, form,
// strength, dosing and trade name only if all conditions hold. Excluded: narcotics, mainly CNS-acting (PKV)
// medicines, special-permit medicines, alcohol-containing medicines, phone prescriptions, special markings.
// With a candidate the exclusions are checked on both packs: a swap to a narcotic, PKV or special-permit pack
// is never put forward as allowed (ARC-104). A pharmacist has not confirmed this reading; it only removes answers.
export function rule57f(target: Pack, nationalShortage: boolean, candidate?: Pack): RuleResult[] {
  const packs = candidate ? [target, candidate] : [target];
  const who = (p: Pack) => (p === target ? "prescribed pack" : "this pack");
  const exclusion = (id: string, label: string, hit: (p: Pack) => string | null, clear: string): RuleResult => {
    const found = packs.map((p) => [p, hit(p)] as const).filter(([, h]) => h);
    return found.length
      ? { id, label, pass: false, detail: found.map(([p, h]) => `${who(p)}: ${h}`).join("; ") }
      : { id, label, pass: true, detail: clear };
  };
  return [
    {
      id: "57f-1", label: "National shortage", pass: nationalShortage,
      detail: nationalShortage
        ? "prescribed pack and every interchangeable pack are unavailable"
        : "an interchangeable pack is available: use step 1 instead",
    },
    exclusion("57f-4a", "Not a narcotic", (p) => p.narcotic, "no narcotic classification"),
    exclusion("57f-4b", "Not PKV", (p) => p.pkv, "not a PKV medicine"),
    exclusion("57f-4c", "Not special-permit", (p) => (p.specialPermit ? "special-permit medicine" : null), "regular marketing authorisation"),
  ];
}

// Step 2 keeps the route the prescription was written for. A route that is not on file is not a match: the badge
// has only pass and fail, so it fails and says to compare by hand (ARC-104: an injection with no route came back
// for a short oral pack). Known different routes never reach step 2.
export function sameRoute(target: Pack, c: Pack): RuleResult {
  if (!target.route || !c.route) {
    const missing = !target.route && !c.route ? "either pack" : !target.route ? "the prescribed pack" : "this pack";
    return { id: "RT", label: "Same route", pass: false, detail: `route not on file for ${missing}: compare by hand` };
  }
  return c.route === target.route
    ? { id: "RT", label: "Same route", pass: true, detail: c.route }
    : { id: "RT", label: "Same route", pass: false, detail: `${c.route}, prescribed ${target.route}` };
}

export type Release =
  | "prolonged release" | "modified release" | "gastro-resistant" | "liposomal" | "suspension for injection" | "immediate release";

// Release type as the register writes it. Finnish form words: "depot" (depottabletti, depotkapseli, depotrakeet,
// depotlaastari, depotinjektioneste), "säädellysti vapauttava" and "entero" (enterotabletti, enterokapseli,
// enterorakeet). An injection or infusion that is a "suspensio", "dispersio" or "emulsio" is its own type: NovoMix 30
// (suspensio) and NovoRapid (liuos) are both insulin aspart 100 U/ml. Depot and "säädellysti vapauttava" stay two
// types: Pentasa and Asacol, or Concerta and Equasym, do not release the same way.
// The form misses some, so the product name is read too: "liposomal" (Caelyx Pegylated Liposomal has the form of
// plain doxorubicin) and, with a plain form, the words for prolonged release (Neurotol slow is "tabletti").
const PROLONGED_NAME = /\b(depot|retard|prolong|slow|long|sr|cr|od|zoc)\b/i;
export function releaseType(p: Pick<Pack, "form" | "name">): Release {
  const form = p.form ?? "";
  if (/depot/i.test(form)) return "prolonged release";
  if (/säädellysti/i.test(form)) return "modified release";
  if (/entero/i.test(form)) return "gastro-resistant";
  if (/liposom/i.test(`${p.name} ${form}`)) return "liposomal";
  if (/injekti|infuusio/i.test(form) && /suspensio|dispersio|emulsio/i.test(form)) return "suspension for injection";
  return PROLONGED_NAME.test(p.name) ? "prolonged release" : "immediate release";
}

// No preservative: a single-dose container ("kerta-annospakkaus", "kerta-annosruisku") or a name that says so
// (Taflotan sine, Otrivin Säilytysaineeton). The register has no column for it.
const preservativeFree = (p: Pack) => /kerta-annos/i.test(p.form ?? "") || /\bsine\b|säilytysaineeton/i.test(p.name);

// Only tablets and capsules taken by mouth are counted out in whole units ("2 × 25 mg" for 50 mg).
const ORAL_ROUTE = "Suun kautta";
const counted = (p: Pack) => p.route === ORAL_ROUTE && /tabletti|kapseli/i.test(p.form ?? "");

// The register writes strengths in about 140 shapes. Two texts are the same strength when they are equal after
// tidying ("10 000 IU" = "10000 IU", "1.0 %" = "1 %", "+" = "/").
const tidyStrength = (s: string) => s.toLowerCase()
  .replace(/(\d) (?=\d{3}(?!\d))/g, "$1").replace(/\s+/g, "")
  .replace(/mikrogrammaa|[µμ]g/g, "mikrog").replace(/tuntia/g, "h").replace(/\+/g, "/")
  .replace(/\d+(?:\.\d+)?/g, (n) => String(Number(n)));

// Plain amounts only ("50 mg", "10 mg / 80 mg"), in micrograms or IU. Anything per ml, per dose or per hour is not
// plain: such strengths are compared as text and never as numbers.
const UNIT: Record<string, number> = { mikrog: 1, mg: 1e3, g: 1e6, iu: 1 };
function plainAmounts(tidy: string): { value: number; unit: string }[] | null {
  const out: { value: number; unit: string }[] = [];
  for (const part of tidy.split("/")) {
    const m = /^(\d+(?:\.\d+)?)(mikrog|mg|g|iu)$/.exec(part);
    if (!m || Number(m[1]) <= 0) return null;
    out.push({ value: Number(m[1]) * UNIT[m[2]], unit: m[2] === "iu" ? "iu" : "mass" });
  }
  return out;
}

type StrengthMatch = {
  // multiple: a whole number of this pack's units makes one unit of the prescribed pack.
  kind: "same" | "multiple" | "ratio" | "concentration" | "other" | "missing";
  factor: number | null; // prescribed strength divided by this pack's, when the two can be divided
};

// The parts of a combination are compared in the order written: Coveram 10 mg / 5 mg and 5 mg / 10 mg are two
// products. A pack that lists the same parts the other way round therefore reads as another ratio.
function compareStrength(target: Pack, c: Pack): StrengthMatch {
  if (!target.strength?.trim() || !c.strength?.trim()) return { kind: "missing", factor: null };
  const a = tidyStrength(target.strength), b = tidyStrength(c.strength);
  if (a === b) return { kind: "same", factor: 1 };
  const x = plainAmounts(a), y = plainAmounts(b);
  if (x && y && x.length === y.length && x.every((p, i) => p.unit === y[i].unit)) {
    const f = x[0].value / y[0].value;
    if (!x.every((p, i) => Math.abs(p.value / y[i].value - f) < 1e-9 * f)) return { kind: "ratio", factor: null };
    if (Math.abs(f - 1) < 1e-9) return { kind: "same", factor: 1 };
    const n = Math.round(f);
    return { kind: n >= 2 && Math.abs(f - n) < 1e-9 ? "multiple" : "other", factor: f };
  }
  const perVolume = (s: string) => /\/(ml|l|g)(\/|$)/.test(s);
  return { kind: perVolume(a) && perVolume(b) ? "concentration" : "other", factor: null };
}

// Step 2 keeps the dosing the prescription was written for (ARC-116). 57 f § lets the pharmacist change strength
// and form, but we know the prescribed pack and not the prescribed dose, so a pack passes only when no dose has to
// be worked out: same release type, the prescribed pack's preservative-free marking kept, and the same strength or,
// for tablets and capsules taken by mouth, a whole number of units that makes it. Everything else fails and says
// what differs: another release type, another ratio in a combination, another concentration (insulin 100 and
// 200 U/ml), a strength the prescribed one cannot be counted out from (300 mg for 50 mg), or one that is not on
// file. The pack stays in the list with its failed badge, out of "usable", the headline and the note's swap list.
// A pharmacist has not confirmed this reading; like the route rule it only removes answers.
const SAME_DOSING = "Same strength and release";
export function sameDosing(target: Pack, c: Pack): RuleResult {
  const differs: { label: string; what: string }[] = [];
  const release = releaseType(target), other = releaseType(c);
  if (!target.form?.trim() || !c.form?.trim()) differs.push({ label: "Form not on file", what: "dose form not on file: compare by hand" });
  else if (release !== other) differs.push({ label: "Other release type", what: `${other} (${c.form}), prescribed ${release} (${target.form})` });
  if (preservativeFree(target) && !preservativeFree(c))
    differs.push({ label: "Preservative not ruled out", what: `prescribed pack is single-dose or preservative-free (${target.form}), this pack is not marked so (${c.form})` });

  const s = compareStrength(target, c);
  const both = `${c.strength}, prescribed ${target.strength}`;
  if (s.kind === "missing") differs.push({ label: "Strength not on file", what: "strength not on file: compare by hand" });
  else if (s.kind === "ratio") differs.push({ label: "Other ratio", what: `${both}: the parts of the combination are in another ratio` });
  else if (s.kind === "concentration") differs.push({ label: "Other concentration", what: `${both}: another concentration` });
  else if (s.kind === "other" || (s.kind === "multiple" && !(counted(target) && counted(c))))
    differs.push({ label: "Other strength", what: `${both}: the prescribed strength cannot be counted out in whole units of this pack` });

  if (differs.length)
    return { id: "DS", label: differs[0].label, pass: false, detail: `${differs.map((d) => d.what).join("; ")}. Pharmacist works out the dose or asks the prescriber` };
  if (s.kind === "multiple") {
    const n = Math.round(s.factor!);
    return { id: "DS", label: `${n} × ${c.strength}`, pass: true, detail: `${n} × ${c.strength} make the prescribed ${target.strength}: the dosing instruction changes` };
  }
  return { id: "DS", label: SAME_DOSING, pass: true, detail: `${c.strength}, ${other}, as prescribed` };
}

export const MANUAL_57F_CHECKS = [
  "Prescriber did not mark substitution ban or other special markings",
  "Not a prescription given by phone",
  "Medicine does not contain alcohol",
  "The change does not alter the intended effect of treatment",
  "Patient agrees; give dosing instructions and ask them to contact the prescriber if needed (57 g §)",
  "Record the deviation and its reason in the prescription centre",
];

export const FINLEX_57F = "https://finlex.fi/fi/lainsaadanto/saadoskokoelma/2025/1426";
export const FIMEA_SUBSTITUTION = "https://fimea.fi/laakehaut_ja_luettelot/laakevaihto";
export const FIMEA_SPECIAL_PERMIT = "https://fimea.fi/myyntiluvat/erityisluvat";

export function buildLadder(input: {
  target: Pack;
  sameSubstance: Pack[]; // on-market human packs with the same active substance set (any strength/form)
  specialPermit: Pack[]; // on-market human special-permit packs with the same substance set
  rules: RegulatorRule[]; // regulator substitution rules for this substance from other countries
  guidance: Guidance[]; // official guidance quotes (prescriber note only, R10)
  today: string;
}): Ladder {
  const { target, today } = input;
  const peers = input.sameSubstance.filter((p) => p.vnr !== target.vnr);

  // Step 1: interchangeable product (Fimea substitution group), pharmacist decides alone (lääkevaihto).
  const group = peers.filter((p) => target.substitutionGroup && p.substitutionGroup === target.substitutionGroup);
  const step1: Candidate[] = group.map((p) => ({
    pack: p,
    rules: [r4SameMolecule(target, p, true), availability(p, today)],
    manualChecks: ["Prescriber did not forbid substitution", "Patient accepts the swap (they may refuse)"],
  }));
  const groupAvailable = group.some((p) => available(p, today));
  const nationalShortage = !!target.shortage && !groupAvailable;

  // Step 2: same molecule, other strength, form or pack size under 57 f §.
  const step2: Candidate[] = peers
    .filter((p) => p.substitutionGroup !== target.substitutionGroup || !target.substitutionGroup)
    .filter((p) => !target.route || !p.route || p.route === target.route)
    .map((p) => ({
      pack: p,
      rules: [...rule57f(target, nationalShortage, p), sameRoute(target, p), sameDosing(target, p), r4SameMolecule(target, p, false), availability(p, today)],
      manualChecks: MANUAL_57F_CHECKS,
    }));

  // Step 3: from abroad. Special-permit products already registered in Finland, plus official foreign rules shown for context.
  // Never the prescribed pack itself, and the same availability rule as steps 1 and 2: a short pack is no answer (ARC-104).
  // The route rule of step 2 holds here too: a pack for another route, or with none on file, is listed but is no answer (ARC-116).
  const step3: Candidate[] = input.specialPermit.filter((p) => p.vnr !== target.vnr && p.human).map((p) => ({
    pack: p,
    rules: [
      r4SameMolecule(target, p, false),
      p.specialPermit
        ? { id: "SP", label: "Special permit", pass: true, detail: "needs a Fimea special permit (erityislupa) application" }
        : { id: "SP", label: "Special permit", pass: false, detail: "not a special-permit pack" },
      sameRoute(target, p),
      availability(p, today),
    ],
    manualChecks: ["Prescriber justifies the special permit", "Apply to Fimea before dispensing"],
  }));
  const foreignRules = input.rules.filter((r) => r2Official(r.sourceUrl).pass && r3Valid(r, today).pass && r1Citation(r.ruleText, r.sourceUrl).pass);

  // Step 4: different medicine. R10: never offered for dispensing, only quoted into the prescriber note.
  const guidance = input.guidance.filter((g) => r1Citation(g.quote, g.sourceUrl).pass && r2Official(g.sourceUrl).pass);

  const passes = (c: Candidate) => c.rules.every((r) => r.pass);
  const steps: Step[] = [
    {
      step: 1, title: "Interchangeable product", whoDecides: "Pharmacist",
      legalBasis: { text: "Lääkevaihto, lääkelaki 57 b §: Fimea's substitution group", url: FIMEA_SUBSTITUTION },
      candidates: sortCandidates(step1, target, today), usable: step1.some(passes),
      note: target.substitutionGroup ? undefined : "This product has no substitution group.",
    },
    {
      step: 2, title: "Same medicine, other strength, form or pack", whoDecides: "Pharmacist, only under 57 f §",
      legalBasis: { text: "Lääkelaki 57 f § and 57 g § (1426/2025, in force 1.1.2026)", url: FINLEX_57F },
      candidates: sortCandidates(step2, target, today), usable: step2.some(passes),
    },
    {
      step: 3, title: "Import under special permit", whoDecides: "Prescriber + Fimea",
      legalBasis: { text: "Fimea special permit (erityislupa)", url: FIMEA_SPECIAL_PERMIT },
      candidates: sortCandidates(step3, target, today), usable: step3.some(passes), rules: foreignRules,
      note: foreignRules.length ? "Other regulators' official rules for this substance are shown for context; they do not apply in Finland." : undefined,
    },
    {
      step: 4, title: "Different medicine", whoDecides: "Prescriber only (R10)",
      legalBasis: { text: "Quoted from official guidance only. Never dispensed by us.", url: "https://ema.europa.eu/en/human-regulatory-overview/post-authorisation/medicine-shortages-and-availability-issues" },
      candidates: [], usable: false, guidance,
    },
  ];
  const first = steps.find((s) => s.usable && s.step < 4);
  return { target, nationalShortage, steps, firstUsableStep: first ? first.step : null };
}

const passesAll = (c: Candidate) => c.rules.every((r) => r.pass);

// The page's headline and the prescriber note take the first candidates, so the order is by closeness to the
// prescription and the name only breaks ties (ARC-116): fewest failed rules; packs that stay on the market before
// packs that leave soon; same strength and form, then same strength in another form (no new dosing instruction),
// then same form in another strength, then the rest; the strength nearest to the prescribed one; name; VNR.
function sortCandidates(c: Candidate[], target: Pack, today: string): Candidate[] {
  const form = (p: Pack) => (p.form ?? "").trim().toLowerCase();
  const key = new Map(c.map((x) => {
    const s = compareStrength(target, x.pack);
    const sameForm = !!form(target) && form(target) === form(x.pack);
    return [x, {
      fails: x.rules.filter((r) => !r.pass).length, leaving: leaving(x.pack, today) ? 1 : 0,
      tier: s.kind === "same" ? (sameForm ? 0 : 1) : sameForm ? 2 : 3,
      far: s.factor ? Math.abs(Math.log(s.factor)) : Infinity,
    }];
  }));
  return [...c].sort((a, b) => {
    const p = key.get(a)!, q = key.get(b)!;
    return p.fails - q.fails || p.leaving - q.leaving || p.tier - q.tier || (p.far === q.far ? 0 : p.far - q.far)
      || a.pack.name.localeCompare(b.pack.name) || a.pack.vnr.localeCompare(b.pack.vnr);
  });
}

/**
 * The pack the page names as its answer: the first candidate of the step that passes every rule, with its form and
 * what a passing badge has to say: how many units make the prescribed strength ("Cotrim 80 mg / 400 mg, tabletti
 * (2 × 80 mg / 400 mg)") and when the pack leaves the market. A plan stored before ARC-116 has step-2 candidates
 * without the DS rule; none of them is named, because nothing checked its dosing.
 */
export function headline(step: Step | undefined): { pack: Pack; text: string } | null {
  const c = step?.candidates.find((x) => passesAll(x) && (step.step !== 2 || x.rules.some((r) => r.id === "DS")));
  if (!c) return null;
  const said = c.rules.filter((r) => (r.id === "DS" && r.label !== SAME_DOSING) || (r.id === "AV" && r.label !== AVAILABLE))
    .map((r) => (r.id === "AV" ? r.label.toLowerCase() : r.label));
  const text = [[c.pack.name, c.pack.strength].filter(Boolean).join(" "), c.pack.form].filter(Boolean).join(", ");
  return { pack: c.pack, text: said.length ? `${text} (${said.join(", ")})` : text };
}

/**
 * Step-2 packs for the prescriber note, in the ladder's order and one per name, strength and form: those the
 * pharmacy may switch to, and those that only the dosing rule holds back, which are the prescriber's to decide.
 */
export function step2ForNote(l: Ladder, limit = 5): { allowed: Candidate[]; prescriber: Candidate[] } {
  const seen = new Set<string>();
  const distinct = (c: Candidate) => {
    const k = [c.pack.name, c.pack.strength, c.pack.form].join("|");
    return !seen.has(k) && !!seen.add(k);
  };
  const s2 = l.steps[1].candidates.filter(distinct);
  return {
    allowed: s2.filter(passesAll).slice(0, limit),
    prescriber: s2.filter((c) => c.rules.some((r) => r.id === "DS" && !r.pass) && c.rules.every((r) => r.pass || r.id === "DS")).slice(0, limit),
  };
}

// R10: a step-4 item may only appear in the prescriber note.
export function r10PrescriberOnly(orderItems: { fromStep: number }[]): RuleResult {
  const bad = orderItems.filter((i) => i.fromStep === 4).length;
  return { id: "R10", label: "Prescriber-only step", pass: bad === 0, detail: bad ? `${bad} step-4 item(s) blocked from the order` : "no step-4 items in the order" };
}

// R5: anti-hoarding cap. Pre-order at most forecast need for `days`.
export function r5Cap(requested: number, monthlyUnits: number | null, days = 30): { allowed: number; rule: RuleResult } {
  if (!monthlyUnits) return { allowed: requested, rule: { id: "R5", label: "Anti-hoarding cap", pass: true, detail: "no usage given: pharmacist sets quantity" } };
  const cap = Math.ceil((monthlyUnits * days) / 30);
  const allowed = Math.min(requested, cap);
  return { allowed, rule: { id: "R5", label: "Anti-hoarding cap", pass: requested <= cap, detail: requested <= cap ? `within ${days}-day need (${cap})` : `capped from ${requested} to ${cap}` } };
}

// R5 during a demand surge: the 30-day need counts the forecast window (14 days) at the forecast rate, so a surge
// order is not clipped to normal use, but stock on hand plus the order can never exceed 30 days of forecast need.
export function r5SurgeCap(requested: number, monthlyUnits: number | null, uplift: number, onHand = 0, surgeDays = 14, days = 30): { allowed: number; rule: RuleResult } {
  if (!monthlyUnits) return r5Cap(requested, monthlyUnits, days);
  const u = Math.max(1, uplift);
  const need = Math.ceil((monthlyUnits / 30) * (Math.min(surgeDays, days) * u + Math.max(0, days - surgeDays)));
  const cap = Math.max(0, need - onHand);
  const allowed = Math.min(requested, cap);
  const basis = u > 1 ? `${days}-day forecast need at ×${u} for ${surgeDays} days` : `${days}-day need`;
  return {
    allowed,
    rule: { id: "R5", label: "Anti-hoarding cap", pass: requested <= cap, detail: requested <= cap ? `within ${basis} (${need}, ${onHand} on hand)` : `capped from ${requested} to ${cap}: ${basis} is ${need}, ${onHand} on hand` },
  };
}

// R9: page text is data. Extracted fields must be plain values; instruction-like text is rejected.
export function r9Untrusted(fields: Record<string, unknown>): RuleResult {
  const bad = Object.values(fields).some((v) => typeof v === "string" && /ignore (all )?(previous|prior) instructions|system prompt|you are an ai/i.test(v));
  return { id: "R9", label: "Untrusted page", pass: !bad, detail: bad ? "instruction-like text in extracted fields: rejected" : "fields are plain data" };
}
