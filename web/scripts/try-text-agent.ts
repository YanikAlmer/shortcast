// Talks to the WhatsApp agent from the terminal: real Claude, real database, no
// Twilio. Each line you pass is one incoming message; the reply is printed with
// its R13 checks.
//
//   npx tsx scripts/try-text-agent.ts <pharmacy-id> "Do you have Burana 200 mg?" "Can someone call me?"
//   npx tsx scripts/try-text-agent.ts <pharmacy-id> --heads-up <heads_up-id> "How long will this last?"

import { config as loadEnv } from "dotenv";
loadEnv({ path: "../.env", quiet: true });

async function main() {
  const { adminDb } = await import("@/lib/supabase/admin");
  const { PHARMACY_COLUMNS } = await import("@/lib/supabase/pharmacy");
  const { handleWhatsAppMessage } = await import("@/lib/comms/whatsapp");

  const [pharmacyId, ...rest] = process.argv.slice(2);
  const headsUpAt = rest.indexOf("--heads-up");
  const headsUpId = headsUpAt === -1 ? null : Number(rest[headsUpAt + 1]);
  const lines = headsUpAt === -1 ? rest : rest.filter((_, i) => i !== headsUpAt && i !== headsUpAt + 1);
  if (!pharmacyId || lines.length === 0) throw new Error("usage: try-text-agent.ts <pharmacy-id> [--heads-up <id>] <message>...");

  const db = adminDb();
  const { data: pharmacy } = await db.from("pharmacy").select(PHARMACY_COLUMNS).eq("id", pharmacyId).single();
  if (!pharmacy?.whatsapp_line) throw new Error("that pharmacy has no whatsapp_line");

  const phone = headsUpId
    ? (await db.from("heads_up").select("patient_optin(phone)").eq("id", headsUpId).single()).data?.patient_optin
    : null;
  const from = (Array.isArray(phone) ? phone[0]?.phone : (phone as { phone?: string } | null)?.phone) ?? `+3584${String(Date.now()).slice(-8)}`;

  const printer = {
    placeCall: async () => "n/a",
    forgetCall: async () => {},
    callTranscript: async () => null,
    sendWhatsApp: async (m: { body: string }) => {
      console.log(`  agent: ${m.body}`);
      return `SM${Date.now()}`;
    },
  };
  for (const body of lines) {
    console.log(`patient: ${body}`);
    const started = Date.now();
    await handleWhatsAppMessage(db, printer, { sid: `SMtry${Date.now()}`, from, to: pharmacy.whatsapp_line, body });
    console.log(`         (${((Date.now() - started) / 1000).toFixed(1)} s)`);
  }
  const { data: conv } = await db
    .from("conversation").select("outcome, rule_checks, callback_phone").eq("pharmacy_id", pharmacyId)
    .order("started_at", { ascending: false }).limit(1).single();
  console.log("outcome:", JSON.stringify(conv?.outcome), "| call back:", conv?.callback_phone ? "yes" : "no");
  console.log("checks: ", (conv?.rule_checks ?? []).map((c: { rule: string; ok: boolean }) => `${c.ok ? "✓" : "✗"} ${c.rule}`).join(" · "));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
