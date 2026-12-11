// ARC-140 against a real database: check_stock tells a caller a month from our slip estimate only while the estimate
// still holds (ARC-117), else Fimea's date. find_stock (0013) alone would hand over any non-abstained estimate.
// Needs the local stack of comms.integration.test.ts (TEST_SUPABASE_URL, TEST_SUPABASE_SECRET_KEY); skipped without it.
// The slip rows go into the stack's newest slip run (no new run: migration 0007 guards those) and are deleted after.

import { randomInt, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@/lib/supabase/admin";
import { CONVERSATION_COLUMNS, runTool, type Conversation } from "./tools";

const url = process.env.TEST_SUPABASE_URL;
const key = process.env.TEST_SUPABASE_SECRET_KEY;

// Two packs no other test asks about, both in shortage on the local stack.
const KETIPINOR_400 = "586049";
const DIACOMIT_500 = "452133";

const unique = () => randomUUID().replace(/-/g, "");
const digits = (n: number) => Array.from({ length: n }, () => randomInt(10)).join("");
const DAY = 86_400_000;

describe.skipIf(!url || !key)("ARC-140 check_stock and the slip estimate", () => {
  let db: Db;
  let runId: number | null = null;
  let usable = false;
  let ends: Record<string, string> = {};
  const users: string[] = [];

  beforeAll(async () => {
    db = createClient(url!, key!, { auth: { persistSession: false } });
    const run = await db.from("model_run").select("id, as_of").eq("kind", "slip").order("id", { ascending: false }).limit(1).maybeSingle();
    if (run.error) throw run.error;
    const shortages = await db.from("shortage_current").select("vnr, end_date").in("vnr", [KETIPINOR_400, DIACOMIT_500]);
    if (shortages.error) throw shortages.error;
    ends = Object.fromEntries((shortages.data ?? []).map((s) => [s.vnr as string, String(s.end_date).slice(0, 10)]));
    // The fresh case needs the run to be under 14 days old today; an older stack skips rather than fails.
    usable = Boolean(run.data) && Date.now() - Date.parse(run.data!.as_of as string) < 12 * DAY && Boolean(ends[KETIPINOR_400] && ends[DIACOMIT_500]);
    if (!usable) return;
    runId = run.data!.id as number;
    const slip = (vnr: string, predicted: string, officialAtRun: string) => ({
      run_id: runId, vnr, kind: "slip", probability: 0.7, horizon_days: 90, predicted_end: predicted, abstained: false, drivers: [],
      explanation: { official_end: officialAtRun },
    });
    const inserted = await db.from("forecast").insert([
      // Made against today's official date: current, so the caller hears it.
      slip(KETIPINOR_400, "2028-01-31", ends[KETIPINOR_400]),
      // Made when Fimea still said 30 Sep 2026; Fimea's date has moved since, so the estimate no longer holds.
      slip(DIACOMIT_500, "2027-06-30", "2026-09-30"),
    ]);
    if (inserted.error) throw inserted.error;
  });

  afterAll(async () => {
    if (runId !== null) await db.from("forecast").delete().eq("run_id", runId).eq("kind", "slip").in("vnr", [KETIPINOR_400, DIACOMIT_500]);
    for (const id of users) await db.auth.admin.deleteUser(id);
  });

  async function inboundCall(): Promise<Conversation> {
    const id = unique();
    const user = await db.auth.admin.createUser({ email: `owner-${id}@example.com`, password: `pw-${id}`, email_confirm: true });
    if (user.error) throw user.error;
    users.push(user.data.user.id);
    const pharmacy = await db.from("pharmacy")
      .insert({ owner: user.data.user.id, name: "Apteekki Otaniemi", whatsapp_line: `+1415${digits(10)}`, opening_hours: "Mon–Fri 8–20" })
      .select("id").single();
    if (pharmacy.error) throw pharmacy.error;
    const seeded = await Promise.all([
      db.from("watchlist_item").insert([
        { pharmacy_id: pharmacy.data.id, vnr: KETIPINOR_400, on_hand: 0 },
        { pharmacy_id: pharmacy.data.id, vnr: DIACOMIT_500, on_hand: 0 },
      ]),
      db.from("credit_ledger").insert({ pharmacy_id: pharmacy.data.id, delta: 10, reason: "subscription_grant", idem_key: `seed:${id}` }),
    ]);
    for (const s of seeded) if (s.error) throw s.error;
    const conv = await db.from("conversation")
      .insert({ pharmacy_id: pharmacy.data.id, channel: "voice", direction: "inbound", provider_ref: `conv_${id}` })
      .select(CONVERSATION_COLUMNS).single();
    if (conv.error) throw conv.error;
    return conv.data as unknown as Conversation;
  }

  it("tells the month of a current estimate", async (ctx) => {
    if (!usable) ctx.skip();
    const out = await runTool(db, await inboundCall(), "check_stock", { query: "Ketipinor 400 mg" });
    expect(out.result).toMatchObject({ found: true, in_stock: false, national_shortage: true, expected_back: "January 2028" });
  });

  it("gives Fimea's date, not the month of an estimate made before the official date moved", async (ctx) => {
    if (!usable) ctx.skip();
    // find_stock alone still hands over the stale estimate; check_stock must not pass it on.
    const conv = await inboundCall();
    const raw = await db.rpc("find_stock", { p_pharmacy: conv.pharmacy_id, p_query: "Diacomit 500 mg" });
    expect((raw.data as { predicted_end: string | null }[])[0].predicted_end).toBe("2027-06-30");

    const out = await runTool(db, conv, "check_stock", { query: "Diacomit 500 mg" });
    const fimea = new Date(`${ends[DIACOMIT_500]}T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
    expect(out.result).toMatchObject({ found: true, in_stock: false, expected_back: fimea });
    expect(JSON.stringify(out.result)).not.toContain("June 2027");
  });
});
