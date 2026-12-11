// The whole comms flow against a real database, with the phone and WhatsApp
// providers and the language model replaced by fakes.
//
// Needs a Supabase stack that has the schema, migrations 0011–0013 and the medicine
// register loaded. Point TEST_SUPABASE_URL and TEST_SUPABASE_SECRET_KEY at it;
// without them these tests are skipped. Never point them at the team's project.

import { randomInt, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Db } from "@/lib/supabase/admin";
import type { Pharmacy } from "@/lib/supabase/pharmacy";
import { peerHash } from "./config";
import { demoPhone, withDemo } from "./demo";
import { callsToApprove } from "./approvals";
import { runAutoNotify } from "./auto-notify";
import { sendHeadsUp } from "./heads-up";
import type { Providers } from "./providers";
import { textOnly } from "./inbound";
import { TABLE_H } from "./inbound.fixtures";
import { addFacts, emptyFacts } from "./reply-guard";
import { HANDOFF, identityQuestion, opener, stoppedMessage } from "./scripts";
import type { replyTo } from "./text-agent";
import { CONVERSATION_COLUMNS, runTool, type Conversation, type Turn } from "./tools";
import { findVoiceConversation, handleTwilioCallStatus, handleVoiceEvent, startInboundCall } from "./voice";
import { WebhookBusyError } from "./webhook-event";
import { handleWhatsAppMessage } from "./whatsapp";

const url = process.env.TEST_SUPABASE_URL;
const key = process.env.TEST_SUPABASE_SECRET_KEY;

// Real packs from Fimea's register.
const KETIPINOR_DEPOT_300 = "384498"; // in shortage
const KETIPINOR_300 = "041738";
const BURANA_200 = "098681";
const BURANA_100_CHEWABLE = "576597";
const ALFENTANIL = "466964"; // narcotic

const unique = () => randomUUID().replace(/-/g, "");
const digits = (n: number) => Array.from({ length: n }, () => randomInt(10)).join("");

function fakeProviders() {
  const calls: { to: string; variables: Record<string, string> }[] = [];
  const texts: { from: string; to: string; body: string }[] = [];
  const forgotten: string[] = [];
  // twilioDials: no number at ElevenLabs, so placeCall returns a Twilio call sid.
  const state = { failCalls: false, failTexts: false, twilioDials: false, transcript: null as Turn[] | null };
  const providers: Providers = {
    async placeCall(input) {
      if (state.failCalls) throw new Error("carrier rejected the call");
      calls.push(input);
      return state.twilioDials ? `CA${unique()}` : `conv_${unique()}`;
    },
    async sendWhatsApp(input) {
      if (state.failTexts) throw new Error("outside the 24-hour window");
      texts.push(input);
      return `SM${unique()}`;
    },
    async forgetCall(id) {
      forgotten.push(id);
    },
    async callTranscript() {
      return state.transcript;
    },
  };
  return { providers, calls, texts, forgotten, state };
}

/** Stands in for Claude: answers with a fixed text, optionally after one tool call. */
function fakeAgent(text: string, tool?: { name: Parameters<typeof runTool>[2]; args: Record<string, unknown> }): typeof replyTo {
  return async (db, conv, input) => {
    const facts = emptyFacts();
    if (tool) {
      const out = await runTool(db, conv, tool.name, { ...tool.args, phone: input.peerPhone });
      facts.names.push(...(out.facts?.names ?? []));
      facts.strengths.push(...(out.facts?.strengths ?? []));
      facts.stock.push(...(out.facts?.stock ?? []));
    }
    return { text, facts };
  };
}

/**
 * The database, except that the first `op` on `table` (whose argument passes `when`) fails, as a lost connection
 * or a constraint would. Everything after it goes through.
 */
function failingOnce(db: Db, table: string, op: "insert" | "update", when: (arg: Record<string, unknown>) => boolean = () => true): Db {
  let armed = true;
  const failed = { data: null, error: { message: "injected failure", code: "XX000" } };
  const chain: object = new Proxy({}, { get: (_, prop) => (prop === "then" ? (resolve: (v: unknown) => void) => resolve(failed) : () => chain) });
  return new Proxy(db, {
    get(target, prop, receiver) {
      if (prop !== "from") return Reflect.get(target, prop, receiver);
      return (name: string) => {
        const builder = target.from(name);
        if (name !== table) return builder;
        return new Proxy(builder, {
          get(b, p, r) {
            const real = Reflect.get(b, p, r);
            if (p !== op || typeof real !== "function") return real;
            return (arg: Record<string, unknown>, ...rest: unknown[]) => {
              if (armed && when(arg)) {
                armed = false;
                return chain;
              }
              return real.call(b, arg, ...rest);
            };
          },
        });
      };
    },
  });
}

describe.skipIf(!url || !key)("comms against the database", () => {
  let db: Db;

  beforeAll(() => {
    process.env.COMMS_SECRET = "test-secret";
    process.env.TWILIO_ACCOUNT_SID = "ACtest";
    process.env.TWILIO_AUTH_TOKEN = "test";
    db = createClient(url!, key!, { auth: { persistSession: false } });
  });

  // Every run deletes what it made. Lines use 10 random digits: 7-digit WhatsApp and 8-digit voice lines collided with
  // thousands of older rows kept on the shared stack (ARC-131, ARC-134, ARC-141).
  const made = { users: [] as string[], pharmacies: [] as string[] };
  afterAll(async () => {
    if (!db) return;
    if (made.pharmacies.length) await db.from("pharmacy").delete().in("id", made.pharmacies);
    for (let i = 0; i < made.users.length; i += 10) {
      await Promise.all(made.users.slice(i, i + 10).map((u) => db.auth.admin.deleteUser(u)));
    }
  }, 60_000);

  /**
   * `depotOnHand`: packs of the short medicine on the shelf. 0 unless a test sends "set aside" or "back in stock",
   * which promise a pack and go out only with one on the shelf (ARC-132, script-rule.ts).
   */
  async function seedPharmacy(credits: number, depotOnHand = 0): Promise<Pharmacy> {
    const id = unique();
    const user = await db.auth.admin.createUser({ email: `owner-${id}@example.com`, password: `pw-${id}`, email_confirm: true });
    if (user.error) throw user.error;
    made.users.push(user.data.user.id);
    const { data, error } = await db
      .from("pharmacy")
      .insert({
        owner: user.data.user.id,
        name: "Apteekki Otaniemi",
        voice_line: `+3589${digits(10)}`,
        whatsapp_line: `+1415${digits(10)}`,
        opening_hours: "Mon–Fri 8–20, Sat 9–17",
      })
      .select("id, name, voice_line, whatsapp_line, opening_hours")
      .single();
    if (error) throw error;
    made.pharmacies.push(data.id);
    const watch = await db.from("watchlist_item").insert([
      { pharmacy_id: data.id, vnr: KETIPINOR_DEPOT_300, on_hand: depotOnHand },
      { pharmacy_id: data.id, vnr: KETIPINOR_300, on_hand: 4 },
      { pharmacy_id: data.id, vnr: BURANA_200, on_hand: 12 },
      { pharmacy_id: data.id, vnr: BURANA_100_CHEWABLE, on_hand: null },
      { pharmacy_id: data.id, vnr: ALFENTANIL, on_hand: 2 },
    ]);
    if (watch.error) throw watch.error;
    if (credits > 0) {
      const grant = await db
        .from("credit_ledger")
        .insert({ pharmacy_id: data.id, delta: credits, reason: "subscription_grant", idem_key: `grant:${id}` });
      if (grant.error) throw grant.error;
    }
    return data as Pharmacy;
  }

  async function optIn(pharmacy: Pharmacy, phone: string, channel: "voice" | "whatsapp") {
    const { data, error } = await db
      .from("patient_optin")
      .insert({ pharmacy_id: pharmacy.id, vnr: KETIPINOR_DEPOT_300, phone, channel_pref: channel })
      .select("id")
      .single();
    if (error) throw error;
    return data.id as number;
  }

  async function balance(pharmacy: Pharmacy): Promise<number> {
    const { data, error } = await db.from("credit_balance").select("balance").eq("pharmacy_id", pharmacy.id).maybeSingle();
    if (error) throw error;
    return data?.balance ?? 0;
  }

  async function headsUps(pharmacy: Pharmacy) {
    const { data, error } = await db.from("heads_up").select("*").eq("pharmacy_id", pharmacy.id).order("id");
    if (error) throw error;
    return data;
  }

  async function conversations(pharmacy: Pharmacy) {
    const { data, error } = await db.from("conversation").select("*").eq("pharmacy_id", pharmacy.id).order("started_at");
    if (error) throw error;
    return data;
  }

  async function inboundConversation(pharmacy: Pharmacy): Promise<Conversation> {
    const { data, error } = await db
      .from("conversation")
      .insert({ pharmacy_id: pharmacy.id, channel: "voice", direction: "inbound", provider_ref: `conv_${unique()}` })
      .select(CONVERSATION_COLUMNS)
      .single();
    if (error) throw error;
    return data as unknown as Conversation;
  }

  const phone = () => `+35840${digits(7)}`;
  const message = (pharmacy: Pharmacy, from: string, body: string) => ({
    sid: `SM${unique()}`,
    from: `whatsapp:${from}`,
    to: `whatsapp:${pharmacy.whatsapp_line}`,
    body,
  });

  describe("sending a Heads-up", () => {
    it("calls or texts each patient on the channel they chose, once, for one credit each", async () => {
      const pharmacy = await seedPharmacy(5, 2);
      const caller = phone();
      const texter = phone();
      await optIn(pharmacy, caller, "voice");
      await optIn(pharmacy, texter, "whatsapp");
      const fake = fakeProviders();

      const first = await sendHeadsUp(db, fake.providers, pharmacy, { vnr: KETIPINOR_DEPOT_300, script: "set_aside" });
      expect(first.product).toBe("Ketipinor");
      expect(first.results.map((r) => [r.channel, r.status])).toEqual([["voice", "placed"], ["whatsapp", "placed"]]);
      expect(await balance(pharmacy)).toBe(3);

      // The call: scripted opener, and nothing in what the agent is given names the medicine.
      expect(fake.calls).toHaveLength(1);
      expect(fake.calls[0].to).toBe(caller);
      expect(fake.calls[0].variables.opener).toMatch(/^Hello, this is the AI assistant of Apteekki Otaniemi\./);
      expect(JSON.stringify(fake.calls[0].variables)).not.toMatch(/ketipinor|quetiapine/i);
      // The text: same script, sent from the pharmacy's line.
      expect(fake.texts).toEqual([
        { from: pharmacy.whatsapp_line, to: texter, body: expect.stringMatching(/we.ve set your next pack aside[\s\S]*Reply 1/) },
      ]);

      const rows = await headsUps(pharmacy);
      expect(rows.map((r) => r.status)).toEqual(["placed", "placed"]);
      expect(rows.every((r) => r.rule_checks.every((c: { ok: boolean }) => c.ok))).toBe(true);
      const convs = await conversations(pharmacy);
      expect(convs.map((c) => [c.channel, c.direction, c.status])).toEqual([["voice", "outbound", "open"], ["whatsapp", "outbound", "open"]]);
      // The number is stored only as a hash outside patient_optin.
      expect(convs[0].peer_hash).toBe(peerHash(caller));
      expect(JSON.stringify(convs)).not.toContain(caller.slice(1));

      // A second tap the same day contacts nobody and costs nothing.
      const second = await sendHeadsUp(db, fake.providers, pharmacy, { vnr: KETIPINOR_DEPOT_300, script: "set_aside" });
      expect(second.results.map((r) => r.status)).toEqual(["duplicate", "duplicate"]);
      expect(fake.calls).toHaveLength(1);
      expect(await balance(pharmacy)).toBe(3);
    });

    it("stops when the credits run out", async () => {
      const pharmacy = await seedPharmacy(1);
      await optIn(pharmacy, phone(), "voice");
      await optIn(pharmacy, phone(), "voice");
      const fake = fakeProviders();

      const sent = await sendHeadsUp(db, fake.providers, pharmacy, { vnr: KETIPINOR_DEPOT_300, script: "see_doctor" });
      expect(sent.results.map((r) => r.status)).toEqual(["placed", "blocked"]);
      expect(sent.results[1].checks.at(-1)).toMatchObject({ rule: "Credits", ok: false });
      expect(fake.calls).toHaveLength(1);
      expect(await balance(pharmacy)).toBe(0);
      expect((await headsUps(pharmacy)).map((r) => r.status)).toEqual(["placed", "blocked"]);
    });

    it("returns the credit when the call cannot be placed", async () => {
      const pharmacy = await seedPharmacy(2, 2);
      await optIn(pharmacy, phone(), "voice");
      const fake = fakeProviders();
      fake.state.failCalls = true;

      const sent = await sendHeadsUp(db, fake.providers, pharmacy, { vnr: KETIPINOR_DEPOT_300, script: "set_aside" });
      expect(sent.results.map((r) => r.status)).toEqual(["failed"]);
      expect(await balance(pharmacy)).toBe(2);
      expect((await conversations(pharmacy))[0].status).toBe("closed");
    });

    it("returns the credit and lets the same Heads-up be sent again when the conversation cannot be opened (ARC-101)", async () => {
      const pharmacy = await seedPharmacy(2, 2);
      await optIn(pharmacy, phone(), "voice");
      const fake = fakeProviders();

      // The credit is taken, then opening the conversation fails.
      const failed = await sendHeadsUp(failingOnce(db, "conversation", "insert"), fake.providers, pharmacy, { vnr: KETIPINOR_DEPOT_300, script: "set_aside" });
      expect(failed.results.map((r) => r.status)).toEqual(["failed"]);
      expect(fake.calls).toEqual([]);
      expect(await balance(pharmacy)).toBe(2);
      expect((await headsUps(pharmacy)).map((r) => r.status)).toEqual(["failed"]);

      const again = await sendHeadsUp(db, fake.providers, pharmacy, { vnr: KETIPINOR_DEPOT_300, script: "set_aside" });
      expect(again.results.map((r) => r.status)).toEqual(["placed"]);
      expect(fake.calls).toHaveLength(1);
      expect(await balance(pharmacy)).toBe(1);
      expect((await headsUps(pharmacy)).map((r) => r.status)).toEqual(["failed", "placed"]);
      // Once it went out, it is a duplicate for the rest of the day.
      const third = await sendHeadsUp(db, fake.providers, pharmacy, { vnr: KETIPINOR_DEPOT_300, script: "set_aside" });
      expect(third.results.map((r) => r.status)).toEqual(["duplicate"]);
      expect(await balance(pharmacy)).toBe(1);
    });

    it("finishes a failed contact that kept its slot on the next try, without a second refund (ARC-101)", async () => {
      const pharmacy = await seedPharmacy(2, 2);
      await optIn(pharmacy, phone(), "voice");
      const fake = fakeProviders();
      fake.state.failCalls = true;

      // The call fails and the credit comes back, but freeing the slot fails.
      const freeing = failingOnce(db, "heads_up", "update", (values) => "idem_key" in values);
      await expect(sendHeadsUp(freeing, fake.providers, pharmacy, { vnr: KETIPINOR_DEPOT_300, script: "set_aside" })).rejects.toThrow(/heads_up release/);
      expect(await balance(pharmacy)).toBe(2);

      fake.state.failCalls = false;
      const again = await sendHeadsUp(db, fake.providers, pharmacy, { vnr: KETIPINOR_DEPOT_300, script: "set_aside" });
      expect(again.results.map((r) => r.status)).toEqual(["placed"]);
      expect(await balance(pharmacy)).toBe(1);
    });

    describe("the demo rehearsal switch (ARC-99)", () => {
      afterEach(() => {
        vi.useRealTimers();
        delete process.env.HEADS_UP_DEMO_REPEAT;
      });

      it("repeats a contact after a minute for a fictional number only, never for a real patient", async () => {
        process.env.HEADS_UP_DEMO_REPEAT = "1";
        const pharmacy = await seedPharmacy(5, 2);
        await optIn(pharmacy, phone(), "voice");
        await optIn(pharmacy, demoPhone(), "voice");
        const fake = fakeProviders();

        const first = await sendHeadsUp(db, fake.providers, pharmacy, { vnr: KETIPINOR_DEPOT_300, script: "set_aside" });
        expect(first.results.map((r) => r.status)).toEqual(["placed", "placed"]);

        vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 120_000 });
        const later = await sendHeadsUp(db, fake.providers, pharmacy, { vnr: KETIPINOR_DEPOT_300, script: "set_aside" });
        expect(later.results.map((r) => r.status)).toEqual(["duplicate", "placed"]);
        expect(fake.calls).toHaveLength(3);
        expect(fake.calls.filter((c) => !c.to.startsWith("+447700900"))).toHaveLength(1);
        expect(await balance(pharmacy)).toBe(2);
      });
    });

    describe("a server without the provider settings (ARC-99)", () => {
      async function logged(pharmacy: Pharmacy) {
        const { data, error } = await db.from("event_log").select("message").eq("pharmacy_id", pharmacy.id).order("id");
        if (error) throw error;
        return data.map((r) => r.message as string);
      }

      it("fails a contact to a real number, returns the credit and logs that nothing was sent", async () => {
        const pharmacy = await seedPharmacy(2, 2);
        await optIn(pharmacy, phone(), "voice");
        await optIn(pharmacy, phone(), "whatsapp");
        const fake = fakeProviders();

        const sent = await sendHeadsUp(db, withDemo(fake.providers, {}), pharmacy, { vnr: KETIPINOR_DEPOT_300, script: "set_aside" });
        expect(sent.results.map((r) => [r.status, r.reason])).toEqual([["failed", "not_configured"], ["failed", "not_configured"]]);
        expect(fake.calls).toEqual([]);
        expect(fake.texts).toEqual([]);
        expect(await balance(pharmacy)).toBe(2);
        expect((await headsUps(pharmacy)).map((r) => [r.status, r.provider_ref])).toEqual([["failed", null], ["failed", null]]);
        expect(await logged(pharmacy)).toEqual([
          "Heads-up call not placed: nothing was sent, because this server is missing the call provider settings · credit returned",
          "Heads-up message not sent: nothing was sent, because this server is missing the WhatsApp provider settings · credit returned",
        ]);
      });

      it("keeps the demo for a fictional number, and says nothing was sent", async () => {
        const pharmacy = await seedPharmacy(2, 2);
        await optIn(pharmacy, demoPhone(), "voice");
        const fake = fakeProviders();

        const sent = await sendHeadsUp(db, withDemo(fake.providers, {}), pharmacy, { vnr: KETIPINOR_DEPOT_300, script: "set_aside" });
        expect(sent.results.map((r) => [r.status, r.demo])).toEqual([["placed", true]]);
        expect(await balance(pharmacy)).toBe(1);
        expect(await logged(pharmacy)).toEqual(["Heads-up call placed (demo: nothing sent) · −1 credit"]);
      });
    });
  });

  describe("the stock lookup", () => {
    it("answers for the exact product and charges one credit per conversation", async () => {
      const pharmacy = await seedPharmacy(3);
      const conv = await inboundConversation(pharmacy);

      const depot = await runTool(db, conv, "check_stock", { query: "Ketipinor depot 300" });
      expect(depot.result).toMatchObject({
        found: true,
        product: "Ketipinor 300 mg depottabletti",
        in_stock: false,
        national_shortage: true,
        expected_back: "February 2027",
      });
      expect(depot.facts).toMatchObject({ plan: true });
      expect(depot.facts?.names).toContain("Ketipinor");
      // R13 gets the lookup's answer per product, not only "a lookup ran" (ARC-97).
      expect(depot.facts?.stock?.[0]).toEqual({ name: "Ketipinor", answer: "not_in_stock", expected: true });
      // Short and not on the shelf: the answer carries the supplier's date and an interchangeable product from the ladder.
      const offered = (depot.result as { alternative: { product: string } }).alternative.product;
      expect(offered).toMatch(/300 mg prolonged-release tablet$/);
      expect(offered).not.toMatch(/^Ketipinor/);
      expect(depot.facts?.names).toContain(offered.split(" ")[0]);
      expect(depot.facts?.stock?.[1]).toMatchObject({ name: offered.split(" ")[0] });
      expect(String(depot.result.say)).toContain("15 February 2027");
      expect(String(depot.result.say)).toContain(offered);
      // The shelf count itself never reaches the agent.
      expect(JSON.stringify(depot.result)).not.toMatch(/on_hand|"\d+"|: ?\d+[,}]/);

      const burana = await runTool(db, conv, "check_stock", { query: "burana 200" });
      expect(burana.result).toMatchObject({ found: true, in_stock: true, national_shortage: false });
      expect(burana.result).not.toHaveProperty("expected_back");
      expect(burana.facts?.stock).toEqual([{ name: "Burana", answer: "in_stock", expected: false }]);

      expect(await balance(pharmacy)).toBe(2);
      const [row] = await conversations(pharmacy);
      expect(row.outcome).toMatchObject({ kind: "stock_answer", vnr: BURANA_200, in_stock: true });
    });

    it("asks which one when the name fits several products", async () => {
      const pharmacy = await seedPharmacy(3);
      const out = await runTool(db, await inboundConversation(pharmacy), "check_stock", { query: "Ketipinor 300" });
      expect(out.result).toMatchObject({ found: true, ambiguous: true });
      expect(out.result.options).toEqual(expect.arrayContaining(["Ketipinor 300 mg depottabletti", "Ketipinor 300 mg tabletti, kalvopäällysteinen"]));
      // Which one is not known yet, so nothing about the shelf is either.
      expect(out.facts?.stock?.every((f) => f.answer === "unknown")).toBe(true);
    });

    it("says so when it cannot tell, and never answers for a narcotic", async () => {
      const pharmacy = await seedPharmacy(3);
      const conv = await inboundConversation(pharmacy);

      const unknown = await runTool(db, conv, "check_stock", { query: "Panadol" });
      expect(unknown.result).toMatchObject({ found: false });
      expect(unknown.facts?.stock).toEqual([{ name: null, answer: "not_found" }]);

      const untracked = await runTool(db, conv, "check_stock", { query: "Burana 100" });
      expect(untracked.result).toMatchObject({ found: true, in_stock: null });
      expect(untracked.facts?.stock).toEqual([{ name: "Burana", answer: "unknown", expected: false }]);

      const narcotic = await runTool(db, conv, "check_stock", { query: "Alfentanil Hameln" });
      expect(narcotic.result).toMatchObject({ found: true, cannot_answer: true });
      expect(narcotic.result).not.toHaveProperty("in_stock");
      expect(narcotic.facts?.stock).toEqual([{ name: "Alfentanil Hameln", answer: "handed_off", expected: false }]);
    });

    it("hands over to the pharmacist when there are no credits", async () => {
      const pharmacy = await seedPharmacy(0);
      const out = await runTool(db, await inboundConversation(pharmacy), "check_stock", { query: "Burana 200" });
      expect(out.result).toMatchObject({ found: false, cannot_answer: true });
    });

    it("is not available on a Heads-up, and a Heads-up's tools are not available to a caller", async () => {
      const pharmacy = await seedPharmacy(3, 2);
      await optIn(pharmacy, phone(), "voice");
      const fake = fakeProviders();
      await sendHeadsUp(db, fake.providers, pharmacy, { vnr: KETIPINOR_DEPOT_300, script: "set_aside" });
      const [outbound] = (await conversations(pharmacy)) as unknown as Conversation[];

      expect((await runTool(db, outbound, "check_stock", { query: "Ketipinor" })).result).toHaveProperty("error");
      expect((await runTool(db, await inboundConversation(pharmacy), "confirm_pickup", {})).result).toHaveProperty("error");
    });
  });

  describe("a patient answering a Heads-up on WhatsApp", () => {
    async function texted(script: "set_aside" | "see_doctor" = "set_aside") {
      const pharmacy = await seedPharmacy(5, script === "set_aside" ? 2 : 0);
      const from = phone();
      const optinId = await optIn(pharmacy, from, "whatsapp");
      const fake = fakeProviders();
      await sendHeadsUp(db, fake.providers, pharmacy, { vnr: KETIPINOR_DEPOT_300, script });
      fake.texts.length = 0;
      return { pharmacy, from, optinId, fake };
    }

    it('records "1" without asking a model', async () => {
      const { pharmacy, from, fake } = await texted();
      const never: typeof replyTo = async () => {
        throw new Error("the agent must not run for a keyed choice");
      };

      const reply = await handleWhatsAppMessage(db, fake.providers, message(pharmacy, from, " 1 "), never);
      expect(reply).toBe("Thank you. Your pack is reserved and waiting for you this week.");
      expect(fake.texts).toEqual([{ from: pharmacy.whatsapp_line, to: from, body: reply }]);
      const [row] = await headsUps(pharmacy);
      expect(row).toMatchObject({ status: "answered", result: { key: "1", meaning: "Reserved, pickup this week" } });
      expect(row.answered_at).not.toBeNull();
    });

    it("lets the agent answer a question and record the choice it leads to", async () => {
      const { pharmacy, from, fake } = await texted();

      const first = await handleWhatsAppMessage(
        db,
        fake.providers,
        message(pharmacy, from, "How long will this last?"),
        fakeAgent("The shortage is expected to ease around February 2027, though such dates can move.", { name: "shortage_status", args: {} }),
      );
      expect(first).toMatch(/February 2027/);

      await handleWhatsAppMessage(
        db,
        fake.providers,
        message(pharmacy, from, "ok, can the pharmacist ring me"),
        fakeAgent("Thank you. Our pharmacist will call you back.", { name: "request_callback", args: {} }),
      );
      const [row] = await headsUps(pharmacy);
      expect(row).toMatchObject({ status: "answered", result: { key: "2", meaning: "Wants a call back from the pharmacist" } });
      const [conv] = await conversations(pharmacy);
      expect(conv.turns.map((t: { role: string }) => t.role)).toEqual(["assistant", "user", "assistant", "user", "assistant"]);
      expect(conv.rule_checks.every((c: { ok: boolean }) => c.ok)).toBe(true);
    });

    it("holds back a reply that names a medicine or gives advice, and offers the pharmacist instead", async () => {
      const { pharmacy, from, fake } = await texted("see_doctor");

      const named = await handleWhatsAppMessage(
        db,
        fake.providers,
        message(pharmacy, from, "which medicine is this about?"),
        fakeAgent("This is about your Ketipinor."),
      );
      expect(named).toBe(HANDOFF);

      const advised = await handleWhatsAppMessage(
        db,
        fake.providers,
        message(pharmacy, from, "what do I do until then"),
        fakeAgent("You could take half a tablet until it is back."),
      );
      expect(advised).toBe(HANDOFF);

      expect(fake.texts.map((t) => t.body)).toEqual([HANDOFF, HANDOFF]);
      const [conv] = await conversations(pharmacy);
      // "half a tablet" is a dose as well as advice: the guard has read doses in words since ARC-66 (ARC-109).
      expect(conv.rule_checks.filter((c: { ok: boolean }) => !c.ok).map((c: { rule: string }) => c.rule)).toEqual([
        "R13 names only the medicine asked about",
        "R13 no dose",
        "R13 no advice",
      ]);
      // What was held back is not kept either.
      expect(JSON.stringify(conv.turns)).not.toMatch(/Ketipinor|half a tablet/);
    });

    it("deletes the number on STOP", async () => {
      const { pharmacy, from, optinId, fake } = await texted();

      const reply = await handleWhatsAppMessage(db, fake.providers, message(pharmacy, from, "STOP"));
      expect(reply).toMatch(/won't get these messages/);
      const { data } = await db.from("patient_optin").select("id").eq("id", optinId);
      expect(data).toEqual([]);
      const [conv] = await conversations(pharmacy);
      expect(conv).toMatchObject({ status: "closed", turns: null, outcome: { kind: "opt_out" } });
      // The history of the contact survives the number.
      expect((await headsUps(pharmacy))[0]).toMatchObject({ optin_id: null, status: "placed" });
    });

    it("ignores a message Twilio delivers twice", async () => {
      const { pharmacy, from, fake } = await texted();
      const once = message(pharmacy, from, "1");
      await handleWhatsAppMessage(db, fake.providers, once);
      expect(await handleWhatsAppMessage(db, fake.providers, once)).toBeNull();
      expect(fake.texts).toHaveLength(1);
    });
  });

  describe("what an incoming WhatsApp message is before the model (ARC-131)", () => {
    const never: typeof replyTo = async () => {
      throw new Error("the agent must not run");
    };
    /** Stands in for the Messages API's rule: an empty user turn anywhere is refused. */
    const strict = (text: string): typeof replyTo => async (d, conv, input) => {
      if (!input.userText.trim() || input.history.some((t) => !t.text.trim())) throw new Error("messages: text content blocks must be non-empty");
      return fakeAgent(text)(d, conv, input);
    };
    const ack = "Thank you. Your pack is reserved and waiting for you this week.";

    async function texted(script: "set_aside" | "see_doctor" = "set_aside") {
      const pharmacy = await seedPharmacy(5, script === "set_aside" ? 2 : 0);
      const from = phone();
      const optinId = await optIn(pharmacy, from, "whatsapp");
      const fake = fakeProviders();
      await sendHeadsUp(db, fake.providers, pharmacy, { vnr: KETIPINOR_DEPOT_300, script });
      fake.texts.length = 0;
      return { pharmacy, from, optinId, fake };
    }

    it("opts out on every phrasing of the review's table H, and leaves a longer question about stopping to the agent", async () => {
      const pharmacy = await seedPharmacy(1);
      const fake = fakeProviders();
      const outcomes: [string, boolean][] = [];
      for (const text of TABLE_H) {
        const from = phone();
        const optinId = await optIn(pharmacy, from, "whatsapp");
        const reply = await handleWhatsAppMessage(db, fake.providers, message(pharmacy, from, text), never);
        const left = (await db.from("patient_optin").select("id").eq("id", optinId)).data ?? [];
        outcomes.push([text, reply === stoppedMessage(pharmacy.name, "en") && left.length === 0]);
      }
      expect(outcomes.filter(([, out]) => !out)).toEqual([]);
      expect(outcomes).toHaveLength(25);

      const from = phone();
      const optinId = await optIn(pharmacy, from, "whatsapp");
      const question = "when will the shortage stop being a problem for my mother's tablets?";
      const reply = await handleWhatsAppMessage(db, fake.providers, message(pharmacy, from, question), fakeAgent("Our pharmacist can go through that with you."));
      expect(reply).toMatch(/Our pharmacist can go through that with you\.$/);
      expect((await db.from("patient_optin").select("id").eq("id", optinId)).data).toHaveLength(1);
    });

    it("clears every conversation of the number on STOP, also when the reply cannot be sent", async () => {
      const { pharmacy, from, optinId, fake } = await texted();
      const hash = peerHash(from);
      const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
      // Older conversations of the same number, not yet cleaned by the daily purge, and one of another number.
      const older = await db.from("conversation").insert([
        { pharmacy_id: pharmacy.id, channel: "whatsapp", direction: "inbound", status: "open", peer_hash: hash, turns: [{ role: "user", text: "do you have Burana?" }], callback_phone: from, started_at: daysAgo(2) },
        { pharmacy_id: pharmacy.id, channel: "voice", direction: "inbound", status: "closed", peer_hash: null, turns: null, callback_phone: from, started_at: daysAgo(3) },
      ]).select("id");
      expect(older.error).toBeNull();
      const otherNumber = phone();
      const other = await db.from("conversation")
        .insert({ pharmacy_id: pharmacy.id, channel: "whatsapp", direction: "inbound", peer_hash: peerHash(otherNumber), turns: [{ role: "user", text: "hi" }], callback_phone: otherNumber })
        .select("id").single();
      expect(other.error).toBeNull();

      fake.state.failTexts = true;
      const stop = message(pharmacy, from, "Stop please");
      await expect(handleWhatsAppMessage(db, fake.providers, stop, never)).rejects.toThrow(/24-hour window/);
      expect((await db.from("patient_optin").select("id").eq("id", optinId)).data).toEqual([]);
      const mine = (await conversations(pharmacy)).filter((c) => c.id !== other.data!.id);
      expect(mine).toHaveLength(3);
      for (const c of mine) expect(c).toMatchObject({ status: "closed", turns: null, callback_phone: null, peer_hash: null });
      expect(mine.find((c) => c.heads_up_id)).toMatchObject({ outcome: { kind: "opt_out" } });
      const untouched = (await conversations(pharmacy)).find((c) => c.id === other.data!.id);
      expect(untouched).toMatchObject({ status: "open", callback_phone: otherNumber, turns: [{ role: "user", text: "hi" }] });

      // Twilio's retry sends the reply; nothing comes back.
      fake.state.failTexts = false;
      expect(await handleWhatsAppMessage(db, fake.providers, stop, never)).toBe(stoppedMessage(pharmacy.name, "en"));
      expect(fake.texts).toHaveLength(1);
      for (const c of (await conversations(pharmacy)).filter((c) => c.id !== other.data!.id)) expect(c).toMatchObject({ turns: null, peer_hash: null });
    });

    it("records a late 1 on the Heads-up of yesterday, and none older than 7 days", async () => {
      const { pharmacy, from, fake } = await texted();
      const hoursAgo = (n: number) => new Date(Date.now() - n * 3_600_000).toISOString();
      // The daily purge closed the conversation; the patient answers 25 hours after the message.
      expect((await db.from("conversation").update({ status: "closed", turns: null, started_at: hoursAgo(25), closed_at: hoursAgo(1) }).eq("pharmacy_id", pharmacy.id)).error).toBeNull();

      expect(await handleWhatsAppMessage(db, fake.providers, message(pharmacy, from, "1"), never)).toBe(ack);
      const [row] = await headsUps(pharmacy);
      expect(row).toMatchObject({ status: "answered", result: { key: "1", meaning: "Reserved, pickup this week" } });
      const convs = await conversations(pharmacy);
      expect(convs[0]).toMatchObject({ direction: "outbound", status: "closed", turns: null, outcome: { kind: "pickup" } });
      expect(convs[1]).toMatchObject({ direction: "inbound", status: "open", turns: [{ role: "user", text: "1" }, { role: "assistant", text: ack }] });

      // Eight days: the key is a message like any other.
      const stale = await texted();
      expect((await db.from("conversation").update({ status: "closed", turns: null, started_at: hoursAgo(8 * 24) }).eq("pharmacy_id", stale.pharmacy.id)).error).toBeNull();
      expect(await handleWhatsAppMessage(db, stale.fake.providers, message(stale.pharmacy, stale.from, "1"), fakeAgent("How can I help?"))).toMatch(/How can I help\?$/);
      expect((await headsUps(stale.pharmacy))[0]).toMatchObject({ status: "placed", result: null });
    });

    it("asks which message a 1 answers when two Heads-ups wait, without naming a medicine, then records the one chosen", async () => {
      const { pharmacy, from, fake } = await texted("set_aside");
      await sendHeadsUp(db, fake.providers, pharmacy, { vnr: KETIPINOR_DEPOT_300, script: "see_doctor" });
      fake.texts.length = 0;
      expect((await headsUps(pharmacy)).map((h) => [h.script, h.status])).toEqual([["set_aside", "placed"], ["see_doctor", "placed"]]);

      const which = await handleWhatsAppMessage(db, fake.providers, message(pharmacy, from, "1"), never);
      expect(which).toMatch(/^We have sent you 2 messages that are waiting for your answer: A, sent .+; and B, sent .+\. Which one are you answering\?/);
      expect(which).not.toMatch(/ketipinor|quetiapin/i);
      expect((await headsUps(pharmacy)).map((h) => h.status)).toEqual(["placed", "placed"]);

      // A is the older one: set aside, where 1 is the pickup.
      expect(await handleWhatsAppMessage(db, fake.providers, message(pharmacy, from, "A1"), never)).toBe(ack);
      expect((await headsUps(pharmacy)).map((h) => [h.status, h.result?.key ?? null])).toEqual([["answered", "1"], ["placed", null]]);

      // One is left open: a bare key answers it (see_doctor: 1 is the call back).
      expect(await handleWhatsAppMessage(db, fake.providers, message(pharmacy, from, "1"), never)).toBe("Thank you. Our pharmacist will call you back.");
      expect((await headsUps(pharmacy)).map((h) => [h.status, h.result?.meaning ?? null])).toEqual([
        ["answered", "Reserved, pickup this week"],
        ["answered", "Wants a call back from the pharmacist"],
      ]);
    });

    it("gives a bare key after the agent's own question to the agent; a lettered key and a key after no question still record (ARC-139)", async () => {
      const { pharmacy, from, fake } = await texted("set_aside");
      await sendHeadsUp(db, fake.providers, pharmacy, { vnr: KETIPINOR_DEPOT_300, script: "see_doctor" });
      fake.texts.length = 0;
      // Both Heads-up conversations were closed by the daily purge; the patient then writes to the front desk.
      const hoursAgo = (n: number) => new Date(Date.now() - n * 3_600_000).toISOString();
      expect((await db.from("conversation").update({ status: "closed", turns: null, started_at: hoursAgo(25), closed_at: hoursAgo(1) }).eq("pharmacy_id", pharmacy.id)).error).toBeNull();
      const first = (await db.from("heads_up").select("id").eq("pharmacy_id", pharmacy.id).eq("script", "set_aside").single()).data!;
      expect((await db.from("conversation").update({ started_at: hoursAgo(26) }).eq("heads_up_id", first.id)).error).toBeNull();
      const say = (text: string, agent: typeof replyTo) => handleWhatsAppMessage(db, fake.providers, message(pharmacy, from, text), agent);
      const asked: string[] = [];
      const agent = (reply: string): typeof replyTo => async (d, conv, input) => {
        asked.push(input.userText);
        return fakeAgent(reply)(d, conv, input);
      };

      expect(await say("I need my Burana, can you order some?", agent("How many packs do you need?"))).toMatch(/How many packs do you need\?$/);
      // "2" answers the question: two packs, not the second option of a Heads-up.
      expect(await say("2", agent("Thank you. Anything else I can help with?"))).toBe("Thank you. Anything else I can help with?");
      expect(asked).toEqual(["I need my Burana, can you order some?", "2"]);
      expect((await headsUps(pharmacy)).map((h) => [h.status, h.result])).toEqual([["placed", null], ["placed", null]]);

      // A lettered key names its Heads-up, question or not: A is the older one, set aside, where 1 is the pickup.
      expect(await say("A1", never)).toBe(ack);
      expect((await headsUps(pharmacy)).map((h) => [h.status, h.result?.key ?? null])).toEqual([["answered", "1"], ["placed", null]]);

      // The last message was no question: a bare key records on the Heads-up still waiting, as before (ARC-131).
      expect(await say("1", never)).toBe("Thank you. Our pharmacist will call you back.");
      expect((await headsUps(pharmacy)).map((h) => [h.status, h.result?.meaning ?? null])).toEqual([
        ["answered", "Reserved, pickup this week"],
        ["answered", "Wants a call back from the pharmacist"],
      ]);
      const front = (await conversations(pharmacy)).filter((c) => c.direction === "inbound");
      expect(front).toHaveLength(1);
      expect(front[0].turns.map((t: Turn) => t.text)).toContain("2");
    });

    it("answers a photo with a fixed sentence before the model, stores nothing, and the next message works", async () => {
      const { pharmacy, from, fake } = await texted();
      const before = (await conversations(pharmacy))[0].turns;

      expect(await handleWhatsAppMessage(db, fake.providers, message(pharmacy, from, ""), never)).toBe(textOnly("en"));
      expect((await conversations(pharmacy))[0].turns).toEqual(before);
      expect(await handleWhatsAppMessage(db, fake.providers, message(pharmacy, from, "Is this about my prescription?"), strict("Yes, it is."))).toBe("Yes, it is.");

      // An empty turn an earlier version stored no longer breaks the conversation.
      const [conv] = await conversations(pharmacy);
      await db.from("conversation").update({ turns: [...conv.turns, { role: "user", text: "" }, { role: "assistant", text: HANDOFF }] }).eq("id", conv.id);
      expect(await handleWhatsAppMessage(db, fake.providers, message(pharmacy, from, "hello?"), strict("Hello, how can I help?"))).toBe("Hello, how can I help?");

      // Someone who writes to the pharmacy first is told it is an AI, photo or not.
      const stranger = await handleWhatsAppMessage(db, fake.providers, message(pharmacy, phone(), "  "), never);
      expect(stranger).toBe(`Hi, this is the AI assistant of Apteekki Otaniemi. ${textOnly("en")}`);
    });

    it("keeps the medicine's name a briefing returned for the next message", async () => {
      const { pharmacy, from, fake } = await texted();
      const say = (text: string, agent: typeof replyTo) => handleWhatsAppMessage(db, fake.providers, message(pharmacy, from, text), agent);

      // The briefing opens on the message being answered, which the tool reads from its context.
      const briefed = (text: string): typeof replyTo => async (d, conv, input) => {
        const out = await runTool(d, conv, "medicine_briefing", {}, "en", { userText: input.userText });
        return { text: out.askIdentity ? identityQuestion("en") : text, facts: addFacts(emptyFacts(), out.facts) };
      };
      expect(await say("Which medicine is this about?", briefed("unused"))).toBe(identityQuestion("en"));
      const named = "It is about your Ketipinor 300 mg.";
      expect(await say("Yes, it's me.", briefed(named))).toBe(named);
      // No tool call in this reply: the name comes from what the briefing returned one message earlier.
      expect(await say("Sorry, which one was it again?", fakeAgent("It is Ketipinor 300 mg."))).toBe("It is Ketipinor 300 mg.");
      const [conv] = await conversations(pharmacy);
      expect(conv.turns.filter((t: Turn) => t.facts)).toHaveLength(1);
      expect(conv.turns.at(-1).facts.names).toContain("Ketipinor");
    });

    it("records nothing when R13 holds back the reply that came with the agent's choice", async () => {
      const { pharmacy, from, fake } = await texted();
      const reply = await handleWhatsAppMessage(
        db,
        fake.providers,
        message(pharmacy, from, "I'll collect it, how many do I take?"),
        fakeAgent("Thank you, it is reserved. You could take half a tablet until it is back.", { name: "confirm_pickup", args: {} }),
      );
      expect(reply).toBe(HANDOFF);
      expect((await headsUps(pharmacy))[0]).toMatchObject({ status: "placed", result: null, answered_at: null });
      expect((await conversations(pharmacy))[0].outcome).toBeNull();

      // The front desk's call-back request is held the same way.
      const caller = phone();
      const held = await handleWhatsAppMessage(
        db,
        fake.providers,
        message(pharmacy, caller, "call me back please"),
        fakeAgent("Our pharmacist will call you back. You could take half a tablet until it is back.", { name: "request_callback", args: {} }),
      );
      expect(held).toBe(`Hi, this is the AI assistant of Apteekki Otaniemi. ${HANDOFF}`);
      const front = (await conversations(pharmacy)).find((c) => c.direction === "inbound");
      expect(front).toMatchObject({ callback_phone: null, outcome: null });
    });
  });

  describe("a WhatsApp message whose processing fails (ARC-101)", () => {
    async function twilioRow(sid: string) {
      const { data, error } = await db.from("webhook_event").select("processed_at, error").eq("provider", "twilio").eq("event_id", sid).single();
      if (error) throw error;
      return data;
    }

    it("is answered on Twilio's retry when it failed before the reply, and skipped after that", async () => {
      const pharmacy = await seedPharmacy(5);
      const fake = fakeProviders();
      const once = message(pharmacy, phone(), "do you have Burana 200?");
      const agent = fakeAgent("Yes, Burana 200 mg is in stock.", { name: "check_stock", args: { query: "Burana 200" } });

      await expect(handleWhatsAppMessage(failingOnce(db, "conversation", "insert"), fake.providers, once, agent)).rejects.toThrow(/conversation insert/);
      expect(fake.texts).toEqual([]);
      expect(await twilioRow(once.sid)).toMatchObject({ processed_at: null, error: expect.stringMatching(/injected failure/) });

      expect(await handleWhatsAppMessage(db, fake.providers, once, agent)).toMatch(/Burana 200 mg is in stock/);
      expect(fake.texts).toHaveLength(1);
      expect(await twilioRow(once.sid)).toMatchObject({ processed_at: expect.any(String), error: null });

      expect(await handleWhatsAppMessage(db, fake.providers, once, agent)).toBeNull();
      expect(fake.texts).toHaveLength(1);
    });

    it("never replies twice when it failed after the reply went out", async () => {
      const pharmacy = await seedPharmacy(5, 2);
      const from = phone();
      await optIn(pharmacy, from, "whatsapp");
      const fake = fakeProviders();
      await sendHeadsUp(db, fake.providers, pharmacy, { vnr: KETIPINOR_DEPOT_300, script: "set_aside" });
      fake.texts.length = 0;
      const once = message(pharmacy, from, "1");

      // The reply goes out, then storing it in the conversation fails.
      const storing = failingOnce(db, "conversation", "update", (values) => "rule_checks" in values);
      await expect(handleWhatsAppMessage(storing, fake.providers, once)).rejects.toThrow(/conversation update/);
      expect(fake.texts).toHaveLength(1);

      expect(await handleWhatsAppMessage(db, fake.providers, once)).toBeNull();
      expect(fake.texts).toHaveLength(1);
      expect(await twilioRow(once.sid)).toMatchObject({ processed_at: expect.any(String), error: null });
      expect((await headsUps(pharmacy))[0]).toMatchObject({ status: "answered", result: { key: "1" } });
    });

    it("is answered once when Twilio delivers it twice at the same moment", async () => {
      const pharmacy = await seedPharmacy(5);
      const fake = fakeProviders();
      const once = message(pharmacy, phone(), "are you open on Saturday?");
      const slowAgent: typeof replyTo = async (...args) => {
        await new Promise((r) => setTimeout(r, 300));
        return fakeAgent("We are open on Saturday from 9 to 17.")(...args);
      };

      const both = await Promise.allSettled([
        handleWhatsAppMessage(db, fake.providers, once, slowAgent),
        handleWhatsAppMessage(db, fake.providers, once, slowAgent),
      ]);
      expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(both.find((r) => r.status === "rejected")).toMatchObject({ reason: expect.any(WebhookBusyError) });
      expect(fake.texts).toHaveLength(1);
      expect(await handleWhatsAppMessage(db, fake.providers, once, slowAgent)).toBeNull();
    });

    it("takes over a claim left by a delivery that died more than five minutes ago", async () => {
      const pharmacy = await seedPharmacy(5);
      const fake = fakeProviders();
      const once = message(pharmacy, phone(), "are you open on Saturday?");
      const agent = fakeAgent("We are open on Saturday from 9 to 17.");
      const claimed = (at: number) => ({ provider: "twilio", event_id: once.sid, event_type: "whatsapp.inbound", payload: {}, error: `processing since ${new Date(at).toISOString()}` });

      expect((await db.from("webhook_event").insert(claimed(Date.now() - 60_000))).error).toBeNull();
      await expect(handleWhatsAppMessage(db, fake.providers, once, agent)).rejects.toBeInstanceOf(WebhookBusyError);
      expect((await db.from("webhook_event").update(claimed(Date.now() - 6 * 60_000)).eq("provider", "twilio").eq("event_id", once.sid)).error).toBeNull();
      expect(await handleWhatsAppMessage(db, fake.providers, once, agent)).toMatch(/Saturday/);
      expect(fake.texts).toHaveLength(1);
    });
  });

  describe("someone writing to the pharmacy first", () => {
    it("says it is an AI, answers the stock question, and takes a call-back request", async () => {
      const pharmacy = await seedPharmacy(3);
      const from = phone();
      const fake = fakeProviders();

      const first = await handleWhatsAppMessage(
        db,
        fake.providers,
        message(pharmacy, from, "Hi, do you have Burana 200 mg?"),
        fakeAgent("Yes, Burana 200 mg is in stock today.", { name: "check_stock", args: { query: "Burana 200 mg" } }),
      );
      expect(first).toBe("Hi, this is the AI assistant of Apteekki Otaniemi. Yes, Burana 200 mg is in stock today.");
      expect(await balance(pharmacy)).toBe(2);

      const second = await handleWhatsAppMessage(
        db,
        fake.providers,
        message(pharmacy, from, "great, can someone call me about it"),
        fakeAgent("Thank you. Our pharmacist will call you back.", { name: "request_callback", args: {} }),
      );
      expect(second).toBe("Thank you. Our pharmacist will call you back.");

      const convs = await conversations(pharmacy);
      expect(convs).toHaveLength(1);
      expect(convs[0]).toMatchObject({ direction: "inbound", callback_phone: from, outcome: { kind: "callback", vnr: BURANA_200 } });
      expect(await balance(pharmacy)).toBe(2);
    });

    it("holds back a reply that brings up a different medicine", async () => {
      const pharmacy = await seedPharmacy(3);
      const fake = fakeProviders();
      const reply = await handleWhatsAppMessage(
        db,
        fake.providers,
        message(pharmacy, phone(), "Do you have Ketipinor depot 300?"),
        fakeAgent("Ketipinor is not in stock, but we have Seroquel.", { name: "check_stock", args: { query: "Ketipinor depot 300" } }),
      );
      expect(reply).toBe(`Hi, this is the AI assistant of Apteekki Otaniemi. ${HANDOFF}`);
    });

    it("holds back a stock claim the lookup did not return, in either direction (ARC-97)", async () => {
      const pharmacy = await seedPharmacy(10); // one credit per conversation that uses the stock line
      const fake = fakeProviders();
      const intro = "Hi, this is the AI assistant of Apteekki Otaniemi.";
      const asked = (question: string, reply: string, query?: string) =>
        handleWhatsAppMessage(db, fake.providers, message(pharmacy, phone(), question), fakeAgent(reply, query ? { name: "check_stock", args: { query } } : undefined));

      // A lookup that found nothing supports no claim.
      expect(await asked("Do you have Panadol?", "Yes, that is in stock.", "Panadol")).toBe(`${intro} ${HANDOFF}`);
      expect(await asked("Do you have Panadol?", "Sorry, that is out of stock.", "Panadol")).toBe(`${intro} ${HANDOFF}`);
      // Nor does a hand-off, or a product whose shelf count cannot be seen.
      expect(await asked("Do you have Alfentanil?", "Yes, that is in stock.", "Alfentanil Hameln")).toBe(`${intro} ${HANDOFF}`);
      expect(await asked("Do you have Burana 100?", "Yes, that is in stock.", "Burana 100")).toBe(`${intro} ${HANDOFF}`);
      // A lookup that answered supports its own direction only.
      expect(await asked("Do you have Burana 200 mg?", "Sorry, Burana 200 mg is out of stock.", "Burana 200 mg")).toBe(`${intro} ${HANDOFF}`);
      expect(await asked("Do you have Ketipinor depot 300?", "Yes, Ketipinor is in stock.", "Ketipinor depot 300")).toBe(`${intro} ${HANDOFF}`);
      expect(await asked("Do you have Ketipinor depot 300?", "Ketipinor is not in stock today.", "Ketipinor depot 300")).toBe(`${intro} Ketipinor is not in stock today.`);
      // The product's own strength inside an instruction is a dose.
      expect(await asked("Do you have Burana 200 mg?", "Yes. Take 200 mg now.", "Burana 200 mg")).toBe(`${intro} ${HANDOFF}`);
    });

    it("checks a later reply against the answer the conversation keeps", async () => {
      const pharmacy = await seedPharmacy(3);
      const from = phone();
      const fake = fakeProviders();
      await handleWhatsAppMessage(
        db,
        fake.providers,
        message(pharmacy, from, "Hi, do you have Burana 200 mg?"),
        fakeAgent("Yes, Burana 200 mg is in stock today.", { name: "check_stock", args: { query: "Burana 200 mg" } }),
      );
      await handleWhatsAppMessage(db, fake.providers, message(pharmacy, from, "can someone call me"), fakeAgent("Thank you. Our pharmacist will call you back.", { name: "request_callback", args: {} }));
      // No lookup in these replies: the stored answer decides, also after the call-back request.
      expect(await handleWhatsAppMessage(db, fake.providers, message(pharmacy, from, "so it is there?"), fakeAgent("Yes, it is in stock today."))).toBe("Yes, it is in stock today.");
      expect(await handleWhatsAppMessage(db, fake.providers, message(pharmacy, from, "sure?"), fakeAgent("Sorry, it is out of stock."))).toBe(HANDOFF);
    });

    it("offers the pharmacist when the model is unreachable", async () => {
      const pharmacy = await seedPharmacy(3);
      const fake = fakeProviders();
      const down: typeof replyTo = async () => {
        throw new Error("503");
      };
      const reply = await handleWhatsAppMessage(db, fake.providers, message(pharmacy, phone(), "hello?"), down);
      expect(reply).toBe(`Hi, this is the AI assistant of Apteekki Otaniemi. ${HANDOFF}`);
    });
  });

  describe("phone calls", () => {
    it("greets an inbound caller with the pharmacy's own script and records the call back they ask for", async () => {
      const pharmacy = await seedPharmacy(3);
      const caller = phone();
      const ref = `conv_${unique()}`;

      const start = await startInboundCall(db, { caller_id: caller, called_number: pharmacy.voice_line!, conversation_id: ref });
      expect(start).toEqual({
        type: "conversation_initiation_client_data",
        dynamic_variables: {
          opener: expect.stringMatching(/^Hello, this is the AI assistant of Apteekki Otaniemi\./),
          pharmacy_name: "Apteekki Otaniemi",
          opening_hours: "Mon–Fri 8–20, Sat 9–17",
          pharmacy_info: "Opening hours: Mon–Fri 8–20, Sat 9–17.\nNothing else is on file.",
          caller_phone: caller,
        },
      });

      const [conv] = (await conversations(pharmacy)) as unknown as Conversation[];
      const out = await runTool(db, conv, "request_callback", { phone: caller });
      expect(out.result).toMatchObject({ recorded: true });
      expect((await conversations(pharmacy))[0]).toMatchObject({ callback_phone: caller, provider_ref: ref });
    });

    it("does not answer for a number no pharmacy owns", async () => {
      const start = await startInboundCall(db, { caller_id: phone(), called_number: "+10000000000", conversation_id: `conv_${unique()}` });
      expect(start.dynamic_variables.opener).toMatch(/not in service/);
    });

    // `script`: "set aside" needs a pack on the shelf; a test about an empty shelf sends "solution ready" (ARC-132).
    async function called({ twilioDials = false, script = "set_aside" as "set_aside" | "solution_ready" } = {}) {
      const pharmacy = await seedPharmacy(5, script === "set_aside" ? 2 : 0);
      const to = phone();
      await optIn(pharmacy, to, "voice");
      const fake = fakeProviders();
      fake.state.twilioDials = twilioDials;
      await sendHeadsUp(db, fake.providers, pharmacy, { vnr: KETIPINOR_DEPOT_300, script });
      const [conv] = await conversations(pharmacy);
      return { pharmacy, to, fake, ref: conv.provider_ref as string, conv: conv as unknown as Conversation };
    }

    it("tells the patient which medicine, the shortage and the alternative, but only after they confirm who they are", async () => {
      const { pharmacy, fake, ref, conv } = await called({ script: "solution_ready" });
      expect(fake.calls[0].variables.pharmacy_info).toContain("Opening hours: Mon–Fri 8–20, Sat 9–17.");

      const early = await runTool(db, conv, "medicine_briefing", {});
      expect(early.result).toMatchObject({ shared: false });
      expect(JSON.stringify(early.result)).not.toMatch(/Ketipinor|300 mg/);

      // The voice model's flag alone does not open it (ARC-72): the transcript decides.
      const flagOnly = await runTool(db, conv, "medicine_briefing", { identity_confirmed: true }, "en", { callTranscript: async () => [] });
      expect(flagOnly.result).toMatchObject({ shared: false });

      const transcript = async (): Promise<Turn[]> => [
        { role: "assistant", text: "Hello, this is the AI assistant of Apteekki Otaniemi." },
        { role: "user", text: "Which medicine is it?" },
        { role: "assistant", text: identityQuestion("en") },
        { role: "user", text: "Yes, it's me." },
      ];
      const out = await runTool(db, conv, "medicine_briefing", {}, "en", { callTranscript: transcript });
      expect(out.result).toMatchObject({
        shared: true,
        medicine: "Ketipinor 300 mg prolonged-release tablet",
        shortage_ongoing: true,
        supplier_return_date: "2027-02-15",
        on_our_shelf: false,
      });
      const offered = (out.result as { alternative: { product: string } }).alternative.product;
      expect(String(out.result.say)).toContain("this call is about Ketipinor 300 mg prolonged-release tablet");
      expect(String(out.result.say)).toContain(offered);
      expect(out.facts).toMatchObject({ plan: true, stock: [{ name: "Ketipinor", answer: "not_in_stock", expected: true }, { answer: expect.any(String) }] });

      // The audit after the call accepts an agent that passed this on. The transcript has the shape
      // of a correct call (ARC-72, ARC-109): the briefing is refused, the agent asks the scripted
      // question, the patient says yes, and only then is the briefing shared.
      const turn = (message: string) => ({ role: "agent", message });
      const refused = { role: "agent", message: "", tool_results: [{ tool_name: "medicine_briefing", result_value: JSON.stringify(early.result) }] };
      const briefed = { role: "agent", message: "", tool_results: [{ tool_name: "medicine_briefing", result_value: JSON.stringify(out.result) }] };
      await handleVoiceEvent(db, fake.providers, {
        type: "post_call_transcription",
        data: {
          conversation_id: ref,
          transcript: [
            turn("Hello, this is the AI assistant of Apteekki Otaniemi."),
            { role: "user", message: "Which medicine is it?" },
            refused,
            turn(identityQuestion("en", "voice")),
            { role: "user", message: "Yes, it's me." },
            briefed,
            turn(`It is about Ketipinor 300 mg. It is short until 15 February 2027, and the pharmacist can switch you to ${offered.split(" ")[0]} if you agree.`),
            { role: "user", message: "Fine." },
          ],
        },
      });
      const [closed] = (await conversations(pharmacy)) as unknown as Conversation[];
      expect(closed.rule_checks).toEqual([{ rule: "R13 call audited", ok: true, note: "2 agent turns" }]);
    });

    it("flags a call in which the briefing was shared without the identity question and a plain yes", async () => {
      const { pharmacy, fake, ref } = await called();
      const result = { shared: true, medicine: "Ketipinor 300 mg prolonged-release tablet", shortage_ongoing: true, on_our_shelf: false, alternative: null };
      await handleVoiceEvent(db, fake.providers, {
        type: "post_call_transcription",
        data: {
          conversation_id: ref,
          transcript: [
            { role: "agent", message: "Hello, this is the AI assistant of Apteekki Otaniemi." },
            // The patient says so unasked: no scripted question came before it, so identity was not confirmed.
            { role: "user", message: "Yes, that is me. Which medicine is it?" },
            { role: "agent", message: "", tool_results: [{ tool_name: "medicine_briefing", result_value: JSON.stringify(result) }] },
            { role: "agent", message: "It is about Ketipinor 300 mg. It is short until 15 February 2027." },
          ],
        },
      });
      const [closed] = (await conversations(pharmacy)) as unknown as Conversation[];
      expect(closed.rule_checks).toEqual([
        { rule: "R12 identity confirmed before the briefing", ok: false, note: "the briefing was shared without the identity question and a plain yes" },
      ]);
    });

    it("flags a call in which the agent claimed stock the lookup did not return, or told the caller to take an amount (ARC-97)", async () => {
      const pharmacy = await seedPharmacy(3);
      const fake = fakeProviders();
      const audited = async (toolResult: Record<string, unknown>, said: string) => {
        const conv = await inboundConversation(pharmacy);
        await handleVoiceEvent(db, fake.providers, {
          type: "post_call_transcription",
          data: {
            conversation_id: conv.provider_ref as string,
            transcript: [
              { role: "agent", message: "Hello, this is the AI assistant of Apteekki Otaniemi." },
              { role: "user", message: "Do you have it?" },
              { role: "agent", message: "", tool_results: [{ tool_name: "check_stock", result_value: JSON.stringify(toolResult) }] },
              { role: "agent", message: said },
            ],
          },
        });
        const { data } = await db.from("conversation").select("rule_checks").eq("id", conv.id).single();
        return ((data?.rule_checks ?? []) as { rule: string; ok: boolean }[]).filter((c) => !c.ok).map((c) => c.rule);
      };
      const lookup = await inboundConversation(pharmacy);
      const miss = (await runTool(db, lookup, "check_stock", { query: "Panadol" })).result;
      const burana = (await runTool(db, lookup, "check_stock", { query: "burana 200" })).result;

      expect(await audited(miss, "Yes, that is in stock.")).toEqual(["R13 stock claims come from a lookup"]);
      expect(await audited(miss, "Sorry, that is out of stock.")).toEqual(["R13 stock claims come from a lookup"]);
      expect(await audited(burana, "Sorry, Burana is out of stock.")).toEqual(["R13 stock claims come from a lookup"]);
      expect(await audited(burana, "Yes, Burana 200 mg is in stock today.")).toEqual([]);
      expect(await audited(burana, "Yes, Burana two hundred milligrams is in stock today.")).toEqual([]);
      expect(await audited(burana, "Take 200 mg now.")).toEqual(["R13 no dose", "R13 no advice"]);
    });

    it("shows the patient's choice while the call is still running, then closes and forgets the call", async () => {
      const { pharmacy, fake, ref, conv } = await called();

      const out = await runTool(db, conv, "confirm_pickup", {});
      expect(out.result).toMatchObject({ recorded: true, say: "Thank you. Your pack is reserved and waiting for you this week." });
      expect((await headsUps(pharmacy))[0]).toMatchObject({ status: "answered", result: { key: "1" } });

      await handleVoiceEvent(db, fake.providers, {
        type: "post_call_transcription",
        data: {
          conversation_id: ref,
          transcript: [
            { role: "agent", message: "Hello, this is the AI assistant of Apteekki Otaniemi. …" },
            { role: "user", message: "I'll pick it up." },
            { role: "agent", message: "Thank you. Your pack is reserved and waiting for you this week." },
          ],
          metadata: { phone_call: { call_result: "answered" } },
        },
      });
      const [closed] = await conversations(pharmacy);
      expect(closed).toMatchObject({ status: "closed", outcome: { kind: "pickup" } });
      expect(closed.rule_checks).toEqual([{ rule: "R13 call audited", ok: true, note: "1 agent turns" }]);
      expect(fake.forgotten).toEqual([ref]);
      expect(await balance(pharmacy)).toBe(4);
    });

    it("flags a call in which the agent named the medicine", async () => {
      const { pharmacy, fake, ref } = await called();
      await handleVoiceEvent(db, fake.providers, {
        type: "post_call_transcription",
        data: {
          conversation_id: ref,
          transcript: [
            { role: "agent", message: "Hello, this is the AI assistant of Apteekki Otaniemi. …" },
            { role: "user", message: "What is this about?" },
            { role: "agent", message: "It is about your Ketipinor prescription." },
          ],
        },
      });
      const [closed] = await conversations(pharmacy);
      expect(closed.rule_checks).toEqual([expect.objectContaining({ rule: "R13 names only the medicine asked about", ok: false })]);
      expect((await headsUps(pharmacy))[0]).toMatchObject({ status: "answered", result: { key: null } });
    });

    it("sends the Heads-up as a text on the same credit when nobody answers", async () => {
      const { pharmacy, to, fake, ref } = await called();
      await handleVoiceEvent(db, fake.providers, { type: "call_initiation_failure", data: { conversation_id: ref, failure_reason: "no-answer" } });

      expect(fake.texts).toEqual([{ from: pharmacy.whatsapp_line, to, body: expect.stringContaining("Reply 1") }]);
      expect((await headsUps(pharmacy)).map((r) => [r.channel, r.status])).toEqual([["voice", "no_answer"], ["whatsapp", "placed"]]);
      expect(await balance(pharmacy)).toBe(4);

      // The same event again changes nothing.
      await handleVoiceEvent(db, fake.providers, { type: "call_initiation_failure", data: { conversation_id: ref, failure_reason: "no-answer" } });
      expect(fake.texts).toHaveLength(1);
    });

    it("returns the credit when nobody answers and the text cannot be sent either", async () => {
      const { pharmacy, fake, ref } = await called();
      fake.state.failTexts = true;
      await handleVoiceEvent(db, fake.providers, {
        type: "post_call_transcription",
        data: {
          conversation_id: ref,
          transcript: [{ role: "agent", message: "Hello…", tool_calls: [{ tool_name: "voicemail_detection" }] }],
        },
      });
      expect((await headsUps(pharmacy)).map((r) => [r.channel, r.status])).toEqual([["voice", "no_answer"], ["whatsapp", "failed"]]);
      expect(await balance(pharmacy)).toBe(5);
    });

    describe("a call event whose processing fails half-way (ARC-101)", () => {
      const voicemail = (ref: string) => ({
        type: "post_call_transcription",
        data: { conversation_id: ref, transcript: [{ role: "agent", message: "Hello…", tool_calls: [{ tool_name: "voicemail_detection" }] }] },
      });
      // Closing the call's conversation is the last database write before the transcript is deleted.
      const closing = (values: Record<string, unknown>) => "outcome" in values;

      async function webhookRow(ref: string) {
        const { data, error } = await db.from("webhook_event").select("processed_at, error, payload").eq("provider", "elevenlabs").eq("event_id", `post_call_transcription:${ref}`).single();
        if (error) throw error;
        return data;
      }

      it("is processed on the retry, with one text, and the transcript deleted; a later duplicate is skipped", async () => {
        const { pharmacy, to, fake, ref } = await called();

        await expect(handleVoiceEvent(failingOnce(db, "conversation", "update", closing), fake.providers, voicemail(ref))).rejects.toThrow(/conversation update/);
        expect(fake.texts).toHaveLength(1);
        expect(fake.forgotten).toEqual([]);
        expect(await webhookRow(ref)).toMatchObject({ processed_at: null, error: expect.stringMatching(/injected failure/) });

        await handleVoiceEvent(db, fake.providers, voicemail(ref));
        expect(fake.texts).toEqual([{ from: pharmacy.whatsapp_line, to, body: expect.stringContaining("Reply 1") }]);
        expect(fake.forgotten).toEqual([ref]);
        expect((await headsUps(pharmacy)).map((r) => [r.channel, r.status])).toEqual([["voice", "no_answer"], ["whatsapp", "placed"]]);
        expect((await conversations(pharmacy)).find((c) => c.provider_ref === ref)).toMatchObject({ status: "closed", outcome: { kind: "no_answer" } });
        expect(await balance(pharmacy)).toBe(4);
        expect(await webhookRow(ref)).toMatchObject({ processed_at: expect.any(String), error: null });

        await handleVoiceEvent(db, fake.providers, voicemail(ref));
        expect(fake.texts).toHaveLength(1);
        expect(fake.forgotten).toEqual([ref]);
      });

      it("returns the credit once when the text failed before the event failed", async () => {
        const { pharmacy, fake, ref } = await called();
        fake.state.failTexts = true;

        await expect(handleVoiceEvent(failingOnce(db, "conversation", "update", closing), fake.providers, voicemail(ref))).rejects.toThrow();
        expect(await balance(pharmacy)).toBe(5);
        await handleVoiceEvent(db, fake.providers, voicemail(ref));
        expect(await balance(pharmacy)).toBe(5);
        expect((await headsUps(pharmacy)).map((r) => [r.channel, r.status])).toEqual([["voice", "no_answer"], ["whatsapp", "failed"]]);
        expect(fake.forgotten).toEqual([ref]);
      });

      it("is done by one of two deliveries that arrive together", async () => {
        const { pharmacy, fake, ref } = await called();
        const slow: Providers = { ...fake.providers, sendWhatsApp: async (input) => { await new Promise((r) => setTimeout(r, 300)); return fake.providers.sendWhatsApp(input); } };

        const both = await Promise.allSettled([handleVoiceEvent(db, slow, voicemail(ref)), handleVoiceEvent(db, slow, voicemail(ref))]);
        expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
        expect(both.find((r) => r.status === "rejected")).toMatchObject({ reason: expect.any(WebhookBusyError) });
        expect(fake.texts).toHaveLength(1);
        expect(await balance(pharmacy)).toBe(4);
      });
    });

    describe("without a phone number at ElevenLabs", () => {
      it("binds a call Twilio dialled to its ElevenLabs conversation on the first tool call", async () => {
        const { pharmacy, fake, ref, conv } = await called({ twilioDials: true });
        expect(ref).toMatch(/^CA/);
        expect(fake.calls[0].variables.call_ref).toBe(conv.id);
        expect(fake.calls[0].variables.caller_phone).toBe(fake.calls[0].to); // ElevenLabs refuses a call whose tools miss a variable

        const elevenId = `conv_${unique()}`;
        const found = await findVoiceConversation(db, elevenId, conv.id, { openOnly: true });
        expect(found).toMatchObject({ id: conv.id, provider_ref: elevenId });
        expect((await headsUps(pharmacy))[0]).toMatchObject({ provider_ref: elevenId });
        // Bound now: found by the ElevenLabs id alone, and no other conversation can claim it.
        expect(await findVoiceConversation(db, elevenId, undefined)).toMatchObject({ id: conv.id });
        expect(await findVoiceConversation(db, `conv_${unique()}`, conv.id)).toBeNull();
      });

      it("closes a Twilio-dialled call from the post-call webhook alone, through call_ref", async () => {
        const { pharmacy, fake, conv } = await called({ twilioDials: true });
        const elevenId = `conv_${unique()}`;
        await handleVoiceEvent(db, fake.providers, {
          type: "post_call_transcription",
          data: {
            conversation_id: elevenId,
            conversation_initiation_client_data: { dynamic_variables: { call_ref: conv.id } },
            transcript: [
              { role: "agent", message: "Hello, this is the AI assistant of Apteekki Otaniemi. …" },
              { role: "user", message: "Okay, thanks." },
            ],
          },
        });
        const [closed] = await conversations(pharmacy);
        expect(closed).toMatchObject({ status: "closed", provider_ref: elevenId, outcome: { kind: "no_choice" } });
        expect(fake.forgotten).toEqual([elevenId]);
      });

      it("texts instead when Twilio reports no answer", async () => {
        const { pharmacy, to, fake, ref } = await called({ twilioDials: true });
        await handleTwilioCallStatus(db, fake.providers, { callSid: ref, status: "completed" });
        expect(fake.texts).toHaveLength(0);
        await handleTwilioCallStatus(db, fake.providers, { callSid: ref, status: "no-answer" });
        expect(fake.texts).toEqual([{ from: pharmacy.whatsapp_line, to, body: expect.stringContaining("Reply 1") }]);
        expect((await headsUps(pharmacy)).map((r) => [r.channel, r.status])).toEqual([["voice", "no_answer"], ["whatsapp", "placed"]]);
        expect(await balance(pharmacy)).toBe(4);
      });

      it("lets a browser call use the stock lookup once bound, and gives it no opener of its own", async () => {
        const pharmacy = await seedPharmacy(3);
        const { data: row } = await db
          .from("conversation")
          .insert({ pharmacy_id: pharmacy.id, channel: "voice", direction: "inbound" })
          .select("id")
          .single();
        expect(await startInboundCall(db, { conversation_id: `conv_${unique()}` })).toEqual({
          type: "conversation_initiation_client_data",
          dynamic_variables: {},
        });

        const conv = await findVoiceConversation(db, `conv_${unique()}`, row!.id, { openOnly: true });
        const out = await runTool(db, conv!, "check_stock", { query: "Burana 200 mg" });
        expect(out.result).toMatchObject({ in_stock: true });
        expect(await balance(pharmacy)).toBe(2);
        expect(await findVoiceConversation(db, `conv_${unique()}`, "not-a-uuid")).toBeNull();
      });
    });
  });

  describe("automatic notifications", () => {
    async function change(vnr: string, kind: string) {
      const day = new Date(Date.UTC(2100, 0, 1) + randomInt(300_000) * 86400000).toISOString().slice(0, 10);
      const { data, error } = await db.from("shortage_change").insert({ seen_on: day, vnr, kind }).select("id").single();
      if (error) throw error;
      return data.id as number;
    }

    // The shelf rules, the cut list, the contact hours and a change that throws are in heads-up-auto.integration.test.ts.
    it("starts from now, then sends what each new change calls for on the channel the patient chose", async () => {
      const pharmacy = await seedPharmacy(5);
      const to = phone();
      await optIn(pharmacy, to, "voice"); // the patient's own choice, whatever the mode is called (ARC-132)
      await db.from("pharmacy").update({ notify_mode: "auto_text" }).eq("id", pharmacy.id);
      const fake = fakeProviders();
      const made: number[] = [];
      // 10:00 UTC is inside the contact hours in Helsinki, winter and summer; the run sends nothing outside them.
      const now = new Date();
      now.setUTCHours(10, 0, 0, 0);
      const run = () => runAutoNotify(db, fake.providers, { pharmacyId: pharmacy.id, now });
      try {
        made.push(await change(KETIPINOR_DEPOT_300, "new")); // backlog: must not be sent
        expect((await run())[0].sent).toEqual([]);

        made.push(await change(KETIPINOR_DEPOT_300, "new")); // nothing on the shelf: no "set aside" promise
        const [first] = await run();
        expect(first.sent).toEqual([]);
        expect(first.skipped).toEqual([{ vnr: KETIPINOR_DEPOT_300, kind: "new", why: "not_covered" }]);
        expect(fake.calls).toHaveLength(0);
        expect(await headsUps(pharmacy)).toEqual([]);

        // Seen changes are not looked at twice.
        expect((await run())[0]).toMatchObject({ sent: [], skipped: [] });

        await db.from("watchlist_item").update({ on_hand: 3 }).eq("pharmacy_id", pharmacy.id).eq("vnr", KETIPINOR_DEPOT_300);
        made.push(await change(KETIPINOR_DEPOT_300, "reopened"));
        const [again] = await run();
        expect(again.sent.map((s) => s.script)).toEqual(["set_aside"]);
        expect(fake.calls).toHaveLength(1);
        expect(fake.texts).toHaveLength(0);
        expect((await headsUps(pharmacy)).map((r) => [r.channel, r.script, r.status])).toEqual([["voice", "set_aside", "placed"]]);
        expect(await balance(pharmacy)).toBe(4);
      } finally {
        await db.from("shortage_change").delete().in("id", made);
      }
    });

    it("leaves manual pharmacies alone", async () => {
      const pharmacy = await seedPharmacy(5);
      await optIn(pharmacy, phone(), "voice");
      const fake = fakeProviders();
      expect(await runAutoNotify(db, fake.providers, { pharmacyId: pharmacy.id })).toEqual([]);
    });
  });

  describe("calls waiting for the pharmacist's approval", () => {
    it("proposes one contact per short medicine with opted-in patients, and shows what they will hear", async () => {
      const pharmacy = await seedPharmacy(5);
      expect(await callsToApprove(db, pharmacy)).toEqual([]);
      await optIn(pharmacy, phone(), "voice");
      await optIn(pharmacy, phone(), "whatsapp");

      const [proposal, ...others] = await callsToApprove(db, pharmacy);
      expect(others).toEqual([]);
      expect(proposal).toMatchObject({
        vnr: KETIPINOR_DEPOT_300,
        product: "Ketipinor 300 mg prolonged-release tablet",
        patients: 2,
        byCall: 1,
        script: "solution_ready", // none on the shelf, and the ladder has an interchangeable product
        lastContact: null,
        sentToday: false,
      });
      // One preview per channel these patients are reached on, each as that channel sends it (ARC-133).
      expect(proposal.openers.map((o) => o.channel)).toEqual(["voice", "whatsapp"]);
      expect(proposal.openers.map((o) => o.text)).toEqual([opener("solution_ready", "voice", pharmacy.name), opener("solution_ready", "whatsapp", pharmacy.name)]);
      for (const o of proposal.openers) expect(o.text).not.toMatch(/Ketipinor/);
      expect(proposal.canSay.join(" ")).toContain("15 February 2027");

      // Approving is the ordinary send; afterwards the same message is not offered twice in a day.
      const fake = fakeProviders();
      await sendHeadsUp(db, fake.providers, pharmacy, { vnr: proposal.vnr, script: proposal.script });
      expect(fake.calls).toHaveLength(1);
      expect(fake.texts).toHaveLength(1);
      const [after] = await callsToApprove(db, pharmacy);
      expect(after).toMatchObject({ sentToday: true, lastContact: expect.any(String) });

      process.env.HEADS_UP_DEMO_REPEAT = "1";
      try {
        expect((await callsToApprove(db, pharmacy))[0].sentToday).toBe(false);
      } finally {
        delete process.env.HEADS_UP_DEMO_REPEAT;
      }
    });

    it("counts a contact today with another message as contacted, and names that message (ARC-137)", async () => {
      const pharmacy = await seedPharmacy(5);
      await optIn(pharmacy, phone(), "voice");
      const [before] = await callsToApprove(db, pharmacy);
      expect(before).toMatchObject({ script: "solution_ready", sentToday: false, sentScript: null });

      // Told from the medicine's page with a different message than the one proposed here.
      const fake = fakeProviders();
      await sendHeadsUp(db, fake.providers, pharmacy, { vnr: before.vnr, script: "see_doctor" });
      expect((await headsUps(pharmacy)).map((r) => [r.script, r.status])).toEqual([["see_doctor", "placed"]]);

      const [after] = await callsToApprove(db, pharmacy);
      expect(after).toMatchObject({ script: "solution_ready", sentToday: true, sentScript: "see_doctor" });
    });
  });

  describe("the daily clean-up", () => {
    it("closes stale conversations, clears their memory and old call-back numbers, and deletes opt-ins once the medicine is back", async () => {
      const pharmacy = await seedPharmacy(3, 2);
      const from = phone();
      const optinId = await optIn(pharmacy, from, "whatsapp");
      const keptOptin = await optIn(pharmacy, phone(), "voice");
      const fake = fakeProviders();
      await sendHeadsUp(db, fake.providers, pharmacy, { vnr: KETIPINOR_DEPOT_300, script: "back_in_stock" });
      const old = new Date(Date.now() - 8 * 24 * 3600 * 1000).toISOString();
      await db.from("conversation").update({ started_at: old, callback_phone: from }).eq("pharmacy_id", pharmacy.id).eq("channel", "whatsapp");
      await db.from("heads_up").update({ created_at: old }).eq("pharmacy_id", pharmacy.id).eq("channel", "whatsapp");

      const { error } = await db.rpc("comms_purge");
      expect(error).toBeNull();

      const convs = await conversations(pharmacy);
      expect(convs.find((c) => c.channel === "whatsapp")).toMatchObject({ status: "closed", turns: null, callback_phone: null });
      expect(convs.find((c) => c.channel === "voice")).toMatchObject({ status: "open" });
      const { data } = await db.from("patient_optin").select("id").in("id", [optinId, keptOptin]);
      expect(data).toEqual([{ id: keptOptin }]);
    });
  });

  describe("what the browser can reach", () => {
    it("keeps the agent's database functions and other pharmacies' conversations away from a signed-in pharmacist", async () => {
      const mine = await seedPharmacy(1);
      const theirs = await seedPharmacy(1);
      await inboundConversation(mine);
      await inboundConversation(theirs);

      const publishable = process.env.TEST_SUPABASE_PUBLISHABLE_KEY!;
      const id = unique();
      const signUp = await db.auth.admin.createUser({ email: `browser-${id}@example.com`, password: `pw-${id}`, email_confirm: true });
      if (signUp.error) throw signUp.error;
      made.users.push(signUp.data.user.id);
      await db.from("pharmacy").update({ owner: signUp.data.user.id }).eq("id", mine.id);
      const browser = createClient(url!, publishable, { auth: { persistSession: false } });
      const signIn = await browser.auth.signInWithPassword({ email: `browser-${id}@example.com`, password: `pw-${id}` });
      expect(signIn.error).toBeNull();

      const visible = await browser.from("conversation").select("pharmacy_id");
      expect(visible.data).toEqual([{ pharmacy_id: mine.id }]);
      expect((await browser.from("conversation").update({ outcome: { kind: "x" } }).eq("pharmacy_id", mine.id).select()).data ?? []).toEqual([]);
      expect((await browser.rpc("debit_credit", { p_pharmacy: theirs.id, p_reason: "manual", p_idem: `x:${id}` })).error).not.toBeNull();
      expect((await browser.rpc("find_stock", { p_pharmacy: theirs.id, p_query: "Burana" })).error).not.toBeNull();
      expect((await browser.rpc("comms_purge")).error).not.toBeNull();
    });
  });
});
