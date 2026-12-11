// What the agent may tell a patient about one medicine, read from our own system:
// which medicine it is, the shortage and its dates, whether this pharmacy has it,
// and the alternative the alternatives ladder (lib/rules.ts) allows. Nothing here is
// written by a model: the agent passes on these facts and adds none of its own.

import { slipState } from "@/lib/estimate";
import { buildLadder, type Ladder, type Pack } from "@/lib/rules";
import type { Db } from "@/lib/supabase/admin";

const PACK_COLUMNS =
  "vnr, product_id, name, strength, form, route, size_text, substitution_group, substance_ids, substance_names, narcotic, pkv, special_permit, human, on_market, shortage_active, shortage_start, shortage_end, mah";

type PackRow = {
  vnr: string; product_id: string; name: string; strength: string | null; form: string | null; route: string | null;
  size_text: string | null; substitution_group: string | null; substance_ids: number[] | null; substance_names: string | null;
  narcotic: string | null; pkv: string | null; special_permit: boolean; human: boolean; on_market: boolean;
  shortage_active: boolean | null; shortage_start: string | null; shortage_end: string | null; mah: string | null;
};

function toPack(r: PackRow): Pack {
  return {
    vnr: r.vnr, productId: r.product_id, name: r.name, strength: r.strength, form: r.form, route: r.route,
    sizeText: r.size_text, substitutionGroup: r.substitution_group, substanceIds: r.substance_ids ?? [],
    narcotic: r.narcotic, pkv: r.pkv, specialPermit: r.special_permit, human: r.human, onMarket: r.on_market,
    shortage: r.shortage_active ? { start: r.shortage_start, end: r.shortage_end } : null, mah: r.mah,
  };
}

// The register's dose forms are in Finnish; the agent speaks English.
const FORMS: [RegExp, string][] = [
  [/^depottabletti/i, "prolonged-release tablet"],
  [/^depotkapseli/i, "prolonged-release capsule"],
  [/^tabletti, kalvopäällysteinen/i, "film-coated tablet"],
  [/^enterotabletti/i, "gastro-resistant tablet"],
  [/^purutabletti/i, "chewable tablet"],
  [/^poretabletti/i, "effervescent tablet"],
  [/^tabletti/i, "tablet"],
  [/^kapseli/i, "capsule"],
  [/^oraaliliuos/i, "oral solution"],
  [/^oraalisuspensio/i, "oral suspension"],
  [/^injektioneste/i, "injection"],
  [/^silmätipat/i, "eye drops"],
  [/^emulsiovoide|^voide/i, "cream"],
  [/^nenäsumute/i, "nasal spray"],
  [/^inhalaatio/i, "inhaler"],
];

export function formInEnglish(form: string | null): string | null {
  if (!form) return null;
  return FORMS.find(([re]) => re.test(form))?.[1] ?? form;
}

export function productLabel(p: { name: string; strength: string | null; form: string | null }): string {
  return [p.name, p.strength, formInEnglish(p.form)].filter(Boolean).join(" ");
}

/** "2027-02-15" → "15 February 2027". */
export function dayOf(date: string | null | undefined): string | null {
  if (!date) return null;
  const d = new Date(`${String(date).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

export type Alternative = {
  product: string;
  name: string;
  strength: string | null;
  /** Ladder step 1 (interchangeable product) or 2 (same medicine, other strength, form or pack). */
  step: 1 | 2;
  /** null when the pharmacy does not track that pack. */
  onShelf: boolean | null;
  /** The pharmacist approved a plan for this medicine in the app. */
  approved: boolean;
};

export type Briefing = {
  vnr: string;
  product: string;
  name: string;
  strength: string | null;
  substances: string[];
  /** Narcotics are answered by the pharmacist in person, never by the agent. */
  restricted: boolean;
  shortage: {
    ongoing: boolean;
    /** The supplier's announced return date, as Fimea publishes it. */
    officialEnd: string | null;
    /** Our forecast of the realistic return date, when it differs. */
    realisticEnd: string | null;
    /** The latest time the supplier pushed its date back. */
    lastDelay: { seenOn: string; from: string; to: string; days: number } | null;
  };
  /** null when the pharmacy does not track the pack. */
  onShelf: boolean | null;
  alternative: Alternative | null;
  /** No same-medicine way forward: only a new prescription helps. */
  needsPrescriber: boolean;
};

function pickAlternative(ladder: Ladder, onHand: Map<string, number | null>, approved: boolean): Alternative | null {
  for (const number of [1, 2] as const) {
    const step = ladder.steps.find((s) => s.step === number);
    const passing = (step?.candidates ?? []).filter((c) => c.rules.every((r) => r.pass));
    if (passing.length === 0) continue;
    const here = passing.find((c) => (onHand.get(c.pack.vnr) ?? 0) > 0);
    const chosen = here ?? passing[0];
    const tracked = onHand.has(chosen.pack.vnr) && onHand.get(chosen.pack.vnr) !== null;
    return {
      product: productLabel(chosen.pack),
      name: chosen.pack.name,
      strength: chosen.pack.strength,
      step: number,
      onShelf: here ? true : tracked ? false : null,
      approved,
    };
  }
  return null;
}

function fail(what: string, error: { message: string } | null): asserts error is null {
  if (error) throw new Error(`${what} failed: ${error.message}`);
}

/** The newest stored slip row of a pack, as the patient texts read it. */
export type SlipRow = { predicted_end: string | null; abstained: boolean; explanation: { official_end?: string | null } | null; model_run: { as_of: string } | null };

/**
 * Our estimate's end date, only while it still holds (ARC-117 slipState): computed against today's official date,
 * from a run under 14 days old, not abstained. Otherwise null, and the patient hears Fimea's date or no date: a patient
 * text must not carry a month from an estimate the pharmacy's own page no longer shows.
 */
export function slipEnd(row: SlipRow | null, shortageEnd: string | null, today: string): string | null {
  if (!row?.predicted_end || !row.model_run) return null;
  const state = slipState({ abstained: row.abstained, officialEnd: row.explanation?.official_end ?? null, asOf: row.model_run.as_of }, shortageEnd, today);
  return state === "current" ? String(row.predicted_end).slice(0, 10) : null;
}

/** Reads the newest slip row of a pack, abstained or not: an older run's estimate does not stand in for a newer abstention. */
export async function currentSlipEnd(db: Db, vnr: string, shortageEnd: string | null, today: string): Promise<string | null> {
  const { data, error } = await db.from("forecast").select("predicted_end, abstained, explanation, model_run(as_of)")
    .eq("vnr", vnr).eq("kind", "slip").order("run_id", { ascending: false }).limit(1).maybeSingle();
  fail("forecast lookup", error);
  return slipEnd(data as unknown as SlipRow | null, shortageEnd, today);
}

/** Everything the agent may say about one pack at one pharmacy. null when the pack is unknown. */
export async function loadBriefing(db: Db, pharmacyId: string, vnr: string): Promise<Briefing | null> {
  const found = await db.from("pack_index").select(PACK_COLUMNS).eq("vnr", vnr).maybeSingle();
  fail("pack lookup", found.error);
  const row = found.data as PackRow | null;
  if (!row) return null;
  const target = toPack(row);
  const today = new Date().toISOString().slice(0, 10);

  const ids = row.substance_ids ?? [];
  const [same, watch, plan, forecast, delay] = await Promise.all([
    ids.length
      ? db.from("pack_index").select(PACK_COLUMNS).eq("human", true).eq("on_market", true).eq("substance_ids", `{${ids.join(",")}}`).limit(400)
      : Promise.resolve({ data: [], error: null }),
    db.from("watchlist_item").select("vnr, on_hand").eq("pharmacy_id", pharmacyId),
    db.from("action_plan").select("ladder").eq("pharmacy_id", pharmacyId).eq("vnr", vnr).eq("status", "approved")
      .order("approved_at", { ascending: false }).limit(1).maybeSingle(),
    currentSlipEnd(db, vnr, row.shortage_end ? String(row.shortage_end).slice(0, 10) : null, today),
    db.from("shortage_change").select("seen_on, old_value, new_value").eq("vnr", vnr).eq("kind", "end_moved_later")
      .order("seen_on", { ascending: false }).limit(1).maybeSingle(),
  ]);
  fail("same-substance lookup", same.error);
  fail("watchlist lookup", watch.error);
  fail("plan lookup", plan.error);
  fail("change lookup", delay.error);

  const onHand = new Map<string, number | null>((watch.data ?? []).map((w) => [w.vnr as string, w.on_hand as number | null]));
  const restricted = Boolean(row.narcotic);
  const ongoing = Boolean(row.shortage_active);

  // The pharmacist's approved plan wins; without one the same rules run on today's register.
  const approved = plan.data?.ladder as Ladder | undefined;
  const ladder =
    approved ?? buildLadder({ target, sameSubstance: ((same.data ?? []) as PackRow[]).map(toPack), specialPermit: [], rules: [], guidance: [], today });
  const alternative = ongoing && !restricted ? pickAlternative(ladder, onHand, Boolean(approved)) : null;

  const officialEnd = row.shortage_end ? String(row.shortage_end).slice(0, 10) : null;
  const predicted = forecast;
  const moved = delay.data?.old_value && delay.data?.new_value
    ? {
        seenOn: String(delay.data.seen_on).slice(0, 10),
        from: String(delay.data.old_value).slice(0, 10),
        to: String(delay.data.new_value).slice(0, 10),
        days: daysBetween(String(delay.data.old_value), String(delay.data.new_value)),
      }
    : null;

  return {
    vnr,
    product: productLabel(row),
    name: row.name,
    strength: row.strength,
    substances: (row.substance_names ?? "").split(" + ").map((s) => s.trim()).filter(Boolean),
    restricted,
    shortage: {
      ongoing,
      officialEnd: ongoing ? officialEnd : null,
      realisticEnd: ongoing && predicted && (!officialEnd || predicted > officialEnd) ? predicted : null,
      lastDelay: ongoing ? moved : null,
    },
    onShelf: onHand.has(vnr) && onHand.get(vnr) !== null ? (onHand.get(vnr) ?? 0) > 0 : null,
    alternative,
    needsPrescriber: ongoing && !restricted && !alternative,
  };
}

const monthOf = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

/** The shortage in sentences the agent can pass on. Supplier dates are exact; our own forecast is a month. */
export function shortageLines(b: Briefing): string[] {
  const s = b.shortage;
  if (!s.ongoing) return ["There is no shortage of it at the moment."];
  const lines = [
    s.officialEnd
      ? `It is in a national shortage. The supplier says it will be back on ${dayOf(s.officialEnd)}.`
      : "It is in a national shortage, and the supplier has given no return date yet.",
  ];
  if (s.lastDelay && s.lastDelay.days > 0) {
    lines.push(
      `The supplier has already pushed that date back by ${s.lastDelay.days} day${s.lastDelay.days === 1 ? "" : "s"}, from ${dayOf(s.lastDelay.from)} to ${dayOf(s.lastDelay.to)}.`,
    );
  }
  if (s.realisticEnd) lines.push(`Going by how such dates have moved before, the pharmacy expects it more realistically around ${monthOf(s.realisticEnd)}.`);
  lines.push("Dates like these can still move.");
  return lines;
}

/** The alternative in sentences the agent can pass on. */
export function alternativeLines(b: Briefing): string[] {
  const a = b.alternative;
  if (!a) {
    return b.needsPrescriber
      ? ["There is no other product with the same medicine that can be given on this prescription, so their doctor needs to write a new prescription. The pharmacy has a note for the doctor ready to pick up."]
      : [];
  }
  const what =
    a.step === 1
      ? `${a.product} is an interchangeable product: the same active ingredient, strength and form from another manufacturer. The pharmacist can dispense it on the current prescription if they agree, and they may also say no.`
      : `${a.product} is the same active ingredient in another strength, form or pack. During the shortage the pharmacist may dispense it on the current prescription if it suits them, and will explain at the counter how to take it.`;
  const shelf = a.onShelf === true ? "The pharmacy has it on the shelf now." : a.onShelf === false ? "The pharmacy does not have it on the shelf today and can order it." : "The pharmacy can order it.";
  const who = a.approved ? "The pharmacist has already approved this plan." : "The pharmacist confirms it at the counter.";
  return [`What the pharmacy can offer instead: ${what}`, shelf, who];
}
