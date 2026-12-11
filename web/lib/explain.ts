// Explaining a sell-out recommendation without letting a language model touch the numbers.
// Pure functions, no I/O. The maths stays in surge.ts; this file turns its trace into named facts,
// checks the sentences Claude writes about them, and fills the real values in.
//
// Claude writes sentences with placeholders only, e.g. "{flu_name} cases in Finland {flu_trend}."
// verify() rejects any digit or numeral, unknown placeholder, quantity or date word, and any sentence that names no
// fact or uses no placeholder, so every number
// a pharmacist reads comes from this file, not from the model.
// The claim around a number is taken from the model too (ARC-123): which way the cases moved, whether demand is
// higher, what the status is and what to do are facts worded here, and verify() rejects those words outside a placeholder.

import { r5SurgeCap } from "./rules";
import { CATEGORIES, HORIZON_DAYS, LEAD_DAYS, SAFETY_DAYS, type Pathogen, type SellOut, type Status } from "./surge";

export type Fact = { value: string; label: string; source?: { title: string; url?: string } };
export type Facts = Record<string, Fact>;
export type Sentence = { text: string; facts: string[] };
export type RenderedSentence = { text: string; facts: string[] };

export type IllnessFact = {
  pathogen: Pathogen; region: string; cases_prev_2w: number | null; cases_last_2w: number;
  predicted_ratio: number; ratio_used: number; validated: boolean; source_url: string;
};

const NAME: Record<Pathogen, string> = { flu: "influenza", rsv: "RSV", covid: "COVID-19", rhino: "rhinovirus", mycoplasma: "mycoplasma" };

const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const days = (x: number) => (x > 365 ? "more than a year" : `${x >= 10 ? Math.round(x) : x.toFixed(1)} days`);

// Claims worded in code (ARC-123). The model may not write "rose", "higher" or "no need to order" itself, so each
// claim is a fact whose value is a ready phrase. The direction and its two counts are one fact, so they cannot be
// paired the wrong way round.
const moved = (prev: number, last: number) =>
  last > prev ? `rose from ${prev} to ${last}` : last < prev ? `fell from ${prev} to ${last}` : `stayed at ${last}`;
const outlook = (ratio: number) => {
  const x = Number(ratio.toFixed(2)); // as shown in the ratio fact, so "×1.00" never reads as a rise
  return x > 1 ? "predicted to rise" : x < 1 ? "predicted to fall" : "predicted to stay level";
};
const STATUS: Record<Status, { status: string; next: string }> = {
  "order now": { status: "order now", next: "place the order now" },
  "order this week": { status: "order this week", next: "place the order this week" },
  ok: { status: "enough for now", next: "no order is needed yet" },
  "short at supplier": { status: "short at the supplier", next: "an order would not arrive, so check the alternatives" },
};

/** Flatten one pack's forecast into named facts. Only these values can reach the explanation. */
export function buildFacts(input: {
  product: string; onHand: number; monthlyUnits: number; forecast: SellOut;
  national: IllnessFact[]; county: IllnessFact[];
}): Facts {
  const { forecast: f, onHand, monthlyUnits } = input;
  const cat = CATEGORIES[f.category];
  const cover = days(f.coverDays), coverNormal = days(f.coverDaysNormal);
  const facts: Facts = {
    product: { value: input.product, label: "Medicine" },
    on_hand: { value: `${onHand} packs`, label: "Packs on hand (your number)" },
    monthly_units: { value: `${monthlyUnits} packs`, label: "Packs sold in a usual month (your number)" },
    status: { value: STATUS[f.status].status, label: "Status" },
    next_step: { value: STATUS[f.status].next, label: "What to do" },
    category: { value: cat.label.toLowerCase(), label: "Product group" },
    demand: { value: `×${f.uplift}`, label: "Demand over the next two weeks vs usual" },
    demand_change: {
      value: f.uplift > 1 ? "higher than usual" : f.uplift < 1 ? "lower than usual" : "the same as usual",
      label: "Demand over the next two weeks, which way",
    },
    sensitivity: { value: String(cat.elasticity), label: "Sensitivity of this group's sales to illness (0 none, 1 full)", source: { title: cat.source } },
    horizon: { value: `${HORIZON_DAYS} days`, label: "Illness forecast window" },
    cover: { value: cover, label: "Stock lasts, with the illness wave" },
    // The two usual-rate values and the R5 cap say what they are, so a sentence cannot pass one off as
    // "with the illness wave" or as "at least".
    cover_normal: { value: `${coverNormal} at the usual rate`, label: "Stock lasts, without the illness wave" },
    cover_change: {
      value: cover === coverNormal ? "the same as at the usual rate"
        : `${f.coverDays < f.coverDaysNormal ? "shorter" : "longer"} than at the usual rate (${coverNormal})`,
      label: "Stock lasts with the illness wave, against the usual rate",
    },
    empty_date: { value: day(f.selloutDate), label: "Shelf empty, with the illness wave" },
    empty_date_normal: { value: `${day(f.selloutDateNormal)} at the usual rate`, label: "Shelf empty, without the illness wave" },
    lead_time: { value: `${LEAD_DAYS} days`, label: "Wholesaler delivery time" },
    safety: { value: `${SAFETY_DAYS} days`, label: "Safety margin" },
  };
  // A draft of 0 packs is no order: offering its size and a last day to order led Claude to write "the draft is
  // 0 packs" in 2 of 12 live explanations (ARC-123, ARC-138).
  if (f.suggestedQty > 0) {
    facts.order_by = { value: day(f.orderBy), label: "Last day to order" };
    facts.draft_qty = { value: `${f.suggestedQty} packs`, label: "Draft order (you decide, R7)" };
  }
  if (f.status === "order now" || f.status === "order this week") {
    const cap = r5SurgeCap(Number.MAX_SAFE_INTEGER, monthlyUnits, f.uplift, onHand).allowed;
    facts.r5_cap = { value: `at most ${cap} packs`, label: "The anti-hoarding rule (R5) allows", source: { title: `R5: ${f.cap.detail}` } };
  }
  const drivers = new Set(f.drivers.map((d) => d.pathogen));
  // Without a driver there is no illness fact, and the one thing to say about illness is a negation. Worded here too.
  // A group that does follow illness has no driver when the illness run has ended (waveRatios) or lacks its illnesses.
  if (!drivers.size)
    facts.illness_link = {
      value: cat.elasticity ? "no current illness forecast covers this product group" : "sales of this product group do not follow the illness wave",
      label: "Link to illness",
    };
  for (const d of f.drivers) facts[`${d.pathogen}_weight`] = { value: `${Math.round(d.weight * 100)}%`, label: `Share of this group's demand linked to ${NAME[d.pathogen]}` };
  for (const r of input.national.filter((x) => drivers.has(x.pathogen))) {
    const src = { title: "THL lab-confirmed cases", url: r.source_url };
    facts[`${r.pathogen}_name`] = { value: NAME[r.pathogen], label: "Illness" };
    facts[`${r.pathogen}_cases_prev`] = { value: String(r.cases_prev_2w ?? "unknown"), label: `${NAME[r.pathogen]} cases in Finland, previous two weeks`, source: src };
    facts[`${r.pathogen}_cases_last`] = { value: String(r.cases_last_2w), label: `${NAME[r.pathogen]} cases in Finland, last two weeks`, source: src };
    if (r.cases_prev_2w != null)
      facts[`${r.pathogen}_trend`] = { value: moved(r.cases_prev_2w, r.cases_last_2w), label: `${NAME[r.pathogen]} cases in Finland, previous two weeks to last two`, source: src };
    facts[`${r.pathogen}_ratio`] = { value: `×${r.predicted_ratio.toFixed(2)}`, label: `${NAME[r.pathogen]}: predicted cases next two weeks vs last two`, source: src };
    // An unvalidated illness has no prediction of its own (the pipeline holds it at today's level), so no outlook.
    if (r.validated)
      facts[`${r.pathogen}_outlook`] = { value: outlook(r.predicted_ratio), label: `${NAME[r.pathogen]} cases over the next two weeks, which way`, source: src };
    if (r.ratio_used !== r.predicted_ratio || r.ratio_used === 1)
      facts[`${r.pathogen}_used`] = {
        value: `×${r.ratio_used.toFixed(2)}`,
        label: `${NAME[r.pathogen]} ratio used for stock (held at ×1.00 ${r.validated ? "under 50 cases" : "until validated"})`, source: src,
      };
    if (r.ratio_used !== r.predicted_ratio || !r.validated)
      facts[`${r.pathogen}_hold`] = {
        value: `held at ×${r.ratio_used.toFixed(2)} for the stock forecast because ${r.validated ? "fewer than 50 cases are predicted" : "the prediction for this illness is not validated"}`,
        label: `${NAME[r.pathogen]}: why its ratio does not move the stock forecast`, source: src,
      };
  }
  for (const r of input.county.filter((x) => drivers.has(x.pathogen))) {
    facts.region = { value: r.region, label: "Your THL county" };
    facts[`${r.pathogen}_region_prev`] = { value: String(r.cases_prev_2w ?? "unknown"), label: `${NAME[r.pathogen]} cases in ${r.region}, previous two weeks` };
    facts[`${r.pathogen}_region_last`] = { value: String(r.cases_last_2w), label: `${NAME[r.pathogen]} cases in ${r.region}, last two weeks` };
    if (r.cases_prev_2w != null)
      facts[`${r.pathogen}_region_trend`] = { value: moved(r.cases_prev_2w, r.cases_last_2w), label: `${NAME[r.pathogen]} cases in ${r.region}, previous two weeks to last two` };
  }
  return facts;
}

// Words that state a quantity or a date without a placeholder. Claude must use the facts instead (ARC-100).
// Claude writes English (explain-claude.ts), but the app runs in four languages, so a sentence that slips into
// Finnish, Swedish or German is held to the same rule. Each entry is a whole word; "\p{L}*" allows endings
// (Finnish cases, German compounds). Words that are also ordinary English ("may", "a", "once", "first") stay out.
const QUANTITY_WORDS = [
  // English: numbers, multipliers, fractions, vague amounts, time spans
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve",
  "(?:thir|four|fif|six|seven|eigh|nine)teen", "(?:twen|thir|for|fif|six|seven|eigh|nine)ty(?:-\\p{L}+)?",
  "hundreds?", "thousands?", "millions?", "billions?", "dozens?",
  "(?:third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)s?",
  "(?:two|three|four|five|six|seven|eight|nine|ten|twenty|hundred|thousand|many|several|multi)-?fold",
  "double[sd]?", "doubling", "twice", "triple[sd]?", "tripling", "thrice", "quadruple[sd]?",
  "half", "halves", "halved", "halving", "quarters?", "couple", "few", "several", "handful", "pair", "single",
  "percent(?:age)?", "per cent", "fortnights?",
  "an? (?:day|week|month|year|hour)", "tomorrow", "yesterday",
  // Finnish (numbers inflect, so stems)
  "nolla\\p{L}*", "yksi", "yhden", "yhtä", "yhteen", "kaksi\\p{L}*", "kahde\\p{L}*", "kahta", "kolm\\p{L}*", "neljä\\p{L}*",
  "viisi\\p{L}*", "viide\\p{L}*", "viittä", "kuusi\\p{L}*", "kuude\\p{L}*", "kuutta", "seitsem\\p{L}*",
  "kahdeks\\p{L}*", "yhdeks\\p{L}*", "kymmen\\p{L}*", "\\p{L}+toista", "sata\\p{L}*", "sado\\p{L}*", "tuha\\p{L}+",
  "miljoon\\p{L}*", "\\p{L}*kertai\\p{L}*", "tuplaa?\\p{L}*", "puoli", "puolet", "puolikas\\p{L}*", "puolittu\\p{L}*", "puoliintu\\p{L}*", "pari", "parin", "paria",
  "muutam\\p{L}*", "usea", "useita", "useamm\\p{L}*", "tusin\\p{L}*", "prosent\\p{L}*", "huomenna", "eilen",
  // Swedish
  "noll", "två", "tre", "fyra", "fem", "sex", "sju", "åtta", "nio", "tio", "elva", "tolv",
  "tretton", "fjorton", "femton", "sexton", "sjutton", "arton", "nitton",
  "tjugo\\p{L}*", "trettio", "fyrtio", "femtio", "sextio", "sjuttio", "åttio", "nittio",
  "hundra\\p{L}*", "tusen\\p{L}*", "miljon\\p{L}*", "\\p{L}*faldig\\p{L}*", "\\p{L}*dubbl?\\p{L}*", "halv\\p{L}*",
  "hälften", "kvart\\p{L}*", "ett par", "några", "flera", "ett fåtal", "dussin\\p{L}*", "procent\\p{L}*", "imorgon", "i morgon", "igår",
  // German
  "null", "eins", "zwei\\p{L}*", "drei\\p{L}*", "vier(?:zehn|zig|t\\p{L}*|fach\\p{L}*|mal)?", "fünf\\p{L}*", "sechs\\p{L}*", "sieben\\p{L}*", "acht",
  "neun\\p{L}*", "zehn\\p{L}*", "elf", "zwölf\\p{L}*", "\\p{L}*zehn", "\\p{L}*(?:zwan|vier|fünf|sech|sieb|acht|neun)zig", "\\p{L}*drei(?:ss|ß)ig", "\\p{L}*hundert\\p{L}*",
  "\\p{L}*tausend\\p{L}*", "(?:mehr|viel)fach\\p{L}*", "\\p{L}*dopp\\p{L}*", "halb\\p{L}*", "hälfte", "drittel", "viertel",
  "ein paar", "einige\\p{L}*", "mehrere\\p{L}*", "wenigen?", "dutzend\\p{L}*", "prozent\\p{L}*", "morgen", "gestern",
  // Months and weekdays (English, Finnish, Swedish, German). English "May" is matched separately, case-sensitive.
  "january", "february", "march", "april", "june", "july", "august", "september", "october", "november", "december",
  "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sept?", "oct", "nov", "dec",
  "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
  "(?:tammi|helmi|maalis|huhti|touko|kesä|heinä|elo|syys|loka|marras|joulu)kuu\\p{L}*",
  "maanantai\\p{L}*", "tiistai\\p{L}*", "keskiviik\\p{L}*", "torstai\\p{L}*", "perjantai\\p{L}*", "lauantai\\p{L}*", "sunnuntai\\p{L}*",
  "januari", "februari", "mars", "maj", "juni", "juli", "augusti", "oktober",
  "måndag\\p{L}*", "tisdag\\p{L}*", "onsdag\\p{L}*", "torsdag\\p{L}*", "fredag\\p{L}*", "lördag\\p{L}*", "söndag\\p{L}*",
  "januar", "februar", "märz", "mai", "dezember",
  "montag\\p{L}*", "dienstag\\p{L}*", "mittwoch\\p{L}*", "donnerstag\\p{L}*", "freitag\\p{L}*", "samstag\\p{L}*", "sonnabend\\p{L}*", "sonntag\\p{L}*",
];
// Whole words only: \b is ASCII-only, so letters and digits of any script mark the edges.
const words = (list: string[]) => `(?<![\\p{L}\\p{N}_])(?:${list.join("|")})(?![\\p{L}\\p{N}_])`;
const QUANTITY = new RegExp(`${words(QUANTITY_WORDS)}|[%×‰]`, "iu");
const MAY = /(?<![\p{L}\p{N}_])May(?![\p{L}\p{N}_])/u; // the month; "may" as a verb is fine
const SLOT = /\{([a-z0-9_]+)\}/g;
const RATE = /(\{[a-z0-9_]+\})\s+(?:an?|per)\s+(?:day|week|month|year)(?![\p{L}])/giu; // "{monthly_units} a month" is a rate of a fact, not a span
const WINDOW = /\b(the )?(next|last|previous|past|coming|following|prior) two weeks\b|\btwo[- ]week\b/gi;

// Words that state a claim the facts already carry (ARC-123). Each value passed the check before, but the claim
// around it was the model's: "cases fell from {prev} to {last}" when they rose, "no need to order {product}".
// Now the claim is a fact (see buildFacts) and these words are rejected outside a placeholder. English in full,
// because that is what Claude writes. A list like this misses phrasings, so it is the second line, not the first:
// the prompt hands over the phrases, and the two rules on ordering below do not depend on any word.
const CLAIM_WORDS: [kind: string, hint: string, list: string[]][] = [
  ["direction", "use a fact that states it, such as a {…_trend}, {…_outlook} or {…_hold} fact or {demand_change}", [
    "ris(?:e|es|en|ing)", "rose", "rais(?:e|es|ed|ing)", "fall(?:s|en|ing)?", "fell", "increas\\p{L}*", "decreas\\p{L}*", "reduc\\p{L}*",
    "grow(?:s|n|ing|th)?", "grew", "shr[iau]nk\\p{L}*", "declin\\p{L}*", "drop\\p{L}*", "climb\\p{L}*", "surg(?:e|es|ed|ing)", "spik\\p{L}*",
    "jump\\p{L}*", "soar\\p{L}*", "plung\\p{L}*", "plummet\\p{L}*", "slump\\p{L}*", "dip(?:s|ped|ping)?", "s[ia]nk(?:s|ing)?", "sunk",
    "eas(?:e|es|ed|ing)", "slow\\p{L}*", "accelerat\\p{L}*", "spread\\p{L}*", "upward\\p{L}*", "downward\\p{L}*", "uptick\\p{L}*", "upturn\\p{L}*",
    "downturn\\p{L}*", "upswing\\p{L}*", "rebound\\p{L}*", "recover\\p{L}*", "peak\\p{L}*", "wan(?:e|es|ed|ing)", "subsid\\p{L}*", "reced\\p{L}*",
    "escalat\\p{L}*", "worsen\\p{L}*", "improv\\p{L}*", "boost\\p{L}*", "lift\\p{L}*", "cut(?:s|ting)?", "extend\\p{L}*", "lengthen\\p{L}*",
    "heighten\\p{L}*", "elevat\\p{L}*", "inflat\\p{L}*", "amplif\\p{L}*", "intensif\\p{L}*", "strengthen\\p{L}*", "weaken\\p{L}*", "diminish\\p{L}*",
    "lessen\\p{L}*", "flat\\p{L}*", "stable", "steady", "steadily", "constant", "unchanged", "stabili[sz]\\p{L}*", "level(?:s|led|ed|ling|ing)?\\s+off",
    "(?:stay\\p{L}*|remain\\p{L}*|hold\\p{L}*|held|keep\\p{L}*|kept)\\s+(?:level|the\\s+same)",
    "(?:go|goes|going|went|gone|is|are|was|were|trend\\p{L}*|head\\p{L}*|tick\\p{L}*|pick\\p{L}*|ramp\\p{L}*)\\s+(?:up|down)",
    "(?:is|are|was|were|be|been)\\s+(?:over|gone|behind\\s+us)", "gone", "end(?:s|ed|ing)?", "finish\\p{L}*", // "the wave is over"
  ]],
  ["comparison", "use {demand_change} or {cover_change}, or put the two facts side by side", [
    "than", "more", "less", "fewer", "higher", "lower\\p{L}*", "greater", "smaller", "larger", "bigger", "longer", "shorter", "sooner", "later",
    "earlier", "faster", "quicker", "worse", "better", "stronger", "weaker", "heavier", "lighter", "most", "least", "fewest", "highest", "lowest",
    "above", "below", "beyond", "exceed\\p{L}*", "outpac\\p{L}*", "outstrip\\p{L}*", "surpass\\p{L}*", "same", "equal(?:s|ly|led)?", "identical",
    "high", "highly", "low", "far", "much", "sharp(?:ly)?", "steep(?:ly)?", "rapid(?:ly)?", "slight(?:ly)?", "significant(?:ly)?",
    "substantial(?:ly)?", "considerabl[ey]", "dramatic(?:ally)?", "marked(?:ly)?", "modest(?:ly)?", "strong(?:ly)?", "weak(?:ly)?", "mild(?:ly)?",
    "heav(?:y|ily)", "nearly", "almost", "barely", "hardly",
  ]],
  // A negation or a concession turns a fact round ("the rule does not apply", "even with the illness wave"), and so
  // does advice to hold back. The app's other languages are covered for these few words only (ARC-100 has the rest).
  ["negation", "say what the facts say; {status} and {next_step} carry the instruction", [
    "no", "not", "non", "\\p{L}+n['’]t", "(?:do|does|did|is|are|was|were|wo|ca|should|would|could|need|must|has|have|had)nt", "cannot", "never",
    "none", "nothing", "nobody", "nowhere", "neither", "nor", "without", "unnecessary", "unneeded", "needless(?:ly)?", "unlikely", "unable",
    "unaffected", "unlimited", "unrestricted", "uncapped", "fail\\p{L}*", "lack\\p{L}*", "absent", "absence",
    "even", "despite", "regardless", "irrespective", "notwithstanding", "nevertheless", "nonetheless", "anyway", "in\\s+spite",
    "avoid\\p{L}*", "skip\\p{L}*", "wait\\p{L}*", "delay\\p{L}*", "postpon\\p{L}*", "defer(?:s|red|ring)?", "(?:hold(?:s|ing)?|held|put(?:s|ting)?)\\s+off",
    "paus\\p{L}*", "cancel\\p{L}*", "ignor\\p{L}*", "stop(?:s|ped|ping)?", "refrain\\p{L}*", "exempt\\p{L}*", "waiv\\p{L}*", "suspend\\p{L}*",
    "overrid\\p{L}*", "overrul\\p{L}*", "bypass\\p{L}*", "except\\p{L}*",
    "(?:be|is|are)\\s+left", "left\\s+until", "time\\s+(?:until|till|to)", "only\\s+(?:after|when|once|if)", "opposite", "contrary", "contrast\\p{L}*",
    "although", "though", "whereas",
    "ei", "et", "emme", "ette", "eivät", "älä", "älkää", "ilman", // Finnish; "en" is left out, it is a Swedish article
    "inte", "ej", "icke", "ingen", "inget", "inga", "aldrig", "utan", "nicht", "nichts", "kein\\p{L}*", "nie", "niemals", "ohne", "weder",
  ]],
  ["status", "use {status}", ["enough", "plenty", "ample", "sufficient(?:ly)?", "insufficient(?:ly)?", "adequate(?:ly)?", "comfortabl[ey]", "safe(?:ly)?", "fine", "ok", "okay", "covered", "well", "past"]],
  ["supply", "use {status} and {next_step}", [
    "short\\p{L}*", "supplier\\p{L}*", "availab\\p{L}*", "unavailab\\p{L}*", "backorder\\p{L}*", "out\\s+of\\s+stock", "scarc\\p{L}*",
    "alternativ\\p{L}*", "substitut\\p{L}*", "replac\\p{L}*", "swap\\p{L}*", "switch\\p{L}*",
  ]],
  ["patient or dose", "the explanation is about stock only", [
    "patient\\p{L}*", "customer\\p{L}*", "client\\p{L}*", "dos(?:e|es|ed|ing|age|ages)", "overdos\\p{L}*", "administ\\p{L}*", "prescri\\p{L}*",
    "treat\\p{L}*", "therap\\p{L}*", "symptom\\p{L}*", "dispens\\p{L}*", "side\\s+effects?", "interact\\p{L}*", "contraindicat\\p{L}*",
    "child\\p{L}*", "adult\\p{L}*", "kids?", "people", "person\\p{L}*", "anyone", "everyone", "hand(?:s|ed|ing)?\\s+out",
    "potila\\p{L}*", "asiakas", "asiakka\\p{L}*", "annos\\p{L}*", "annoks\\p{L}*", "annost\\p{L}*", "kund\\p{L}*", "dos", "dosen", "doser\\p{L}*",
    "dosis", "dosier\\p{L}*",
  ]],
];
const CLAIMS = CLAIM_WORDS.map(([kind, hint, list]) => ({ kind, hint, re: new RegExp(words(list), "iu") }));
// Advice on ordering in the model's own words ("ordering can be left until …") is not caught by any list, so a
// sentence that talks about ordering must also carry the instruction the code computed. "in order to" is not ordering.
const ORDERING = new RegExp(words(["(?:re-?|pre-?)?order\\p{L}*", "restock\\p{L}*", "replenish\\p{L}*", "purchas\\p{L}*", "buy\\p{L}*", "bought", "stock\\s+up", "top\\s+up", "refill\\p{L}*"]), "iu");
const IN_ORDER_TO = /\bin order (?:to|that|for)\b/gi;
const INSTRUCTION = ["next_step", "status"];
const SWAPPED = /\bfrom\s+\{([a-z0-9_]+)_last\}\s+to\s+\{\1_prev\}/i; // "from 1310 to 820" when the counts went from 820 to 1310

// hint: how to say it within the rules. It goes to Claude with the retry, not to the page.
export type Check = { ok: true } | { ok: false; reason: string; hint?: string };

/** Reject a sentence unless every quantity in it is a placeholder for a known fact and it makes no claim of its own. */
export function verify(s: Sentence, facts: Facts): Check {
  if (!s.facts.length) return { ok: false, reason: "names no fact" };
  const unknown = s.facts.find((id) => !(id in facts));
  if (unknown) return { ok: false, reason: `unknown fact ${unknown}` };
  const used = [...s.text.matchAll(SLOT)].map((m) => m[1]);
  const bad = used.find((id) => !(id in facts));
  if (bad) return { ok: false, reason: `unknown placeholder {${bad}}` };
  const missing = used.find((id) => !s.facts.includes(id));
  if (missing) return { ok: false, reason: `placeholder {${missing}} not listed in facts` };
  // "two weeks" is the forecast window itself (HORIZON_DAYS), a constant of the model, not a number from the data.
  const bare = s.text.replace(RATE, "$1").replace(SLOT, "").replace(WINDOW, "");
  if (/[{}]/.test(bare)) return { ok: false, reason: "malformed placeholder" };
  // Any script's digits, fractions and numerals (５, ½, Ⅻ), not only ASCII.
  if (/\p{N}/u.test(bare)) return { ok: false, reason: "number written outside a placeholder" };
  const q = bare.match(QUANTITY) ?? bare.match(MAY);
  if (q) return { ok: false, reason: `quantity word "${q[0]}" outside a placeholder` };
  for (const c of CLAIMS) {
    const m = bare.match(c.re);
    if (m) return { ok: false, reason: `${c.kind} word "${m[0]}" outside a placeholder`, hint: c.hint };
  }
  const swapped = s.text.match(SWAPPED);
  if (swapped) return { ok: false, reason: `{${swapped[1]}_last} and {${swapped[1]}_prev} are the wrong way round`, hint: "a {…_trend} fact carries both counts in the right order" };
  if (ORDERING.test(bare.replace(IN_ORDER_TO, "")) && !used.some((id) => INSTRUCTION.includes(id)))
    return { ok: false, reason: "talks about ordering without {next_step} or {status}", hint: "put {next_step} into the same sentence" };
  // A sentence with no placeholder carries no checked value, so any amount in it came from the model (ARC-100).
  if (!used.length) return { ok: false, reason: "no placeholder: every sentence must use at least one fact" };
  // "{product} is {status}: {next_step}." is a whole sentence now that facts carry phrases; a bare "{cover}." is not.
  if (!/\p{L}{2,}/u.test(bare)) return { ok: false, reason: "too short" };
  return { ok: true };
}

/** Fill placeholders with the real values. Call only on verified sentences. */
export function render(s: Sentence, facts: Facts): RenderedSentence {
  const text = s.text.replace(SLOT, (_, id: string) => facts[id].value);
  return { text: text.charAt(0).toUpperCase() + text.slice(1), facts: s.facts }; // "{flu_name} cases…" starts lowercase
}

/** Verify every sentence; any failure rejects the whole explanation so the template is shown instead. */
export function checkAll(sentences: Sentence[], facts: Facts): { ok: true; rendered: RenderedSentence[] } | { ok: false; reason: string; hint?: string } {
  if (sentences.length < 2 || sentences.length > 6) return { ok: false, reason: `${sentences.length} sentences` };
  for (const [i, s] of sentences.entries()) {
    const c = verify(s, facts);
    if (!c.ok) return { ...c, reason: `sentence ${i + 1}: ${c.reason}` };
  }
  // The status and what to do are never left to be read between the lines (ARC-123).
  if (!sentences.some((s) => INSTRUCTION.some((id) => s.text.includes(`{${id}}`))))
    return { ok: false, reason: "no sentence carries {next_step} or {status}", hint: "end with a sentence built on {next_step}" };
  return { ok: true, rendered: sentences.map((s) => render(s, facts)) };
}

/** Stable key: the explanation is reused until any fact changes (new stock, new illness run, a new day). */
/**
 * Why the explanation fell back to the plain calculation, as the page words it (ARC-138). The stored reason is
 * for the log: it can name an environment variable or the check's own English, so the page never shows it.
 */
export function fallbackKind(reason: string | null | undefined): "noModel" | "check" | "noAnswer" {
  if (/^no (ANTHROPIC_API_KEY|API key)$/.test(reason ?? "")) return "noModel";
  if (/^check failed/.test(reason ?? "")) return "check";
  return "noAnswer";
}

export function factsKey(facts: Facts): string {
  return JSON.stringify(Object.keys(facts).sort().map((k) => [k, facts[k].value]));
}
