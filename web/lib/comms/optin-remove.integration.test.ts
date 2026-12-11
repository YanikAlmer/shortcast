// R12 against a real database (ARC-102): the pharmacy removes an opted-in patient,
// and the nightly purge deletes opt-ins once the pack has been off Fimea's list for 7 days.
//
// Needs the local test stack with migrations up to 0024 and the medicine register
// loaded (TEST_SUPABASE_URL, TEST_SUPABASE_SECRET_KEY); skipped without them. The
// purge cases write shortage snapshots dated 2001 for made-up pack numbers, so the
// stack's current snapshot (shortage_current) stays as it is for everyone else.

import { randomInt, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@/lib/supabase/admin";
import type { Pharmacy } from "@/lib/supabase/pharmacy";
import { peerHash } from "./config";
import { sendHeadsUp } from "./heads-up";
import { removeOptIn } from "./optin-remove";
import type { Providers } from "./providers";

const url = process.env.TEST_SUPABASE_URL;
const key = process.env.TEST_SUPABASE_SECRET_KEY;

const KETIPINOR_DEPOT_300 = "384498"; // in shortage in the register's snapshot

const unique = () => randomUUID().replace(/-/g, "");
// Phone lines are unique in the database and the stack is shared: a random line, not one cut from the clock and the process id.
const digits = (n: number) => Array.from({ length: n }, () => randomInt(10)).join("");
const phone = () => `+35840${digits(7)}`;

const providers: Providers = {
  async placeCall() {
    return `conv_${unique()}`;
  },
  async sendWhatsApp() {
    return `SM${unique()}`;
  },
  async forgetCall() {},
  async callTranscript() {
    return null;
  },
};

describe.skipIf(!url || !key)("R12: removing opt-ins", () => {
  let db: Db;
  const users: string[] = [];
  const pharmacies: string[] = [];
  const fakePacks: string[] = [];

  beforeAll(() => {
    process.env.COMMS_SECRET = "test-secret";
    process.env.TWILIO_ACCOUNT_SID = "ACtest";
    process.env.TWILIO_AUTH_TOKEN = "test";
    db = createClient(url!, key!, { auth: { persistSession: false } });
  });

  afterAll(async () => {
    if (!db) return;
    if (fakePacks.length) await db.from("shortage_snapshot").delete().in("vnr", fakePacks);
    if (pharmacies.length) await db.from("pharmacy").delete().in("id", pharmacies);
    for (const u of users) await db.auth.admin.deleteUser(u);
  });

  async function seedPharmacy(credits: number): Promise<Pharmacy> {
    const id = unique();
    const user = await db.auth.admin.createUser({ email: `optin-${id}@example.com`, password: `pw-${id}`, email_confirm: true });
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

  async function optIn(pharmacyId: string, vnr: string, number: string, at?: string) {
    const { data, error } = await db
      .from("patient_optin")
      .insert({ pharmacy_id: pharmacyId, vnr, phone: number, channel_pref: "whatsapp", ...(at ? { opted_in_at: at } : {}) })
      .select("id")
      .single();
    if (error) throw error;
    return data.id as number;
  }

  async function conversation(pharmacyId: string, fields: Record<string, unknown>) {
    const { data, error } = await db
      .from("conversation")
      .insert({ pharmacy_id: pharmacyId, channel: "whatsapp", direction: "inbound", turns: [{ role: "user", text: "hello" }], ...fields })
      .select("id")
      .single();
    if (error) throw error;
    return data.id as string;
  }

  describe("the pharmacy removes a patient", () => {
    it("deletes the number from the opt-in and every conversation, keeps the contact history, and logs it without the number", async () => {
      const pharmacy = await seedPharmacy(3);
      const number = phone();
      const optinId = await optIn(pharmacy.id, KETIPINOR_DEPOT_300, number);
      const kept = await optIn(pharmacy.id, KETIPINOR_DEPOT_300, phone());
      // see_doctor: the shelf is empty here, and "set aside" goes out only with a pack on it (ARC-132).
      await sendHeadsUp(db, providers, pharmacy, { vnr: KETIPINOR_DEPOT_300, script: "see_doctor" });
      // The same patient wrote to the pharmacy and asked for a call back.
      const inbound = await conversation(pharmacy.id, { peer_hash: peerHash(number), callback_phone: number });
      const other = await conversation(pharmacy.id, { peer_hash: peerHash("+358409999999"), callback_phone: "+358409999999" });

      const result = await removeOptIn(db, pharmacy.id, optinId);
      expect(result).toMatchObject({ removed: true, vnr: KETIPINOR_DEPOT_300 });

      const optins = await db.from("patient_optin").select("id").eq("pharmacy_id", pharmacy.id);
      expect(optins.data).toEqual([{ id: kept }]);

      const contacts = await db.from("heads_up").select("optin_id, status").eq("pharmacy_id", pharmacy.id).order("id");
      expect(contacts.data).toHaveLength(2);
      expect(contacts.data!.filter((h) => h.optin_id === null)).toHaveLength(1);

      const convs = await db.from("conversation").select("*").eq("pharmacy_id", pharmacy.id);
      const all = convs.data ?? [];
      expect(JSON.stringify(all.filter((c) => c.id !== other))).not.toContain(number);
      expect(all.some((c) => c.peer_hash === peerHash(number))).toBe(false);
      expect(all.find((c) => c.id === inbound)).toMatchObject({ peer_hash: null, callback_phone: null, turns: null, status: "closed" });
      // The removed patient's Heads-up conversation is closed and emptied; the other patient's is untouched.
      const fromHeadsUp = all.filter((c) => c.direction === "outbound");
      expect(fromHeadsUp.filter((c) => c.peer_hash === null)).toHaveLength(1);
      expect(fromHeadsUp.filter((c) => c.peer_hash !== null && c.status === "open")).toHaveLength(1);
      expect(all.find((c) => c.id === other)).toMatchObject({ callback_phone: "+358409999999", status: "open" });

      const log = await db.from("event_log").select("message, data").eq("pharmacy_id", pharmacy.id).like("message", "%removed an opted-in patient%");
      expect(log.data).toHaveLength(1);
      expect(JSON.stringify(log.data)).not.toContain(number);
      expect(JSON.stringify(log.data)).not.toContain(number.slice(1));
    });

    it("does nothing when another pharmacy sends the id", async () => {
      const owner = await seedPharmacy(0);
      const stranger = await seedPharmacy(0);
      const number = phone();
      const optinId = await optIn(owner.id, KETIPINOR_DEPOT_300, number);
      const conv = await conversation(owner.id, { peer_hash: peerHash(number), callback_phone: number });

      expect(await removeOptIn(db, stranger.id, optinId)).toEqual({ removed: false });

      const still = await db.from("patient_optin").select("phone").eq("id", optinId);
      expect(still.data).toEqual([{ phone: number }]);
      const c = await db.from("conversation").select("peer_hash, callback_phone, status").eq("id", conv).single();
      expect(c.data).toEqual({ peer_hash: peerHash(number), callback_phone: number, status: "open" });
      const log = await db.from("event_log").select("id").in("pharmacy_id", [owner.id, stranger.id]).like("message", "%removed%");
      expect(log.data).toEqual([]);
    });

    it("says not found for an id that does not exist", async () => {
      const pharmacy = await seedPharmacy(0);
      expect(await removeOptIn(db, pharmacy.id, 2_000_000_000)).toEqual({ removed: false });
    });
  });

  describe("the nightly purge (purge_ended_optins, migrations 0024 and 0029)", () => {
    const TODAY = "2001-03-01";
    const at = (offset: number) => {
      const d = new Date(`${TODAY}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + offset);
      return d.toISOString().slice(0, 10);
    };
    const pack = () => {
      const vnr = `99${digits(6)}`;
      fakePacks.push(vnr);
      return vnr;
    };

    /** One snapshot a day from 20 days before TODAY to TODAY; `short(offset)` says whether the pack is on the list. */
    async function history(vnr: string, short: (offset: number) => boolean) {
      const rows = [];
      for (let o = -20; o <= 0; o++) rows.push({ snapshot_date: at(o), vnr, active: short(o) });
      const { error } = await db.from("shortage_snapshot").insert(rows);
      if (error) throw error;
    }

    it("deletes an opt-in whose pack left the list 8 days ago, keeps the others, and does nothing on stale data", async () => {
      const pharmacy = await seedPharmacy(0);
      const left8 = pack(), left2 = pack(), stillShort = pack(), cameBack = pack(), neverListed = pack();
      await history(left8, (o) => o <= -8);
      await history(left2, (o) => o <= -2);
      await history(stillShort, () => true);
      // Off the list for 4 days, back for 4 days, off again for the last 4: not 7 days in a row.
      await history(cameBack, (o) => o <= -13 || (o >= -8 && o <= -5));
      await history(neverListed, () => false);

      const old = `${at(-30)}T09:00:00Z`;
      const number = phone();
      const gone = await optIn(pharmacy.id, left8, number, old);
      const recent = await optIn(pharmacy.id, left8, phone(), `${at(-1)}T09:00:00Z`); // added after the shortage ended
      const keep = [
        await optIn(pharmacy.id, left2, phone(), old),
        await optIn(pharmacy.id, stillShort, phone(), old),
        await optIn(pharmacy.id, cameBack, phone(), old),
        await optIn(pharmacy.id, neverListed, phone(), old),
        recent,
      ];
      const ids = [gone, ...keep];
      const left = async () => ((await db.from("patient_optin").select("id").in("id", ids).order("id")).data ?? []).map((r) => r.id);

      // The newest snapshot (TODAY) is 10 days old on this day: a missed ingest deletes nothing.
      const stale = await db.rpc("purge_ended_optins", { p_today: at(10) });
      expect(stale.error).toBeNull();
      expect(stale.data).toBe(0);
      expect(await left()).toEqual([...ids].sort((a, b) => a - b));

      const fresh = await db.rpc("purge_ended_optins", { p_today: TODAY });
      expect(fresh.error).toBeNull();
      expect(fresh.data).toBe(1);
      expect(await left()).toEqual([...keep].sort((a, b) => a - b));

      const log = await db.from("event_log").select("message, data").eq("pharmacy_id", pharmacy.id);
      expect(log.data).toHaveLength(1);
      expect(log.data![0].data).toEqual({ vnrs: [left8], removed: 1 });
      expect(JSON.stringify(log.data)).not.toContain(number);
    });

    it("deletes an opt-in on a pack that was never on the list once it is more than 90 days old (migration 0029)", async () => {
      const pharmacy = await seedPharmacy(0);
      const never = pack(), noSnapshots = pack(), shortNow = pack(), left8 = pack();
      await history(never, () => false);
      await history(shortNow, (o) => o >= -3); // went on the list 3 days ago
      await history(left8, (o) => o <= -8);
      // noSnapshots: a pack Fimea's file has never held, so it has no snapshot row at all.

      const day91 = `${at(-91)}T09:00:00Z`, day90 = `${at(-90)}T09:00:00Z`;
      const numbers = [phone(), phone(), phone()];
      const gone = [
        await optIn(pharmacy.id, never, numbers[0], day91),
        await optIn(pharmacy.id, noSnapshots, numbers[1], `${at(-400)}T09:00:00Z`),
        await optIn(pharmacy.id, left8, numbers[2], day91), // the 7-day rule of 0024, in the same run
      ];
      const keep = [
        await optIn(pharmacy.id, never, phone(), day90), // 90 days old, not more
        await optIn(pharmacy.id, noSnapshots, phone(), `${at(-1)}T09:00:00Z`),
        await optIn(pharmacy.id, shortNow, phone(), day91), // the pack went short in the meantime: the patient is still waiting
      ];
      const ids = [...gone, ...keep];
      const left = async () => ((await db.from("patient_optin").select("id").in("id", ids).order("id")).data ?? []).map((r) => r.id);

      // Old data deletes nothing here either.
      expect((await db.rpc("purge_ended_optins", { p_today: at(10) })).data).toBe(0);
      expect(await left()).toEqual([...ids].sort((a, b) => a - b));

      const run = await db.rpc("purge_ended_optins", { p_today: TODAY });
      expect(run.error).toBeNull();
      expect(run.data).toBe(3);
      expect(await left()).toEqual([...keep].sort((a, b) => a - b));

      const log = await db.from("event_log").select("message, data").eq("pharmacy_id", pharmacy.id);
      expect(log.data).toHaveLength(1);
      expect(log.data![0].message).toBe(
        "3 opted-in patient(s) removed: the medicine has been off Fimea's shortage list for 7 days, or was not on it in the 90 days since the opt-in",
      );
      expect(log.data![0].data).toEqual({ vnrs: [never, noSnapshots, left8].sort(), removed: 3, never_listed: 2 });
      for (const number of numbers) expect(JSON.stringify(log.data)).not.toContain(number);

      // A second run finds nothing more.
      expect((await db.rpc("purge_ended_optins", { p_today: TODAY })).data).toBe(0);
    });

    it("is not callable from the browser", async () => {
      const browser = createClient(url!, process.env.TEST_SUPABASE_PUBLISHABLE_KEY!, { auth: { persistSession: false } });
      expect((await browser.rpc("purge_ended_optins", { p_today: TODAY })).error).not.toBeNull();
    });
  });
});
