// The resolver's plan for one short Swiss pack, as the plan page shows it, and the pharmacist's decision on it
// (ARC-75). The resolver (resolver/, Python) drafts the plan; its publish job (ARC-74) writes it to
// ch_resolver_plan. `plan` is what resolver/rules.py apply() returns. It is read defensively: keys may be
// added, none renamed. Every string stays text, and a link is kept only when it is http(s).
//
// Nothing here sends or orders anything. A decision is a row in ch_resolver_decision (migration 0023), no more.
//
// Reading takes the database client as an argument (the page passes lib/sql.ts), so it is unit-tested with a fake.

import type { Sql } from "postgres";

export const GTIN = /^7680\d{9}$/;
export const MAX_NOTE = 1000; // characters, the same limit as the table's check

/** The ladder in its order (resolver/plan.py KINDS). A kind the app does not know yet goes last, untitled. */
// not_comparable (ARC-128): a register name shows no strength, the pharmacist compares by hand. Plans stored before it lack it.
export const KINDS = ["bwl_supply", "same_substance_pack", "other_strength_or_form", "not_comparable", "partial_quantity", "import", "magistral"] as const;
export type StepKind = (typeof KINDS)[number];
export const FLAGS = ["form_differs", "strength_notation_differs", "authorised_not_verified_available", "not_checked_for_this_pack", "narcotic"] as const;
export type Flag = (typeof FLAGS)[number];
export const SCRIPT_KEYS = ["set_aside", "solution_ready", "see_doctor", "back_in_stock"] as const; // web/lib/comms/scripts.ts
export type ScriptKey = (typeof SCRIPT_KEYS)[number];
export const PURPOSES = ["none", "inform_substitution", "ask_agreement", "ask_new_prescription", "compare_first"] as const;
export type Purpose = (typeof PURPOSES)[number];

export type PlanPack = { gtin: string; name: string; packSize: string; holder: string };
export type PlanQuote = { quote: string; where: string; publisher: string; date: string; url: string | null };
export type PlanStep = {
  kind: StepKind | null; rawKind: string; packs: PlanPack[]; quotes: PlanQuote[]; basis: PlanQuote[]; note: string;
  flags: Flag[]; listEntry: string; listSource: { label: string; url: string | null; date: string } | null;
  manualCheck: { page: string | null; lookFor: string } | null;
  // How many packs the step could name and how many it shows ("4 of 35 shown"); null in plans stored before ARC-128.
  total: number | null; shown: number | null;
};
export type ResolverPlan = {
  // strengthSource (ARC-128): "name", "name_and_register" or "register" (resolver/tools.py _pack_brief); "" before it.
  // declared: the register's declared substances and amounts as one line; dispensingCategory: Swissmedic's category.
  pack: PlanPack & { substance: string; atc: string; strength: string; form: string; dispensingCategory: string; strengthSource: string; declared: string };
  ladderNote: string;
  // status: open, announced, closed_back, closed_unclear (ARC-128), closed_withdrawn, not_listed. lastListed: the last day a
  // withdrawal report was on BWL's list when it has left it since (ARC-128), else "".
  bwl: { status: string; snapshot: string; since: string; remark: string; expectedEndNote: string; sourceUrl: string | null; lastListed: string };
  // text: the calibrated reading of BWL's date (ARC-86); in30/in90: the duration model's probabilities in plans stored before
  // status: predict_ch.calibrated's "withdrawn" | "no_date" | "dated", empty in plans stored before ARC-86
  forecast: { text: string; status: string; in30: number | null; in90: number | null; countedFrom: string; accuracy: string; note: string } | null;
  steps: PlanStep[];
  prescriberNote: { purpose: Purpose | null; text: string };
  patientScript: ScriptKey | null;
  patientScriptPrecondition: string;
  manualChecks: { page: string | null; lookFor: string; why: string }[];
  // A pack of dispensing category A+ (ARC-128): the plan's cautious sentence, a draft no pharmacist has confirmed.
  narcotic: { category: string; note: string; confirmed: boolean } | null;
};
export type Intervention = { rule: string; where: string; what: string };
// note: only for the pharmacy that wrote it, "" for every other one. carriedFrom: the BWL snapshot day of the earlier
// plan the decision was made on, when resolver/publish.py carried it to an unchanged newer plan; null otherwise.
export type Decision = {
  decision: "approved" | "rejected"; note: string; decidedAt: string; byMe: boolean; byPharmacy: string; carriedFrom: string | null;
};
export type ChPharmacy = { id: string; name: string; demo: boolean };
export type RunInfo = { id: string; asOf: string; createdAt: string; mode: string };

export type PlanPage =
  | { state: "not_published" }                                   // the resolver tables do not exist yet
  | { state: "no_pharmacy" }                                     // no Swiss pharmacy, not even the demo one
  | { state: "no_plan"; pharmacy: ChPharmacy; pack: { name: string; packSize: string } | null }
  | { state: "failed"; pharmacy: ChPharmacy; run: RunInfo; error: string }
  | { state: "ok"; pharmacy: ChPharmacy; run: RunInfo; plan: ResolverPlan; interventions: Intervention[]; decision: Decision | null };

// ───────────────────────── reading the plan's JSON ─────────────────────────

const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const oneOf = <T extends string>(all: readonly T[], v: unknown): T | null => (all as readonly string[]).includes(str(v)) ? (v as T) : null;

export function safeUrl(v: unknown): string | null {
  try {
    const u = new URL(str(v));
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

const toPack = (v: unknown): PlanPack => {
  const p = rec(v);
  return { gtin: str(p.gtin), name: str(p.name), packSize: str(p.pack_size), holder: str(p.holder) };
};
const toQuote = (v: unknown): PlanQuote => {
  const q = rec(v);
  return { quote: str(q.quote), where: str(q.where), publisher: str(q.publisher), date: str(q.date), url: safeUrl(q.url) };
};

function toStep(v: unknown): PlanStep {
  const s = rec(v);
  const ls = rec(s.list_source), mc = rec(s.manual_check);
  return {
    kind: oneOf(KINDS, s.kind), rawKind: str(s.kind),
    packs: list(s.packs).map(toPack).filter((p) => p.gtin || p.name),
    quotes: list(s.quotes).map(toQuote).filter((q) => q.quote),
    basis: list(s.basis).map(toQuote).filter((q) => q.quote),
    note: str(s.note),
    flags: list(s.flags).map((f) => oneOf(FLAGS, f)).filter((f): f is Flag => f !== null),
    listEntry: str(s.list_entry),
    listSource: Object.keys(ls).length ? { label: str(ls.label), url: safeUrl(ls.url), date: str(ls.date) } : null,
    manualCheck: Object.keys(mc).length ? { page: safeUrl(mc.page), lookFor: str(mc.look_for) } : null,
    total: num(s.total), shown: num(s.shown),
  };
}

const rank = (s: PlanStep) => (s.kind ? KINDS.indexOf(s.kind) : KINDS.length);

/** The plan JSON (resolver/rules.py apply()) as the page shows it; null when it has no pack at all. */
export function readPlan(raw: unknown): ResolverPlan | null {
  const p = rec(raw);
  const pk = rec(p.pack);
  if (!str(pk.gtin) && !str(pk.name)) return null;
  const b = rec(p.bwl), f = rec(p.forecast), ff = rec(f.forecast), n = rec(p.prescriber_note), nc = rec(p.narcotic);
  return {
    pack: {
      ...toPack(pk), substance: str(pk.substance), atc: str(pk.atc), strength: str(pk.strength), form: str(pk.form),
      dispensingCategory: str(pk.dispensing_category), strengthSource: str(pk.strength_source), declared: str(pk.declared),
    },
    ladderNote: str(p.ladder_note),
    bwl: { status: str(b.status), snapshot: str(b.snapshot), since: str(b.since), remark: str(b.remark), expectedEndNote: str(b.expected_end_note), sourceUrl: safeUrl(b.source_url), lastListed: str(b.last_listed) },
    forecast: Object.keys(ff).length
      ? { text: str(ff.text), status: str(ff.status), in30: num(ff.still_short_in_30_days), in90: num(ff.still_short_in_90_days), countedFrom: str(ff.counted_from), accuracy: str(f.accuracy), note: str(f.note) }
      : null,
    // Ladder order, whatever order the plan lists them in; a stable sort keeps the plan's order within a kind.
    steps: list(p.steps).map(toStep).sort((a, c) => rank(a) - rank(c)),
    prescriberNote: { purpose: oneOf(PURPOSES, n.purpose), text: str(n.text) },
    patientScript: oneOf(SCRIPT_KEYS, p.patient_script),
    patientScriptPrecondition: str(p.patient_script_precondition),
    manualChecks: list(p.manual_checks).map((m) => {
      const o = rec(m);
      return { page: safeUrl(o.page), lookFor: str(o.look_for), why: str(o.why) };
    }).filter((m) => m.page || m.why),
    narcotic: str(nc.category) ? { category: str(nc.category), note: str(nc.note), confirmed: nc.confirmed === true } : null,
  };
}

export function readInterventions(raw: unknown): Intervention[] {
  return list(raw).map((i) => {
    const o = rec(i);
    return { rule: str(o.rule), where: str(o.where), what: str(o.what) };
  }).filter((i) => i.rule || i.what);
}

// ───────────────────────── loading ─────────────────────────

/** The Swiss pharmacy the stock-up list shows: the pharmacy's own if it has one, otherwise the demo one. */
export async function chPharmacy(db: Sql, pharmacyId: string): Promise<ChPharmacy | null> {
  const [ph] = await db<ChPharmacy[]>`
    select id::text, name, demo from ch_pharmacy
    where pharmacy_id = ${pharmacyId} or demo
    order by (pharmacy_id = ${pharmacyId}) desc nulls last, created_at limit 1`;
  return ph ?? null;
}

async function tablesExist(db: Sql, withDecision = false): Promise<boolean> {
  const [r] = await db<{ plan: string | null; decision: string | null }[]>`
    select to_regclass('public.ch_resolver_plan')::text plan, to_regclass('public.ch_resolver_decision')::text decision`;
  return !!r?.plan && (!withDecision || !!r?.decision);
}

type PlanRow = {
  run_id: string; as_of: string; created_at: string; mode: string; status: string; plan: unknown; interventions: unknown; error: string | null;
};
type DecisionRow = {
  decision: "approved" | "rejected"; note: string | null; decided_at: string; decided_by: string; decided_by_pharmacy: string | null;
  pharmacy_name: string | null; decided_on: string | null;
};

/** The newest published plan for this pack and the Swiss pharmacy the stock-up list shows, with its decision. */
export async function loadPlan(db: Sql, me: { userId: string; pharmacyId: string }, gtin: string): Promise<PlanPage> {
  if (!(await tablesExist(db))) return { state: "not_published" };
  const pharmacy = await chPharmacy(db, me.pharmacyId);
  if (!pharmacy) return { state: "no_pharmacy" };
  // Newest run first; within a run the shipped workflow's plan before the agent's.
  const [row] = await db<PlanRow[]>`
    select p.run_id::text, r.as_of::text, r.created_at::text, p.mode, p.status, p.plan, p.interventions, p.error
    from ch_resolver_plan p join ch_resolver_run r on r.id = p.run_id
    where p.ch_pharmacy_id = ${pharmacy.id}::uuid and p.gtin = ${gtin}
    order by p.run_id desc, (p.mode = 'workflow') desc limit 1`;
  if (!row) {
    const [pack] = await db<{ name: string; pack_size: string | null }[]>`select name, pack_size from ch_pack where gtin = ${gtin}`;
    return { state: "no_plan", pharmacy, pack: pack ? { name: pack.name, packSize: pack.pack_size ?? "" } : null };
  }
  const run: RunInfo = { id: row.run_id, asOf: row.as_of, createdAt: row.created_at, mode: row.mode };
  const plan = row.status === "ok" ? readPlan(row.plan) : null;
  if (!plan) return { state: "failed", pharmacy, run, error: row.error ?? "" };
  return { state: "ok", pharmacy, run, plan, interventions: readInterventions(row.interventions), decision: await loadDecision(db, me, run.id, pharmacy.id, gtin) };
}

async function loadDecision(db: Sql, me: { userId: string; pharmacyId: string }, runId: string, chPharmacyId: string, gtin: string): Promise<Decision | null> {
  const [hasTable] = await db<{ t: string | null }[]>`select to_regclass('public.ch_resolver_decision')::text t`;
  if (!hasTable?.t) return null;
  // A row decided before its own run existed was carried over by resolver/publish.py, which keeps decided_at; the
  // plan it was decided on is then the newest earlier plan of the pack made before that moment.
  const [d] = await db<DecisionRow[]>`
    select d.decision, d.note, d.decided_at::text, d.decided_by::text, d.decided_by_pharmacy::text, ph.name pharmacy_name,
      (select r.as_of::text from ch_resolver_plan p join ch_resolver_run r on r.id = p.run_id
       where p.ch_pharmacy_id = d.ch_pharmacy_id and p.gtin = d.gtin and p.run_id < d.run_id and r.created_at <= d.decided_at
         and d.decided_at < (select created_at from ch_resolver_run where id = d.run_id)
       order by p.run_id desc limit 1) decided_on
    from ch_resolver_decision d left join pharmacy ph on ph.id = d.decided_by_pharmacy
    where d.run_id = ${runId}::bigint and d.ch_pharmacy_id = ${chPharmacyId}::uuid and d.gtin = ${gtin}`;
  if (!d) return null;
  return {
    decision: d.decision, decidedAt: d.decided_at, byMe: d.decided_by === me.userId, byPharmacy: d.pharmacy_name ?? "",
    // The demo pharmacy's row is shared by every account: a free-text note stays with the pharmacy that wrote it.
    note: d.decided_by_pharmacy === me.pharmacyId ? d.note ?? "" : "",
    carriedFrom: d.decided_on,
  };
}

// ───────────────────────── the decision ─────────────────────────

export type DecisionInput = { gtin: unknown; runId: unknown; decision: unknown; note: unknown };
export type DecisionResult =
  | { ok: true }
  | { ok: false; error: "signed_out" | "invalid" | "note_too_long" | "not_ready" | "no_plan" | "plan_changed" };

/** Records (or changes) the decision on the plan of `runId` for this pack. Writes one row; sends nothing. A plan
 *  that a newer run has replaced is refused: the page would show the newer plan, undecided. */
export async function saveDecision(
  db: Sql, me: { userId: string; pharmacyId: string } | null, input: DecisionInput,
): Promise<DecisionResult> {
  if (!me) return { ok: false, error: "signed_out" };
  const gtin = str(input.gtin), runId = str(input.runId), decision = oneOf(["approved", "rejected"] as const, input.decision);
  if (!GTIN.test(gtin) || !/^\d{1,18}$/.test(runId) || !decision) return { ok: false, error: "invalid" };
  const note = str(input.note).trim();
  if (note.length > MAX_NOTE) return { ok: false, error: "note_too_long" };
  if (!(await tablesExist(db, true))) return { ok: false, error: "not_ready" };
  const pharmacy = await chPharmacy(db, me.pharmacyId);
  if (!pharmacy) return { ok: false, error: "no_plan" };
  // Only a published plan of the Swiss pharmacy this user may see can be decided on.
  const [plan] = await db<{ ok: number }[]>`
    select 1 ok from ch_resolver_plan
    where run_id = ${runId}::bigint and ch_pharmacy_id = ${pharmacy.id}::uuid and gtin = ${gtin} and status = 'ok'`;
  if (!plan) return { ok: false, error: "no_plan" };
  const [newer] = await db<{ newer: number }[]>`
    select 1 newer from ch_resolver_plan
    where run_id > ${runId}::bigint and ch_pharmacy_id = ${pharmacy.id}::uuid and gtin = ${gtin} limit 1`;
  if (newer) return { ok: false, error: "plan_changed" };
  await db`
    insert into ch_resolver_decision (run_id, ch_pharmacy_id, gtin, decision, note, decided_by, decided_by_pharmacy)
    values (${runId}::bigint, ${pharmacy.id}::uuid, ${gtin}, ${decision}, ${note || null}, ${me.userId}::uuid, ${me.pharmacyId}::uuid)
    on conflict (run_id, ch_pharmacy_id, gtin) do update set
      decision = excluded.decision, note = excluded.note, decided_by = excluded.decided_by,
      decided_by_pharmacy = excluded.decided_by_pharmacy, decided_at = now()`;
  return { ok: true };
}
