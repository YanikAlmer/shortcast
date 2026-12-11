// "Calls waiting for your approval": for every medicine in shortage that has opted-in
// patients, what the system proposes to tell them. Nothing is sent from here; the
// pharmacist reads it and approves (rule R7), and only then sendHeadsUp runs.

import type { Db } from "@/lib/supabase/admin";
import { alternativeLines, loadBriefing, shortageLines, type Briefing } from "./briefing";
import { config, patientLangFor } from "./config";
import { opener, type Channel, type Script } from "./scripts";

export type Proposal = {
  vnr: string;
  product: string;
  patients: number;
  byCall: number;
  script: Script;
  /** The scripted first message, word for word, for each channel these patients are reached on, in their language. */
  openers: { channel: Channel; text: string }[];
  /** What the assistant may add once the patient confirms who they are. */
  canSay: string[];
  lastContact: string | null;
  /** Already contacted today about this medicine, with any message: no second send is offered (DECISIONS, ARC-137). */
  sentToday: boolean;
  /** The message that went out today, which may differ from `script`; null when none did. */
  sentScript: Script | null;
};

/** The message that fits the medicine's situation. The pharmacist can still pick another on the medicine's page. */
export function proposedScript(b: Pick<Briefing, "onShelf" | "alternative">): Script {
  if (b.onShelf) return "set_aside";
  return b.alternative ? "solution_ready" : "see_doctor";
}

function fail(what: string, error: { message: string } | null): asserts error is null {
  if (error) throw new Error(`${what} failed: ${error.message}`);
}

export async function callsToApprove(db: Db, pharmacy: { id: string; name: string }): Promise<Proposal[]> {
  const optins = await db.from("patient_optin").select("vnr, channel_pref").eq("pharmacy_id", pharmacy.id);
  fail("opt-in lookup", optins.error);
  const byVnr = new Map<string, { patients: number; byCall: number }>();
  for (const o of optins.data ?? []) {
    const entry = byVnr.get(o.vnr) ?? { patients: 0, byCall: 0 };
    entry.patients++;
    if (o.channel_pref === "voice") entry.byCall++;
    byVnr.set(o.vnr, entry);
  }
  if (byVnr.size === 0) return [];

  const sent = await db
    .from("heads_up")
    .select("vnr, script, created_at")
    .eq("pharmacy_id", pharmacy.id)
    .in("vnr", [...byVnr.keys()])
    .neq("status", "blocked")
    .order("created_at", { ascending: false })
    .limit(200);
  fail("heads_up lookup", sent.error);
  const today = new Date().toISOString().slice(0, 10);

  const proposals: Proposal[] = [];
  for (const [vnr, count] of byVnr) {
    const briefing = await loadBriefing(db, pharmacy.id, vnr);
    if (!briefing?.shortage.ongoing || briefing.restricted) continue;
    const script = proposedScript(briefing);
    const earlier = (sent.data ?? []).filter((h) => h.vnr === vnr);
    const todays = earlier.find((h) => String(h.created_at).slice(0, 10) === today);
    proposals.push({
      vnr,
      product: briefing.product,
      ...count,
      script,
      openers: (["voice", "whatsapp"] as const)
        .filter((channel) => (channel === "voice" ? count.byCall > 0 : count.patients > count.byCall))
        .map((channel) => ({ channel, text: opener(script, channel, pharmacy.name, patientLangFor(channel)) })),
      canSay: [...shortageLines(briefing), ...alternativeLines(briefing)],
      lastContact: earlier[0]?.created_at ?? null,
      // Any message counts, not only this one: a second promise the same day costs a credit and confuses the patient.
      sentToday: !config.demoRepeat && todays !== undefined,
      sentScript: (todays?.script as Script | undefined) ?? null,
    });
  }
  return proposals.sort((a, b) => Number(a.sentToday) - Number(b.sentToday) || b.patients - a.patients);
}
