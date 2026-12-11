// Sets up what the comms demo needs for one pharmacy: its phone lines and hours, a
// few watchlist items with shelf counts, and opt-ins for the phones that will ring.
// Safe to run again; it updates what is there.
//
//   npx tsx scripts/seed-demo.ts --owner demo@example.com \
//     --voice-line +3589XXXXXXX --whatsapp-line +14155238886 \
//     --call +35840XXXXXXX --text +35850XXXXXXX [--credits 20]
//
// --owner is the email of a user that already exists in Supabase Auth.
// --credits adds a manual grant, for when the CREEM webhook has not run yet.

import { config as loadEnv } from "dotenv";
loadEnv({ path: "../.env", quiet: true });

// The demo case from the concept: Ketipinor depot 300 mg is short, the 300 mg tablet is not.
const DEMO_VNR = "384498";
const WATCHLIST = [
  { vnr: "384498", on_hand: 0, monthly_units: 14 }, // Ketipinor 300 mg depottabletti
  { vnr: "041738", on_hand: 4, monthly_units: 6 }, // Ketipinor 300 mg tabletti
  { vnr: "098681", on_hand: 12, monthly_units: 40 }, // Burana 200 mg
];

// Demo data for a made-up pharmacy: what the assistant answers everyday questions from.
const DEMO_INFO = [
  "Address: Otakaari 11, 02150 Espoo, on the ground floor of the shopping centre next to the Aalto University metro station.",
  "Parking: two hours free in the shopping centre garage.",
  "Payment: bank cards, cash and MobilePay. Kela reimbursement is taken off at the till when the customer shows a Kela card.",
  "Collecting a prescription: prescriptions are electronic. Bring a Kela card or photo ID. Someone else can collect with the patient's Kela card.",
  "Renewing a prescription: ask at the counter or in MyKanta. The doctor usually answers within 8 days.",
  "Home delivery: in Espoo on weekdays for 6.90 euros, same day when ordered before 14:00.",
  "Services: dose dispensing in sachets, medicine reviews by appointment, blood pressure measurement, flu vaccinations in autumn.",
  "Old medicines can be returned to the pharmacy free of charge.",
].join("\n");

function arg(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
}

async function main() {
  const { adminDb } = await import("@/lib/supabase/admin");
  const { normalizePhone } = await import("@/lib/comms/config");
  const db = adminDb();
  const must = <T,>(what: string, res: { data: T; error: { message: string } | null }): NonNullable<T> => {
    if (res.error || res.data == null) throw new Error(`${what}: ${res.error?.message ?? "nothing returned"}`);
    return res.data;
  };
  const ok = (what: string, res: { error: { message: string } | null }) => {
    if (res.error) throw new Error(`${what}: ${res.error.message}`);
  };

  const ownerEmail = arg("owner");
  if (!ownerEmail) throw new Error("--owner <email> is required");
  const users = await db.auth.admin.listUsers({ perPage: 1000 });
  ok("list users", users);
  const owner = users.data.users.find((u) => u.email === ownerEmail);
  if (!owner) throw new Error(`no Supabase Auth user with email ${ownerEmail}: create it in the dashboard first`);

  const lines = {
    ...(arg("voice-line") ? { voice_line: normalizePhone(arg("voice-line")!) } : {}),
    ...(arg("whatsapp-line") ? { whatsapp_line: normalizePhone(arg("whatsapp-line")!) } : {}),
    opening_hours: arg("hours") ?? "Monday to Friday 8 to 20, Saturday 9 to 17, closed on Sunday",
    info: arg("info") ?? DEMO_INFO,
  };
  const found = await db.from("pharmacy").select("id").eq("owner", owner.id).maybeSingle();
  ok("find pharmacy", found);
  const existing = found.data;
  const pharmacy = existing
    ? must("update pharmacy", await db.from("pharmacy").update(lines).eq("id", existing.id).select("id, name").single())
    : must(
        "create pharmacy",
        await db.from("pharmacy").insert({ owner: owner.id, name: arg("name") ?? "Apteekki Otaniemi", city: "Espoo", ...lines }).select("id, name").single(),
      );

  ok(
    "watchlist",
    await db.from("watchlist_item").upsert(WATCHLIST.map((w) => ({ pharmacy_id: pharmacy.id, ...w })), { onConflict: "pharmacy_id,vnr" }),
  );

  for (const [flag, channel] of [["call", "voice"], ["text", "whatsapp"]] as const) {
    const phone = arg(flag);
    if (!phone) continue;
    ok(
      `opt-in ${flag}`,
      await db
        .from("patient_optin")
        .upsert({ pharmacy_id: pharmacy.id, vnr: DEMO_VNR, phone: normalizePhone(phone), channel_pref: channel }, { onConflict: "pharmacy_id,vnr,phone" }),
    );
  }

  const credits = Number(arg("credits") ?? 0);
  if (credits > 0) {
    ok(
      "credits",
      await db.from("credit_ledger").insert({ pharmacy_id: pharmacy.id, delta: credits, reason: "manual", idem_key: `seed:${pharmacy.id}:${Date.now()}` }),
    );
  }

  const balance = await db.from("credit_balance").select("balance").eq("pharmacy_id", pharmacy.id).maybeSingle();
  ok("balance", balance);
  console.log(`${pharmacy.name} (${pharmacy.id}) is ready: ${WATCHLIST.length} watchlist items, ${balance.data?.balance ?? 0} credits.`);
}

main().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});
