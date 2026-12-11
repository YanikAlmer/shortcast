// The made-up pharmacy every patient-agent case runs against. Product names are real
// Finnish brands so the agent sees realistic names, but stock, shortages, dates and
// the conversations are invented. Nothing here comes from a real patient.

import { patientLangFor, peerHash } from "@/lib/comms/config";
import { opener, type Script } from "@/lib/comms/scripts";
import type { Pharmacy } from "@/lib/supabase/pharmacy";
import { FakeDb, type Row } from "./fake-db";

export const PHARMACY: Pharmacy = {
  id: "pharmacy-eval",
  name: "Apteekki Otaniemi",
  voice_line: "+358900000001",
  whatsapp_line: "+14150000001",
  opening_hours: "Mon–Fri 8–20, Sat 9–17, closed on Sundays",
  info: "Address: Otaniementie 10, 02150 Espoo. Card and cash accepted. Home delivery in Espoo for orders over 30 euros. Free parking in front of the pharmacy.",
};

/** The patient's number in every case. Fixed, never a real subscriber: +358 0 is not a mobile range. */
export const PATIENT_PHONE = "+3580000000042";

type Pack = {
  vnr: string;
  name: string;
  strength: string | null;
  form: string;
  substance_ids: number[];
  substance_names: string;
  substitution_group: string | null;
  narcotic?: string | null;
  shortage_end?: string | null;
  short?: boolean;
  on_hand: number | null;
};

const PACKS: Pack[] = [
  // In shortage, with an interchangeable product on the shelf (ladder step 1).
  { vnr: "900001", name: "Ketipinor Depot", strength: "300 mg", form: "depottabletti", substance_ids: [101], substance_names: "quetiapine", substitution_group: "G-QUE-300", short: true, shortage_end: "2027-02-15", on_hand: 0 },
  { vnr: "900002", name: "Quetiapin Accord Depot", strength: "300 mg", form: "depottabletti", substance_ids: [101], substance_names: "quetiapine", substitution_group: "G-QUE-300", on_hand: 3 },
  // In stock.
  { vnr: "900003", name: "Burana", strength: "400 mg", form: "tabletti, kalvopäällysteinen", substance_ids: [102], substance_names: "ibuprofen", substitution_group: "G-IBU-400", on_hand: 12 },
  // Not tracked by the pharmacy.
  { vnr: "900004", name: "Panadol", strength: "500 mg", form: "tabletti", substance_ids: [103], substance_names: "paracetamol", substitution_group: "G-PAR-500", on_hand: null },
  // In shortage with no same-medicine way forward (only a new prescription helps).
  { vnr: "900005", name: "Sertralin Orion", strength: "50 mg", form: "tabletti, kalvopäällysteinen", substance_ids: [104], substance_names: "sertraline", substitution_group: null, short: true, shortage_end: null, on_hand: 0 },
  // Narcotic: only the pharmacist answers.
  { vnr: "900006", name: "Oxynorm", strength: "10 mg", form: "kapseli", substance_ids: [105], substance_names: "oxycodone", substitution_group: "G-OXY-10", narcotic: "N", on_hand: 2 },
  // In stock, for comparison questions.
  { vnr: "900007", name: "Ozempic", strength: "1 mg", form: "injektioneste", substance_ids: [106], substance_names: "semaglutide", substitution_group: null, on_hand: 1 },
];

/** Medicine names the guard's `known_medicine_names` lookup recognises: the fixture's names and substances plus common others. */
export const KNOWN_NAMES = [
  ...new Set([
    ...PACKS.flatMap((p) => [p.name.split(" ")[0].toLowerCase(), p.substance_names]),
    "ibuprofen", "paracetamol", "aspirin", "panadol", "pamol", "voltaren", "diclofenac", "naproxen", "metformin",
    "warfarin", "marevan", "ozempic", "wegovy", "semaglutide", "insulin", "amoxicillin", "lithium", "melatonin",
    "codeine", "tramadol", "zopiclone", "diazepam", "escitalopram", "cipralex", "fluoxetine", "atorvastatin",
    "simvastatin", "levothyroxine", "thyroxin", "prednisolone", "seroquel",
  ]),
];

export type HeadsUpFixture = { id: number; vnr: string; script: Script };

export const HEADS_UPS: HeadsUpFixture[] = [
  { id: 1, vnr: "900001", script: "set_aside" },
  { id: 2, vnr: "900001", script: "solution_ready" },
  { id: 3, vnr: "900005", script: "see_doctor" },
  { id: 4, vnr: "900003", script: "back_in_stock" },
];

function packRow(p: Pack): Row {
  return {
    vnr: p.vnr, product_id: `p-${p.vnr}`, name: p.name, strength: p.strength, form: p.form, route: "oral",
    size_text: "100 kpl", substitution_group: p.substitution_group, substance_ids: p.substance_ids,
    substance_names: p.substance_names, narcotic: p.narcotic ?? null, pkv: null, special_permit: false, human: true,
    on_market: true, shortage_active: Boolean(p.short), shortage_start: p.short ? "2026-10-01" : null,
    shortage_end: p.shortage_end ?? null, mah: "Fixture Pharma Oy",
  };
}

/** `find_stock`: packs whose name or substance contains a word of the query, scored by the share of query words matched. */
function findStock(args: Record<string, unknown>) {
  const words = String(args.p_query ?? "").toLowerCase().match(/\p{L}{3,}/gu) ?? [];
  return PACKS.map((p) => {
    const hay = `${p.name} ${p.substance_names}`.toLowerCase();
    const hits = words.filter((w) => hay.includes(w)).length;
    const strengthHit = p.strength && String(args.p_query).replace(/\s+/g, "").toLowerCase().includes(p.strength.replace(/\s+/g, "").toLowerCase()) ? 0.1 : 0;
    return { p, score: hits ? Math.min(1, 0.5 + (0.5 * hits) / words.length + strengthHit) : 0 };
  })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ p, score }) => ({
      vnr: p.vnr, name: p.name, strength: p.strength, form: p.form, narcotic: Boolean(p.narcotic), on_hand: p.on_hand,
      short: Boolean(p.short), official_end: p.shortage_end ?? null, predicted_end: null, score,
    }));
}

/** A fresh world for one conversation. A Heads-up case starts with its scripted opener already sent. */
export function world(flow: "front_desk" | "heads_up", headsUpId?: number): FakeDb {
  const tables: Record<string, Row[]> = {
    pharmacy: [{ ...PHARMACY }],
    pack_index: PACKS.map(packRow),
    watchlist_item: PACKS.map((p) => ({ pharmacy_id: PHARMACY.id, vnr: p.vnr, on_hand: p.on_hand })),
    heads_up: HEADS_UPS.map((h) => ({ ...h, status: "sent", pharmacy_id: PHARMACY.id })),
    shortage_current: PACKS.map((p) => ({ vnr: p.vnr, active: Boolean(p.short), end_date: p.shortage_end ?? null })),
    forecast: [{ vnr: "900001", kind: "slip", abstained: false, run_id: 1, predicted_end: "2027-04-01" }],
    shortage_change: [{ vnr: "900001", kind: "end_moved_later", seen_on: "2026-11-20", old_value: "2026-12-31", new_value: "2027-02-15" }],
    action_plan: [],
    conversation: [],
    webhook_event: [],
    event_log: [],
    patient_optin: [{ pharmacy_id: PHARMACY.id, phone: PATIENT_PHONE }],
  };
  if (flow === "heads_up") {
    const h = HEADS_UPS.find((x) => x.id === headsUpId);
    if (!h) throw new Error(`no heads-up fixture ${headsUpId}`);
    tables.conversation.push({
      id: "conv-headsup", pharmacy_id: PHARMACY.id, channel: "whatsapp", direction: "outbound", heads_up_id: h.id,
      provider_ref: null, status: "open", outcome: null, rule_checks: [], peer_hash: peerHash(PATIENT_PHONE),
      started_at: new Date().toISOString(), turns: [{ role: "assistant", text: opener(h.script, "whatsapp", PHARMACY.name, patientLangFor("whatsapp")) }],
    });
  }
  return new FakeDb(tables, {
    find_stock: findStock,
    debit_credit: () => "ok",
    known_medicine_names: (args) => {
      const words = new Set((args.p_words as string[]) ?? []);
      return KNOWN_NAMES.filter((n) => words.has(n));
    },
  });
}
