// ARC-130 against a real database: the call backs the agent promises reach the "Call backs"
// list on /app/patients, only for their own pharmacy, and "remind me in a week" is sent once.
//
// Needs the local test stack (TEST_SUPABASE_URL, TEST_SUPABASE_SECRET_KEY) with the medicine
// register loaded; skipped without them. Phones and lines are fakes: nothing is sent. Every
// run touches only the pharmacies it makes, and its numbers are random, so runs side by side
// on the shared stack do not collide.

import { randomInt, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Db } from "@/lib/supabase/admin";
import type { Pharmacy } from "@/lib/supabase/pharmacy";
import { CALLED_BACK, markCalledBack, openCallbacks } from "./callbacks";
import { sendHeadsUp } from "./heads-up";
import type { Providers } from "./providers";
import { dueReminders, runReminders } from "./reminders";
import { opener } from "./scripts";
import { CONVERSATION_COLUMNS, runTool, type Conversation } from "./tools";

const url = process.env.TEST_SUPABASE_URL;
const key = process.env.TEST_SUPABASE_SECRET_KEY;

// The server action asks lib/session who is signed in and lib/supabase/admin for the database; the tests answer.
const ctx = vi.hoisted(() => ({ pharmacy: null as { id: string } | null, db: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error(`redirect ${to}`), { redirectTo: to });
  },
}));
vi.mock("@/lib/session", () => ({ requirePharmacy: async () => ({ user: null, pharmacy: ctx.pharmacy }) }));
vi.mock("@/lib/supabase/admin", () => ({ adminDb: () => ctx.db }));
vi.mock("@/lib/comms/providers", () => ({ providers: {} }));

const KETIPINOR_DEPOT_300 = "384498"; // in shortage in the stack's register

const digits = (n: number) => Array.from({ length: n }, () => randomInt(10)).join("");
const phone = () => `+35840${digits(7)}`;
/** 10:00 UTC today: inside 09:00 to 18:00 in Helsinki, the only hours in which a reminder leaves (ARC-132). */
const atMidday = () => {
  const d = new Date();
  d.setUTCHours(10, 0, 0, 0);
  return d;
};

function fakeProviders() {
  const calls: { to: string }[] = [];
  const texts: { to: string; body: string }[] = [];
  const providers: Providers = {
    async placeCall(input) {
      calls.push(input);
      return `conv_${randomUUID()}`;
    },
    async sendWhatsApp(input) {
      texts.push(input);
      return `SM${randomUUID().replace(/-/g, "")}`;
    },
    async forgetCall() {},
    async callTranscript() {
      return null;
    },
  };
  return { providers, calls, texts };
}

/** Runs the server action and returns where it redirected to. */
async function redirected(action: () => Promise<unknown>): Promise<string> {
  try {
    await action();
  } catch (e) {
    const to = (e as { redirectTo?: string }).redirectTo;
    if (to) return to;
    throw e;
  }
  throw new Error("no redirect");
}

describe.skipIf(!url || !key)("call backs and reminders against the database (ARC-130)", () => {
  let db: Db;
  const users: string[] = [];
  const pharmacies: string[] = [];

  beforeAll(() => {
    process.env.COMMS_SECRET = "test-secret";
    process.env.TWILIO_ACCOUNT_SID = "ACtest";
    process.env.TWILIO_AUTH_TOKEN = "test";
    db = createClient(url!, key!, { auth: { persistSession: false } });
    ctx.db = db;
  });

  afterAll(async () => {
    if (!db) return;
    if (pharmacies.length) await db.from("pharmacy").delete().in("id", pharmacies);
    for (const u of users) await db.auth.admin.deleteUser(u);
  });

  async function seedPharmacy(credits: number): Promise<Pharmacy> {
    const id = randomUUID();
    const user = await db.auth.admin.createUser({ email: `arc130-${id}@example.com`, password: `pw-${id}`, email_confirm: true });
    if (user.error) throw user.error;
    users.push(user.data.user.id);
    const { data, error } = await db
      .from("pharmacy")
      .insert({ owner: user.data.user.id, name: "Apteekki Otaniemi", voice_line: `+3589${digits(10)}`, whatsapp_line: `+1415${digits(10)}` })
      .select("id, name, voice_line, whatsapp_line, opening_hours")
      .single();
    if (error) throw error;
    pharmacies.push(data.id);
    const watch = await db.from("watchlist_item").insert({ pharmacy_id: data.id, vnr: KETIPINOR_DEPOT_300, on_hand: 0 });
    if (watch.error) throw watch.error;
    if (credits > 0) {
      const grant = await db.from("credit_ledger").insert({ pharmacy_id: data.id, delta: credits, reason: "subscription_grant", idem_key: `grant:${id}` });
      if (grant.error) throw grant.error;
    }
    return data as Pharmacy;
  }

  async function optIn(pharmacy: Pharmacy, number: string, channel: "voice" | "whatsapp" = "whatsapp") {
    const { data, error } = await db
      .from("patient_optin")
      .insert({ pharmacy_id: pharmacy.id, vnr: KETIPINOR_DEPOT_300, phone: number, channel_pref: channel, opted_in_at: new Date(Date.now() - 30 * 86_400_000).toISOString() })
      .select("id")
      .single();
    if (error) throw error;
    return data.id as number;
  }

  async function inboundConversation(pharmacy: Pharmacy): Promise<Conversation> {
    const { data, error } = await db
      .from("conversation")
      .insert({ pharmacy_id: pharmacy.id, channel: "voice", direction: "inbound", provider_ref: `conv_${randomUUID()}` })
      .select(CONVERSATION_COLUMNS)
      .single();
    if (error) throw error;
    return data as unknown as Conversation;
  }

  /** A see_doctor contact answered "remind me" `days` ago, as recordChoice leaves it. */
  async function answeredRemind(pharmacy: Pharmacy, optinId: number, days: number) {
    const at = new Date(Date.now() - days * 86_400_000).toISOString();
    const { data, error } = await db
      .from("heads_up")
      .insert({
        pharmacy_id: pharmacy.id,
        vnr: KETIPINOR_DEPOT_300,
        optin_id: optinId,
        channel: "whatsapp",
        script: "see_doctor",
        status: "answered",
        result: { key: "2", meaning: "Wants a reminder in a week" },
        idem_key: `headsup:${pharmacy.id}:${KETIPINOR_DEPOT_300}:${optinId}:see_doctor:test-${randomUUID()}`,
        created_at: at,
        answered_at: at,
      })
      .select("id")
      .single();
    if (error) throw error;
    return data.id as number;
  }

  async function headsUps(pharmacy: Pharmacy) {
    const { data, error } = await db.from("heads_up").select("id, optin_id, script, status, result").eq("pharmacy_id", pharmacy.id).order("id");
    if (error) throw error;
    return data;
  }

  describe("the call-back list", () => {
    it("lists a front-desk call back with the full number for its own pharmacy only, and done removes it", async () => {
      const mine = await seedPharmacy(0);
      const other = await seedPharmacy(0);
      const caller = phone();
      const conv = await inboundConversation(mine);
      expect((await runTool(db, conv, "request_callback", { phone: caller })).result).toMatchObject({ recorded: true });

      const list = await openCallbacks(db, mine.id);
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ ref: `c:${conv.id}`, source: "front_desk", channel: "voice", phone: caller, script: null });
      expect(Date.now() - new Date(list[0].askedAt).getTime()).toBeLessThan(60_000);

      // Another pharmacy's account sees nothing of it and cannot close it.
      expect(await openCallbacks(db, other.id)).toEqual([]);
      expect(await markCalledBack(db, other.id, `c:${conv.id}`)).toBe(false);
      const { markCallbackDone } = await import("@/app/app/patients/actions");
      const form = new FormData();
      form.set("ref", `c:${conv.id}`);
      ctx.pharmacy = { id: other.id };
      expect(await redirected(() => markCallbackDone(form))).toBe("/app/patients?called=gone#callbacks");
      expect(await openCallbacks(db, mine.id)).toHaveLength(1);

      // Its own pharmacist marks it done: off the list, number cleared, an event line without the number.
      ctx.pharmacy = { id: mine.id };
      expect(await redirected(() => markCallbackDone(form))).toBe("/app/patients?called=1#callbacks");
      expect(await openCallbacks(db, mine.id)).toEqual([]);
      const row = await db.from("conversation").select("callback_phone, outcome").eq("id", conv.id).single();
      expect(row.data).toMatchObject({ callback_phone: null, outcome: { kind: "callback", called_back_at: expect.any(String) } });
      const log = await db.from("event_log").select("message, data").eq("pharmacy_id", mine.id).ilike("message", "Call back done%");
      expect(log.data).toHaveLength(1);
      expect(JSON.stringify(log.data)).not.toContain(caller.slice(4));
      // A second press changes nothing.
      expect(await markCalledBack(db, mine.id, `c:${conv.id}`)).toBe(false);
    });

    it("lists a Heads-up answered with a call-back wish, with the opt-in's number and the medicine", async () => {
      const pharmacy = await seedPharmacy(3);
      const other = await seedPharmacy(0);
      const number = phone();
      await optIn(pharmacy, number);
      const fake = fakeProviders();
      // see_doctor: the shelf is empty here, and "set aside" goes out only with a pack on it (ARC-132).
      const sent = await sendHeadsUp(db, fake.providers, pharmacy, { vnr: KETIPINOR_DEPOT_300, script: "see_doctor" });
      expect(sent.results.map((r) => r.status)).toEqual(["placed"]);
      const [head] = await headsUps(pharmacy);
      const { data: conv } = await db.from("conversation").select(CONVERSATION_COLUMNS).eq("heads_up_id", head.id).single();
      await runTool(db, conv as unknown as Conversation, "request_callback", {});

      const list = await openCallbacks(db, pharmacy.id);
      expect(list).toEqual([
        expect.objectContaining({ ref: `h:${head.id}`, source: "heads_up", channel: "whatsapp", phone: number, vnr: KETIPINOR_DEPOT_300, product: "Ketipinor", script: "see_doctor" }),
      ]);
      expect(await openCallbacks(db, other.id)).toEqual([]);
      expect(await markCalledBack(db, other.id, `h:${head.id}`)).toBe(false);

      expect(await markCalledBack(db, pharmacy.id, `h:${head.id}`)).toBe(true);
      expect(await openCallbacks(db, pharmacy.id)).toEqual([]);
      expect((await headsUps(pharmacy))[0]).toMatchObject({ status: "answered", result: { key: CALLED_BACK.key, meaning: CALLED_BACK.meaning } });
    });

    it("ignores a ref that is not a call back", async () => {
      const pharmacy = await seedPharmacy(0);
      for (const ref of ["", "c:not-a-uuid", "h:abc", `x:${randomUUID()}`, "h:1; drop table heads_up"]) {
        expect(await markCalledBack(db, pharmacy.id, ref)).toBe(false);
      }
    });
  });

  describe("the reminder a patient asked for", () => {
    it("sends the same script once, eight days after the answer, to that patient only", async () => {
      const pharmacy = await seedPharmacy(5);
      const asked = phone();
      const optinId = await optIn(pharmacy, asked);
      await optIn(pharmacy, phone()); // another patient of the same medicine: not contacted
      const answer = await answeredRemind(pharmacy, optinId, 8);
      const fake = fakeProviders();

      const first = await runReminders(db, fake.providers, { pharmacyId: pharmacy.id, now: atMidday() });
      expect(first.map((r) => [r.id, r.result?.status])).toEqual([[answer, "placed"]]);
      expect(fake.texts).toHaveLength(1);
      expect(fake.texts[0]).toMatchObject({ to: asked, body: opener("see_doctor", "whatsapp", pharmacy.name) });
      const rows = await headsUps(pharmacy);
      expect(rows.map((r) => [r.optin_id, r.script, r.status])).toEqual([
        [optinId, "see_doctor", "answered"],
        [optinId, "see_doctor", "placed"],
      ]);

      // The next run, and the one a day later, send nothing more for that answer.
      expect(await runReminders(db, fake.providers, { pharmacyId: pharmacy.id, now: atMidday() })).toEqual([]);
      expect(await dueReminders(db, { pharmacyId: pharmacy.id, now: new Date(Date.now() + 86_400_000) })).toEqual([]);
      expect(fake.texts).toHaveLength(1);
      expect(await headsUps(pharmacy)).toHaveLength(2);
    });

    it("waits for the seven days, and sends nothing to an opt-in that was contacted again since", async () => {
      const pharmacy = await seedPharmacy(5);
      const fresh = await optIn(pharmacy, phone());
      await answeredRemind(pharmacy, fresh, 3);
      const contacted = await optIn(pharmacy, phone());
      await answeredRemind(pharmacy, contacted, 9);
      const later = await db.from("heads_up").insert({
        pharmacy_id: pharmacy.id, vnr: KETIPINOR_DEPOT_300, optin_id: contacted, channel: "whatsapp", script: "back_in_stock",
        status: "placed", idem_key: `test:${randomUUID()}`,
      });
      if (later.error) throw later.error;
      const fake = fakeProviders();
      expect(await runReminders(db, fake.providers, { pharmacyId: pharmacy.id, now: atMidday() })).toEqual([]);
      expect(fake.texts).toHaveLength(0);
    });

    it("goes through sendHeadsUp's checks: without credits nothing is sent, and the next run tries again", async () => {
      const pharmacy = await seedPharmacy(0);
      const optinId = await optIn(pharmacy, phone());
      const answer = await answeredRemind(pharmacy, optinId, 8);
      const fake = fakeProviders();
      const run = await runReminders(db, fake.providers, { pharmacyId: pharmacy.id, now: atMidday() });
      expect(run.map((r) => r.result?.status)).toEqual(["blocked"]);
      expect(fake.texts).toHaveLength(0);
      expect((await dueReminders(db, { pharmacyId: pharmacy.id })).map((d) => d.id)).toEqual([answer]);
    });
  });
});
