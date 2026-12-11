// ARC-133 against a real database: a browser call that cannot start or never connects counts toward
// no 10-minute limit, check_stock charges only for an answer it gave, and a caller on a Heads-up call
// can end the calls (stop_calls). The ElevenLabs client is replaced: no token is minted, nothing is
// called. Needs the local stack of comms.integration.test.ts (TEST_SUPABASE_URL, TEST_SUPABASE_SECRET_KEY);
// skipped without it.

import { randomInt, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Db } from "@/lib/supabase/admin";
import type { Pharmacy } from "@/lib/supabase/pharmacy";
import { peerHash, WEB_CALL_LIMITS } from "./config";
import { sendHeadsUp } from "./heads-up";
import type { Providers } from "./providers";
import { CALLS_STOPPED, CONVERSATION_COLUMNS, runTool, type Conversation } from "./tools";
import { findVoiceConversation, handleVoiceEvent } from "./voice";

const token = vi.hoisted(() => ({ fail: false, minted: 0 }));
vi.mock("./providers", async (original) => ({
  ...(await original<typeof import("./providers")>()),
  elevenLabs: () => ({
    conversationalAi: {
      conversations: {
        getWebrtcToken: async () => {
          if (token.fail) throw new Error("ElevenLabs answered 503");
          token.minted++;
          return { token: "test-token" };
        },
      },
    },
  }),
}));

const url = process.env.TEST_SUPABASE_URL;
const key = process.env.TEST_SUPABASE_SECRET_KEY;

const KETIPINOR_DEPOT_300 = "384498"; // in shortage
const BURANA_200 = "098681";

const unique = () => randomUUID().replace(/-/g, "");
const digits = (n: number) => Array.from({ length: n }, () => randomInt(10)).join("");
const address = () => `198.18.${randomInt(256)}.${randomInt(256)}-${unique()}`;
const real = () => `+35840${digits(7)}`;

describe.skipIf(!url || !key)("ARC-133 against the database", () => {
  let db: Db;
  let route: typeof import("@/app/api/voice/web-call/route");

  beforeAll(async () => {
    process.env.COMMS_SECRET = "test-secret";
    process.env.ELEVENLABS_FRONTDESK_AGENT_ID = "agent_test";
    delete process.env.COMMS_COUNTRY;
    delete process.env.COMMS_DIAL_CODES;
    delete process.env.STOCK_LINE_HOURLY_CAP;
    delete process.env.STOCK_LINE_DAILY_CAP;
    process.env.SUPABASE_URL = url;
    process.env.SUPABASE_SECRET_KEY = key;
    db = createClient(url!, key!, { auth: { persistSession: false } });
    route = await import("@/app/api/voice/web-call/route");
  });

  // Every run deletes what it made; lines use 10 random digits so they do not collide on the shared stack (ARC-141).
  const made = { users: [] as string[], pharmacies: [] as string[] };
  afterAll(async () => {
    if (!db) return;
    if (made.pharmacies.length) await db.from("pharmacy").delete().in("id", made.pharmacies);
    for (let i = 0; i < made.users.length; i += 10) {
      await Promise.all(made.users.slice(i, i + 10).map((u) => db.auth.admin.deleteUser(u)));
    }
  }, 60_000);

  async function seedPharmacy(credits = 0): Promise<Pharmacy> {
    const id = unique();
    const user = await db.auth.admin.createUser({ email: `owner-${id}@example.com`, password: `pw-${id}`, email_confirm: true });
    if (user.error) throw user.error;
    made.users.push(user.data.user.id);
    const { data, error } = await db
      .from("pharmacy")
      .insert({ owner: user.data.user.id, name: "Apteekki Otaniemi", whatsapp_line: `+1415${digits(10)}`, opening_hours: "Mon–Fri 8–20" })
      .select("id, name, voice_line, whatsapp_line, opening_hours")
      .single();
    if (error) throw error;
    made.pharmacies.push(data.id);
    const watch = await db.from("watchlist_item").insert([
      { pharmacy_id: data.id, vnr: KETIPINOR_DEPOT_300, on_hand: 0 },
      { pharmacy_id: data.id, vnr: BURANA_200, on_hand: 12 },
    ]);
    if (watch.error) throw watch.error;
    if (credits) {
      const grant = await db.from("credit_ledger").insert({ pharmacy_id: data.id, delta: credits, reason: "subscription_grant", idem_key: `seed:${id}` });
      if (grant.error) throw grant.error;
    }
    return data as Pharmacy;
  }

  async function balance(pharmacy: Pharmacy): Promise<number> {
    const { data, error } = await db.from("credit_ledger").select("delta").eq("pharmacy_id", pharmacy.id);
    if (error) throw error;
    return (data ?? []).reduce((sum, r) => sum + (r.delta as number), 0);
  }

  async function conversations(pharmacy: Pharmacy) {
    const { data, error } = await db.from("conversation").select("*").eq("pharmacy_id", pharmacy.id).order("started_at");
    if (error) throw error;
    return data ?? [];
  }

  describe("a browser call that does not start", () => {
    const start = (pharmacyId: string, from: string, lang = "en") =>
      route.POST(
        new Request("http://localhost/api/voice/web-call", {
          method: "POST",
          headers: { "content-type": "application/json", "x-real-ip": from, "accept-language": lang },
          body: JSON.stringify({ pharmacy_id: pharmacyId, phone: "+358 40 123 4567" }),
        }),
      );
    const release = (callRef: string, from: string) =>
      route.DELETE(
        new Request("http://localhost/api/voice/web-call", {
          method: "DELETE",
          headers: { "content-type": "application/json", "x-real-ip": from },
          body: JSON.stringify({ call_ref: callRef }),
        }),
      );

    it("answers a JSON error with 502 in the browser's language when no token is issued, and leaves no row", async () => {
      const pharmacy = await seedPharmacy();
      const from = address();
      token.fail = true;
      try {
        const res = await start(pharmacy.id, from, "fi");
        expect(res.status).toBe(502);
        const body = (await res.json()) as { error: string; token?: string };
        expect(body.error).toBe("Puhelu ei alkanut. Yritä uudelleen.");
        expect(body.token).toBeUndefined();
        expect(((await (await start(pharmacy.id, from, "de-CH")).json()) as { error: string }).error).toBe("Der Anruf hat nicht begonnen. Bitte versuchen Sie es erneut.");
        expect(await conversations(pharmacy)).toEqual([]);
        // The walkthrough's case: a presenter retrying more often than the 10-minute limit is not locked out.
        for (let i = 0; i < WEB_CALL_LIMITS.caller[0].max; i++) expect((await start(pharmacy.id, from)).status).toBe(502);
      } finally {
        token.fail = false;
      }
      expect((await start(pharmacy.id, from)).status).toBe(200);
      expect(await conversations(pharmacy)).toHaveLength(1);
    });

    it("releases a call the page reports as never connected: closed, unbindable, and out of the 10-minute count", async () => {
      const pharmacy = await seedPharmacy();
      const from = address();
      const max = WEB_CALL_LIMITS.caller[0].max;
      const refs: string[] = [];
      for (let i = 0; i < max; i++) {
        const session = (await (await start(pharmacy.id, from)).json()) as { dynamicVariables: { call_ref: string } };
        refs.push(session.dynamicVariables.call_ref);
      }
      expect((await start(pharmacy.id, from)).status).toBe(429);

      for (const ref of refs) expect((await release(ref, from)).status).toBe(204);
      const rows = await conversations(pharmacy);
      expect(rows.map((r) => [r.status, r.outcome])).toEqual(refs.map(() => ["closed", { kind: "not_started" }]));
      // A released row is not bound if the call did start after all: it gets no tools.
      expect(await findVoiceConversation(db, `conv_${unique()}`, refs[0], { openOnly: true })).toBeNull();
      // The same caller may start again; the released calls still count toward the hourly limit.
      expect((await start(pharmacy.id, from)).status).toBe(200);
    });

    it("releases nothing for another caller, a connected call, or a call older than two minutes", async () => {
      const pharmacy = await seedPharmacy();
      const from = address();
      const ref = async () => ((await (await start(pharmacy.id, from)).json()) as { dynamicVariables: { call_ref: string } }).dynamicVariables.call_ref;
      const status = async (id: string) => (await db.from("conversation").select("status").eq("id", id).single()).data?.status;

      const mine = await ref();
      expect((await release(mine, address())).status).toBe(204);
      expect(await status(mine)).toBe("open");

      const connected = await ref();
      expect(await findVoiceConversation(db, `conv_${unique()}`, connected, { openOnly: true })).not.toBeNull();
      await release(connected, from);
      expect(await status(connected)).toBe("open");

      const old = await ref();
      const aged = await db.from("conversation").update({ started_at: new Date(Date.now() - 3 * 60_000).toISOString() }).eq("id", old);
      if (aged.error) throw aged.error;
      await release(old, from);
      expect(await status(old)).toBe("open");

      // A body that is not an id says nothing either way.
      expect((await release("not-an-id", from)).status).toBe(204);
    });
  });

  describe("check_stock charges for an answer, after the lookup", () => {
    async function inbound(pharmacy: Pharmacy): Promise<Conversation> {
      const { data, error } = await db
        .from("conversation")
        .insert({ pharmacy_id: pharmacy.id, channel: "voice", direction: "inbound", provider_ref: `conv_${unique()}` })
        .select(CONVERSATION_COLUMNS)
        .single();
      if (error) throw error;
      return data as unknown as Conversation;
    }

    it("costs nothing when the medicine is not found", async () => {
      const pharmacy = await seedPharmacy(10);
      const conv = await inbound(pharmacy);
      const out = await runTool(db, conv, "check_stock", { query: "Zzyxquorvalin 40 mg" });
      expect(out.result).toMatchObject({ found: false });
      expect(await balance(pharmacy)).toBe(10);
    });

    it("costs one credit for a shelf answer, once per conversation", async () => {
      const pharmacy = await seedPharmacy(10);
      const conv = await inbound(pharmacy);
      expect((await runTool(db, conv, "check_stock", { query: "Burana 200 mg" })).result).toMatchObject({ in_stock: true });
      expect(await balance(pharmacy)).toBe(9);
      expect((await runTool(db, conv, "check_stock", { query: "Burana 200 mg" })).result).toMatchObject({ in_stock: true });
      expect(await balance(pharmacy)).toBe(9);
    });

    it("costs nothing when the pharmacy keeps no shelf count for the pack", async () => {
      const pharmacy = await seedPharmacy(10);
      const unknown = await db.from("watchlist_item").update({ on_hand: null }).eq("pharmacy_id", pharmacy.id).eq("vnr", BURANA_200);
      if (unknown.error) throw unknown.error;
      const out = await runTool(db, await inbound(pharmacy), "check_stock", { query: "Burana 200 mg" });
      expect(out.result).toMatchObject({ found: true, in_stock: null });
      expect(await balance(pharmacy)).toBe(10);
    });

    it("hands over without an answer when credits are out, and charges nothing", async () => {
      const pharmacy = await seedPharmacy(0);
      const out = await runTool(db, await inbound(pharmacy), "check_stock", { query: "Burana 200 mg" });
      expect(out.result).toEqual({ found: false, cannot_answer: true, say: "Say you can't check stock right now. Offer to have the pharmacist call them back." });
      expect(out.facts).toBeUndefined();
      expect(await balance(pharmacy)).toBe(0);
    });
  });

  describe("stop_calls on a Heads-up call", () => {
    function fakeProviders() {
      const forgotten: string[] = [];
      const providers: Providers = {
        async placeCall() {
          return `conv_${unique()}`;
        },
        async sendWhatsApp() {
          return `SM${unique()}`;
        },
        async forgetCall(ref) {
          forgotten.push(ref);
        },
        async callTranscript() {
          return null;
        },
      };
      return { providers, forgotten };
    }

    async function optIn(pharmacy: Pharmacy, phone: string, vnr = KETIPINOR_DEPOT_300, channel = "voice") {
      const { data, error } = await db.from("patient_optin").insert({ pharmacy_id: pharmacy.id, vnr, phone, channel_pref: channel }).select("id").single();
      if (error) throw error;
      return data.id as number;
    }

    /** A paying pharmacy calls one patient; returns the call's conversation as the tool route reads it. */
    async function headsUpCall(phone = real()) {
      const pharmacy = await seedPharmacy(20);
      await optIn(pharmacy, phone);
      const fake = fakeProviders();
      // "see_doctor": no shelf condition (ARC-132 refuses "set_aside" while the shelf count is 0).
      const { results } = await sendHeadsUp(db, fake.providers, pharmacy, { vnr: KETIPINOR_DEPOT_300, script: "see_doctor" });
      expect(results.map((r) => r.status)).toEqual(["placed"]);
      const { data, error } = await db.from("conversation").select(CONVERSATION_COLUMNS).eq("pharmacy_id", pharmacy.id).eq("direction", "outbound").single();
      if (error) throw error;
      return { pharmacy, phone, fake, conv: data as unknown as Conversation };
    }

    it("deletes the number's opt-ins at this pharmacy, clears the number, and gives a fixed sentence", async () => {
      const { pharmacy, phone, conv } = await headsUpCall();
      // A second opt-in of the same number, for another medicine, and an earlier WhatsApp conversation with it.
      await optIn(pharmacy, phone, BURANA_200, "whatsapp");
      const text = await db
        .from("conversation")
        .insert({ pharmacy_id: pharmacy.id, channel: "whatsapp", direction: "inbound", peer_hash: peerHash(phone), turns: [{ role: "user", text: "hi" }] })
        .select("id")
        .single();
      if (text.error) throw text.error;
      // The same number at another pharmacy stays: the patient asked this pharmacy.
      const other = await seedPharmacy();
      await optIn(other, phone);

      const out = await runTool(db, conv, "stop_calls", {});
      expect(out.result).toEqual({ recorded: true, say: `Say exactly this, word for word, then say goodbye and end the call: "${CALLS_STOPPED.en}"` });

      expect((await db.from("patient_optin").select("id").eq("pharmacy_id", pharmacy.id)).data).toEqual([]);
      expect((await db.from("patient_optin").select("id").eq("pharmacy_id", other.id)).data).toHaveLength(1);
      const rows = await conversations(pharmacy);
      expect(rows).toHaveLength(2);
      for (const row of rows) expect(row).toMatchObject({ status: "closed", peer_hash: null, callback_phone: null, turns: null });
      expect(JSON.stringify(rows)).not.toContain(phone.slice(1));
      expect(rows.find((r) => r.id === conv.id)?.outcome).toEqual({ kind: "opt_out" });
      const { data: headsUp } = await db.from("heads_up").select("status, result").eq("id", conv.heads_up_id!).single();
      expect(headsUp).toMatchObject({ status: "answered", result: { meaning: "Asked for no more calls" } });

      // The call is over for the tools; the post-call webhook still finds it and keeps the outcome.
      expect(await findVoiceConversation(db, conv.provider_ref!, null, { openOnly: true })).toBeNull();
      await handleVoiceEvent(db, fakeProviders().providers, { type: "post_call_transcription", data: { conversation_id: conv.provider_ref!, transcript: [] } });
      expect((await conversations(pharmacy)).find((r) => r.id === conv.id)?.outcome).toEqual({ kind: "opt_out" });
    });

    it("answers the same when the opt-in is already gone, and speaks German on a German line", async () => {
      const { pharmacy, conv } = await headsUpCall();
      const gone = await db.from("patient_optin").delete().eq("pharmacy_id", pharmacy.id);
      if (gone.error) throw gone.error;
      const out = await runTool(db, conv, "stop_calls", {}, "de");
      expect(String(out.result.say)).toContain(CALLS_STOPPED.de);
    });

    it("is not offered on WhatsApp or on a call we received", async () => {
      const { conv } = await headsUpCall();
      const notHere = { result: { error: "Not available in this conversation." } };
      expect(await runTool(db, { ...conv, channel: "whatsapp" }, "stop_calls", {})).toEqual(notHere);
      expect(await runTool(db, { ...conv, direction: "inbound" }, "stop_calls", {})).toEqual(notHere);
      expect((await db.from("patient_optin").select("id").eq("pharmacy_id", conv.pharmacy_id)).data).toHaveLength(1);
    });
  });
});
