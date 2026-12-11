// Switzerland: what the patient agent may tell a patient about one short pack, taken from the resolver plan
// the pharmacist approved (ARC-110). Fixed German sentences chosen in code from the plan's script and steps.
// No model writes them, and nothing here reads a database.
//
// The plan's steps are a ladder for the pharmacist (resolver/plan.py). A patient hears three things only: that
// the medicine is short (or leaves the market), what the pharmacy has arranged, and what to do next. Never a
// dose, advice, a return date or the name of another product: the plan lists authorised packs to look up, not
// the one the pharmacy chose. The one date is the day BWL gives for an announced report to start.
// A step that is the pharmacy's own work (partial quantity, import, magistral preparation) is told as "the
// pharmacy is looking after it, ask your pharmacist".
//
// DRAFT: every German line is for a pharmacist and a native speaker to check before a real patient reads it,
// like the scripts in scripts.ts.

import type { ResolverPlan, StepKind } from "@/lib/resolver-plan";
import type { StockFact } from "./guard";
import type { Script } from "./scripts";
import type { Facts } from "./tools";

/**
 * What the message rests on: the plan step a patient is told about, or the two cases without one.
 * `pharmacist_compares` (ARC-139): the only pack step is not_comparable, packs the pharmacist still has to compare
 * by hand. The patient hears that the pharmacist is checking and will talk to them, never that a pack is ready.
 */
export type Basis = "bwl_supply" | "same_substance_pack" | "other_strength_or_form" | "pharmacist_compares" | "new_prescription" | "back_in_stock";

/**
 * How BWL's report reads for a patient. `withdrawn`: the product leaves the market for good, whether the
 * report is announced, open or closed. `back`: BWL closed the report and the pack is back.
 */
export type Phase = "open" | "announced" | "withdrawn" | "back";

export type ChBriefing = {
  script: Script;
  basis: Basis;
  phase: Phase;
  /** The body of the first message for this status, in place of the script's own (scripts.ts opener). */
  openerBody: string;
  /** The short pack as Swissmedic's register names it. Named only after the patient confirmed who they are. */
  medicine: string;
  substance: string;
  /** Strengths the agent may repeat: the pack's own, nothing else. */
  strengths: string[];
  /** The German sentences the agent may pass on, in order. Shown to the pharmacist word for word before sending. */
  lines: string[];
  /** The pharmacy has arranged another pack of the same substance, so the agent may talk about getting that. */
  plan: boolean;
};

/** Why an approved plan still has nothing to tell a patient. */
export type NoBriefing = "not_listed" | "no_script" | "inconsistent";

/** Steps that are the pharmacy's own work. A patient is not told what they are. */
const INTERNAL: readonly StepKind[] = ["partial_quantity", "import", "magistral"];

const STRENGTH = /\b\d+(?:[.,]\d+)?\s?(?:mg|µg|mcg|g|ml|iu|ie)\b/gi;

const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

/** "2027-05-01" as "1. Mai 2027"; null when the plan gives no readable day. */
function dayDe(iso: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  const day = m ? Number(m[3]) : 0;
  return m && month && day >= 1 && day <= 31 ? `${day}. ${month} ${m[1]}` : null;
}

/** The first line of a briefing: what BWL says about the pack. `from` is the start day of an announced report. */
function statusLine(phase: Exclude<Phase, "back">, from: string | null): string {
  const ab = from ? ` ab ${from}` : "";
  switch (phase) {
    case "withdrawn":
      return `Laut der Meldestelle des Bundes (BWL) wird dieses Medikament${ab} vom Markt genommen und kommt nicht wieder in den Handel.`;
    case "announced":
      return `Die Meldestelle des Bundes (BWL) hat für dieses Medikament${ab} einen Lieferengpass angekündigt.`;
    default:
      return "Dieses Medikament ist laut der Meldestelle des Bundes (BWL) von einem Lieferengpass betroffen.";
  }
}
const NO_DATE: Record<"open" | "announced", string> = {
  open: "Wann es wieder geliefert wird, kann die Apotheke nicht verlässlich sagen.",
  announced: "Wie lange der Engpass dauern wird, kann die Apotheke nicht verlässlich sagen.",
};
const ASK = "Für alles Weitere ist Ihre Apothekerin oder Ihr Apotheker da, auf Wunsch mit einem Rückruf.";
const INTERNAL_LINE = "Die Apotheke klärt zusätzlich weitere Möglichkeiten ab. Fragen dazu beantwortet Ihre Apothekerin oder Ihr Apotheker.";

/** What the pharmacy has arranged, then the patient's next step. */
const ARRANGED: Record<Basis, readonly string[]> = {
  bwl_supply: [
    "Die Apotheke kann es weiterhin beziehen und hat Ihre nächste Packung für Sie zurückgelegt.",
    "Sie können die Packung in der Apotheke abholen.",
  ],
  same_substance_pack: [
    // Not "from another maker": the same-pack step may hold the same holder's other pack size.
    "Die Apotheke hat für Sie eine Packung mit demselben Wirkstoff in derselben Stärke und Form zurückgelegt.",
    "Die Apothekerin oder der Apotheker zeigt sie Ihnen bei der Abholung in der Apotheke.",
  ],
  other_strength_or_form: [
    "Die Apotheke hat eine Lösung mit demselben Wirkstoff vorbereitet.",
    "Die Apothekerin oder der Apotheker bespricht sie persönlich mit Ihnen. Kommen Sie dafür diese Woche vorbei, oder lassen Sie sich zurückrufen.",
  ],
  pharmacist_compares: [
    "Die Apothekerin oder der Apotheker prüft noch, was für Sie in Frage kommt, und bespricht das persönlich mit Ihnen.",
    "Kommen Sie dafür diese Woche vorbei, oder lassen Sie sich zurückrufen.",
  ],
  new_prescription: [
    "Die Apotheke hat keine gleiche Packung, die sie Ihnen abgeben kann. Darum braucht es ein neues Rezept von Ihrer Ärztin oder Ihrem Arzt.",
  ],
  back_in_stock: ["Es ist wieder an Lager, und Ihre Packung liegt in der Apotheke für Sie bereit."],
};
/** Promised only when the plan carries a note for the prescriber. */
const NOTE_LINE = "Die Apotheke hat für Ihre Ärztin oder Ihren Arzt eine Notiz mit den offiziellen Angaben vorbereitet. Sie können sie in der Apotheke abholen.";

/**
 * The phase BWL's status stands for, or null for a pack BWL does not list. `closed_unclear` (resolver, ARC-128):
 * BWL closed the report without saying the pack is available, so it reads like an open report without a date.
 * A withdrawal remark (the plan's forecast says "withdrawn") counts on an announced or open report too.
 */
function phaseOf(plan: ResolverPlan): Phase | null {
  const status = plan.bwl.status;
  if (status === "closed_back") return "back";
  if (status === "closed_withdrawn") return "withdrawn";
  if (!["open", "announced", "closed_unclear"].includes(status)) return null;
  if (plan.forecast?.status === "withdrawn") return "withdrawn";
  return status === "announced" ? "announced" : "open";
}

/** The step a script speaks about, or null when the plan's steps do not carry that script. */
function basisOf(plan: ResolverPlan, phase: Phase): Basis | null {
  const has = (k: StepKind) => plan.steps.some((s) => s.kind === k);
  // A report BWL closed as back has one message, and "back in stock" fits no other report.
  if (phase === "back") return plan.patientScript === "back_in_stock" ? "back_in_stock" : null;
  switch (plan.patientScript) {
    case "set_aside":
      // "The pharmacy can still get it" is not said of a product that leaves the market.
      if (phase !== "withdrawn" && has("bwl_supply")) return "bwl_supply";
      return has("same_substance_pack") ? "same_substance_pack" : null;
    case "solution_ready":
      // The resolver gives a plan whose only pack step is not_comparable this script too (resolver/plan.py script_for).
      if (has("other_strength_or_form")) return "other_strength_or_form";
      return has("not_comparable") ? "pharmacist_compares" : null;
    case "see_doctor":
      return "new_prescription";
    default:
      return null;
  }
}

/** The body of the first message, in the place of the script's own: it must not say "affected" of a report
 *  that has not started or of a product that leaves the market. Never the medicine's name (R12). */
function openerBody(script: Script, basis: Basis, phase: Phase, from: string | null, note: boolean): string {
  if (phase === "back") return "Gute Nachricht: Ihr Medikament ist wieder an Lager, und Ihre Packung liegt für Sie bereit.";
  const ab = from ? ` ab ${from}` : "";
  const lead =
    phase === "withdrawn" ? `Ihr Medikament wird${ab} vom Markt genommen.`
    : phase === "announced" ? `Für Ihr Medikament ist${ab} ein Lieferengpass angekündigt.`
    : script === "see_doctor" ? "Ihr Medikament ist von einem längeren Lieferengpass betroffen."
    : "Ihr Medikament ist von einem Lieferengpass betroffen.";
  switch (script) {
    case "set_aside":
      if (phase === "open") return "Ihr Medikament ist in den kommenden Wochen vielleicht schwer erhältlich, deshalb haben wir Ihre nächste Packung für Sie zurückgelegt.";
      return phase === "withdrawn"
        ? `${lead} Wir haben für Sie eine Packung mit demselben Wirkstoff zurückgelegt.`
        : `${lead} Deshalb haben wir Ihre nächste Packung für Sie zurückgelegt.`;
    case "solution_ready":
      // Packs still to compare are no solution yet.
      return basis === "pharmacist_compares"
        ? `${lead} Unsere Apothekerin oder unser Apotheker prüft, was für Sie in Frage kommt, und möchte das mit Ihnen besprechen.`
        : `${lead} Unsere Apothekerin oder unser Apotheker hat eine Lösung bereit und möchte sie mit Ihnen besprechen.`;
    default:
      return [
        lead,
        "Bitte vereinbaren Sie einen Termin bei Ihrer Ärztin oder Ihrem Arzt, um ein neues Rezept zu besprechen.",
        ...(note ? ["Wir haben für Ihre Ärztin oder Ihren Arzt eine Notiz mit den offiziellen Informationen vorbereitet, und Sie können sie in der Apotheke abholen."] : []),
      ].join(" ");
  }
}

/**
 * The briefing for an approved plan, or why there is none. `not_listed`: BWL has no report for the pack, so
 * there is no shortage to tell anyone about. `inconsistent`: the script does not follow from the steps or the
 * status (a plan the app cannot read safely), so nothing is said.
 */
export function chBriefing(plan: ResolverPlan): ChBriefing | NoBriefing {
  if (!plan.patientScript) return "no_script";
  const phase = phaseOf(plan);
  if (!phase) return "not_listed";
  const basis = basisOf(plan, phase);
  if (!basis) return "inconsistent";
  const internal = basis === "new_prescription" && plan.steps.some((s) => !s.kind || INTERNAL.includes(s.kind));
  const note = plan.prescriberNote.text.trim() !== "";
  const from = plan.bwl.status === "announced" ? dayDe(plan.bwl.since) : null;
  const arranged = basis === "new_prescription" && note ? [...ARRANGED[basis], NOTE_LINE] : ARRANGED[basis];
  const lines =
    phase === "back"
      ? [...arranged, ASK]
      : [
          statusLine(phase, from),
          // A product that leaves the market is not "delivered again".
          ...(phase === "withdrawn" ? [] : [NO_DATE[phase]]),
          ...arranged,
          ...(internal ? [INTERNAL_LINE] : []),
          ASK,
        ];
  const strengths = [plan.pack.strength, ...(plan.pack.name.match(STRENGTH) ?? [])].map((s) => s.trim()).filter(Boolean);
  return {
    script: plan.patientScript,
    basis,
    phase,
    openerBody: openerBody(plan.patientScript, basis, phase, from, note),
    medicine: plan.pack.name,
    substance: plan.pack.substance,
    strengths: [...new Set(strengths)],
    lines,
    plan: basis === "same_substance_pack" || basis === "other_strength_or_form",
  };
}

const letterRuns = (text: string) => text.toLowerCase().match(/\p{L}{3,}/gu) ?? [];

/** The names a text about this pack must not contain before identity is confirmed, and may contain after. */
export function medicineNames(b: Pick<ChBriefing, "medicine" | "substance">): string[] {
  const brand = b.medicine.trim().split(/\s+/)[0]?.replace(/[,;.]+$/, "") ?? "";
  return [...new Set([brand.toLowerCase(), ...letterRuns(brand), ...letterRuns(b.substance)])].filter(Boolean);
}

/**
 * What the approved sentences say about stock, for R13's stock rule (ARC-97). "Back in stock" is the one case
 * where the agent may say the pack is there. During a shortage the plan gives no shelf reading: the agent may
 * speak of the shortage and of a later time, and whether a pack is on the shelf today is the pharmacist's to say.
 */
export function briefingStock(b: Pick<ChBriefing, "medicine" | "basis">): StockFact[] {
  const name = b.medicine.trim().split(/\s+/)[0]?.replace(/[,;.]+$/, "") || null;
  return [b.basis === "back_in_stock" ? { name, answer: "in_stock" } : { name, answer: "unknown", expected: true }];
}

/** What the medicine_briefing tool returns once the patient has confirmed who they are. */
export function briefingResult(b: ChBriefing): { result: Record<string, unknown>; facts: Partial<Facts> } {
  return {
    result: {
      shared: true,
      medicine: b.medicine,
      active_ingredient: b.substance || null,
      shortage_ongoing: b.basis !== "back_in_stock",
      say: [
        `You may now name the medicine: this conversation is about ${b.medicine}.`,
        `The pharmacist approved exactly these sentences for the patient. Pass them on in German, a little at a time, and answer questions from them only: ${b.lines.join(" ")}`,
        ...(b.phase === "withdrawn" ? ["The product leaves the market and does not come back: never say or suggest that it will be delivered again."] : []),
        "There is no return date and no other product to name. If they ask for either, say the pharmacist will tell them and offer a call back.",
        "How to take a medicine, doses, side effects and interactions stay with the pharmacist: for those, offer a call back.",
      ].join(" "),
    },
    facts: { names: medicineNames(b), strengths: b.strengths, stock: briefingStock(b), plan: b.plan },
  };
}
