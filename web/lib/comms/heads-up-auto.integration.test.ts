// ARC-132 against a real database: which script may go out, the automatic run, the reminders'
// limits, and the leftovers (stuck rows, the day slot after a credit block, the daily cap, the
// review line of a call event that ran twice).
//
// Needs the local test stack (TEST_SUPABASE_URL, TEST_SUPABASE_SECRET_KEY) with the medicine
// register loaded; skipped without them. Providers are fakes and numbers are random: nothing is
// sent. The stack is shared, so every run touches only what it makes (its pharmacies, and
// shortage_change rows on days in the year 2100 and later that no snapshot has) and deletes it.

import { randomInt, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Db } from "@/lib/supabase/admin";
import type { Pharmacy } from "@/lib/supabase/pharmacy";
import { runAutoNotify } from "./auto-notify";
import { sendHeadsUp, STUCK_AFTER_MS, sweepStuck } from "./heads-up";
import { LIST_CUT_SHARE, listCut, listDay } from "./list-check";
import type { Providers } from "./providers";
import { REMINDER_NOT_SENT, runReminders } from "./reminders";
import { opener } from "./scripts";
import { handleVoiceEvent } from "./voice";

const url = process.env.TEST_SUPABASE_URL;
const key = process.env.TEST_SUPABASE_SECRET_KEY;

// What the route and the server action ask for; the tests answer. `send` stands in for sendHeadsUp and `listCut` for
// "today's list is cut" when a test sets them; otherwise the real code runs.
type Send = typeof import("./heads-up").sendHeadsUp;
const ctx = vi.hoisted(() => ({
  pharmacy: null as { id: string } | null,
  user: null as { id: string } | null,
  db: null as unknown,
  providers: null as unknown,
  send: null as null | ((real: Send, ...args: Parameters<Send>) => ReturnType<Send>),
  listCut: null as boolean | null,
}));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error(`redirect ${to}`), { redirectTo: to });
  },
}));
vi.mock("@/lib/session", () => ({
  requirePharmacy: async () => ({ user: null, pharmacy: ctx.pharmacy }),
  currentUser: async () => ctx.user,
  plan: async () => ({ credits: 5 }),
}));
vi.mock("@/lib/supabase/admin", () => ({ adminDb: () => ctx.db }));
vi.mock("@/lib/comms/providers", () => ({
  providers: new Proxy({}, { get: (_, method) => (ctx.providers as Record<string | symbol, unknown>)[method] }),
}));
vi.mock("./heads-up", async (original) => {
  const real = await original<typeof import("./heads-up")>();
  const sendHeadsUp: Send = (...args) => (ctx.send ? ctx.send(real.sendHeadsUp, ...args) : real.sendHeadsUp(...args));
  return { ...real, sendHeadsUp };
});
vi.mock("./list-check", async (original) => {
  const real = await original<typeof import("./list-check")>();
  return { ...real, newestListCut: async (db: Db) => ctx.listCut ?? real.newestListCut(db) };
});

// Real packs from Fimea's register, as the stack's one snapshot has them.
const DEPOT = "384498"; // Ketipinor depot 300 mg: in an active shortage
const KETIPINOR = "041738"; // not on the shortage list
const BURANA = "098681"; // not on the shortage list
const CHEWABLE = "576597"; // not on the shortage list

const digits = (n: number) => Array.from({ length: n }, () => randomInt(10)).join("");
const phone = () => `+35840${digits(7)}`;
const DAY_MS = 86_400_000;
/** 10:00 UTC today: 12:00 or 13:00 in Helsinki, inside the contact hours. */
const midday = (plusDays = 0) => {
  const d = new Date(Date.now() + plusDays * DAY_MS);
  d.setUTCHours(10, 0, 0, 0);
  return d;
};
/** 05:30 UTC, the cron's old time: 07:30 or 08:30 in Helsinki, outside them. */
const early = () => {
  const d = new Date();
  d.setUTCHours(5, 30, 0, 0);
  return d;
};

function fakeProviders() {
  const calls: { to: string }[] = [];
  const texts: { to: string; body: string }[] = [];
  const state = { failCalls: false };
  const providers: Providers = {
    async placeCall(input) {
      if (state.failCalls) throw new Error("carrier rejected the call");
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
  return { providers, calls, texts, state };
}

/** The database, except that the first `op` on `table` (whose argument passes `when`) fails, as a lost connection would. */
function failingOnce(db: Db, table: string, op: "insert" | "update" | "select", when: (arg: Record<string, unknown>) => boolean = () => true): Db {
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

/** Runs a server action and returns where it redirected to. */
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

describe.skipIf(!url || !key)("Heads-up sending and the automatic run against the database (ARC-132)", () => {
  let db: Db;
  const users: string[] = [];
  const pharmacies: string[] = [];
  const changes: number[] = [];
  const events: string[] = [];

  beforeAll(() => {
    process.env.COMMS_SECRET = "test-secret";
    process.env.TWILIO_ACCOUNT_SID = "ACtest";
    process.env.TWILIO_AUTH_TOKEN = "test";
    db = createClient(url!, key!, { auth: { persistSession: false } });
    ctx.db = db;
  });

  afterEach(() => {
    vi.useRealTimers();
    ctx.send = null;
    ctx.listCut = null;
    delete process.env.HEADS_UP_DAILY_CAP;
  });

  afterAll(async () => {
    if (!db) return;
    for (let i = 0; i < changes.length; i += 200) await db.from("shortage_change").delete().in("id", changes.slice(i, i + 200));
    if (events.length) await db.from("webhook_event").delete().eq("provider", "elevenlabs").in("event_id", events);
    if (pharmacies.length) await db.from("pharmacy").delete().in("id", pharmacies);
    for (const u of users) await db.auth.admin.deleteUser(u);
  });

  /** A pharmacy with paid credits and the given shelf counts. A pack left out has no shelf row at all. */
  async function seedPharmacy(credits: number, shelf: Record<string, number | null> = {}): Promise<Pharmacy & { owner: string }> {
    const id = randomUUID();
    const user = await db.auth.admin.createUser({ email: `arc132-${id}@example.com`, password: `pw-${id}`, email_confirm: true });
    if (user.error) throw user.error;
    users.push(user.data.user.id);
    const { data, error } = await db
      .from("pharmacy")
      .insert({ owner: user.data.user.id, name: "Apteekki Otaniemi", voice_line: `+3589${digits(10)}`, whatsapp_line: `+1415${digits(10)}` })
      .select("id, name, voice_line, whatsapp_line, opening_hours")
      .single();
    if (error) throw error;
    pharmacies.push(data.id);
    const rows = Object.entries(shelf).map(([vnr, on_hand]) => ({ pharmacy_id: data.id, vnr, on_hand }));
    if (rows.length) {
      const watch = await db.from("watchlist_item").insert(rows);
      if (watch.error) throw watch.error;
    }
    if (credits > 0) await grant(data.id, credits);
    return { ...(data as Pharmacy), owner: user.data.user.id };
  }

  async function grant(pharmacyId: string, credits: number) {
    const { error } = await db.from("credit_ledger").insert({ pharmacy_id: pharmacyId, delta: credits, reason: "subscription_grant", idem_key: `grant:${randomUUID()}` });
    if (error) throw error;
  }

  async function setShelf(pharmacy: Pharmacy, vnr: string, onHand: number | null) {
    const { error } = await db.from("watchlist_item").upsert({ pharmacy_id: pharmacy.id, vnr, on_hand: onHand }, { onConflict: "pharmacy_id,vnr" });
    if (error) throw error;
  }

  async function optIn(pharmacy: Pharmacy, vnr: string, channel: "voice" | "whatsapp" = "whatsapp", number = phone()) {
    const { data, error } = await db
      .from("patient_optin")
      .insert({ pharmacy_id: pharmacy.id, vnr, phone: number, channel_pref: channel, opted_in_at: new Date(Date.now() - 30 * DAY_MS).toISOString() })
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
    const { data, error } = await db.from("heads_up").select("id, vnr, optin_id, channel, script, status, result, idem_key").eq("pharmacy_id", pharmacy.id).order("id");
    if (error) throw error;
    return data;
  }

  async function logged(pharmacy: Pharmacy): Promise<string[]> {
    const { data, error } = await db.from("event_log").select("message").eq("pharmacy_id", pharmacy.id).order("id");
    if (error) throw error;
    return data.map((r) => r.message as string);
  }

  /** A day no snapshot has: the changes on it are compared with the stack's newest snapshot. */
  const farDay = () => new Date(Date.UTC(2100, 0, 1) + randomInt(300_000) * DAY_MS).toISOString().slice(0, 10);

  async function change(vnr: string, kind: string, day: string): Promise<number> {
    const { data, error } = await db.from("shortage_change").insert({ seen_on: day, vnr, kind }).select("id").single();
    if (error) throw error;
    changes.push(data.id as number);
    return data.id as number;
  }

  /** Switches the pharmacy to an automatic mode and runs once, so its cursor stands at "now". */
  async function automatic(pharmacy: Pharmacy, fake: ReturnType<typeof fakeProviders>, mode: "auto_call" | "auto_text" = "auto_call") {
    const { error } = await db.from("pharmacy").update({ notify_mode: mode }).eq("id", pharmacy.id);
    if (error) throw error;
    expect(await runAutoNotify(db, fake.providers, { pharmacyId: pharmacy.id, now: midday() })).toEqual([{ pharmacy: pharmacy.id, sent: [], skipped: [] }]);
  }

  async function cursor(pharmacy: Pharmacy): Promise<number> {
    const { data, error } = await db.from("pharmacy").select("notify_cursor").eq("id", pharmacy.id).single();
    if (error) throw error;
    return Number(data.notify_cursor);
  }

  describe("the script's precondition inside sendHeadsUp", () => {
    it("refuses set_aside without a pack on the shelf, before any row, debit or contact", async () => {
      const pharmacy = await seedPharmacy(5, { [DEPOT]: 0 });
      await optIn(pharmacy, DEPOT, "voice");
      await optIn(pharmacy, DEPOT, "whatsapp");
      const fake = fakeProviders();

      const none = await sendHeadsUp(db, fake.providers, pharmacy, { vnr: DEPOT, script: "set_aside" });
      expect(none).toEqual({ product: "Ketipinor", results: [], refused: "no_stock" });
      await setShelf(pharmacy, DEPOT, null);
      expect((await sendHeadsUp(db, fake.providers, pharmacy, { vnr: DEPOT, script: "set_aside" })).refused).toBe("no_count");
      // No shelf row at all is no count either.
      await db.from("watchlist_item").delete().eq("pharmacy_id", pharmacy.id).eq("vnr", DEPOT);
      expect((await sendHeadsUp(db, fake.providers, pharmacy, { vnr: DEPOT, script: "set_aside" })).refused).toBe("no_count");

      expect(fake.calls).toEqual([]);
      expect(fake.texts).toEqual([]);
      expect(await headsUps(pharmacy)).toEqual([]);
      expect(await balance(pharmacy)).toBe(5);
      expect(await logged(pharmacy)).toEqual([
        'Heads-up not sent: "set aside" promises the patient a pack, and the shelf count is 0',
        'Heads-up not sent: "set aside" promises the patient a pack, and no shelf count is on file',
        'Heads-up not sent: "set aside" promises the patient a pack, and no shelf count is on file',
      ]);

      // With a pack on the shelf the same send goes out, on each patient's own channel: nothing kept the day's slot.
      await setShelf(pharmacy, DEPOT, 1);
      const sent = await sendHeadsUp(db, fake.providers, pharmacy, { vnr: DEPOT, script: "set_aside" });
      expect(sent.refused).toBeUndefined();
      expect(sent.results.map((r) => [r.channel, r.status])).toEqual([["voice", "placed"], ["whatsapp", "placed"]]);
      expect(await balance(pharmacy)).toBe(3);
    });

    it("refuses back_in_stock for a pack that is still short, unless one is on the shelf", async () => {
      const pharmacy = await seedPharmacy(5, { [DEPOT]: 0 });
      const to = phone();
      await optIn(pharmacy, DEPOT, "whatsapp", to);
      const fake = fakeProviders();

      expect(await sendHeadsUp(db, fake.providers, pharmacy, { vnr: DEPOT, script: "back_in_stock" })).toMatchObject({ results: [], refused: "short_no_stock" });
      await setShelf(pharmacy, DEPOT, null);
      expect(await sendHeadsUp(db, fake.providers, pharmacy, { vnr: DEPOT, script: "back_in_stock" })).toMatchObject({ results: [], refused: "short_no_count" });
      expect(fake.texts).toEqual([]);
      expect(await headsUps(pharmacy)).toEqual([]);
      expect(await balance(pharmacy)).toBe(5);

      // The other two scripts promise no pack and are not held to the shelf.
      const doctor = await sendHeadsUp(db, fake.providers, pharmacy, { vnr: DEPOT, script: "see_doctor" });
      expect(doctor.results.map((r) => r.status)).toEqual(["placed"]);

      // A delivery arrived: the pharmacist enters it, and "back in stock" is true for this shelf.
      await setShelf(pharmacy, DEPOT, 2);
      const sent = await sendHeadsUp(db, fake.providers, pharmacy, { vnr: DEPOT, script: "back_in_stock" });
      expect(sent.results.map((r) => r.status)).toEqual(["placed"]);
      expect(fake.texts.at(-1)).toMatchObject({ to, body: opener("back_in_stock", "whatsapp", pharmacy.name) });
    });

    it("lets back_in_stock go out for a pack that is off the shortage list, with or without a shelf count", async () => {
      const pharmacy = await seedPharmacy(5, { [KETIPINOR]: 0 });
      await optIn(pharmacy, KETIPINOR); // counted at 0
      await optIn(pharmacy, BURANA); // no shelf row
      const fake = fakeProviders();
      for (const vnr of [KETIPINOR, BURANA]) {
        const sent = await sendHeadsUp(db, fake.providers, pharmacy, { vnr, script: "back_in_stock" });
        expect(sent.results.map((r) => r.status)).toEqual(["placed"]);
      }
      // "Set aside" still needs the pack itself.
      expect((await sendHeadsUp(db, fake.providers, pharmacy, { vnr: KETIPINOR, script: "set_aside" })).refused).toBe("no_stock");
      expect((await sendHeadsUp(db, fake.providers, pharmacy, { vnr: BURANA, script: "set_aside" })).refused).toBe("no_count");
    });

    it("does not take a cut list as proof that a shortage is over", async () => {
      const pharmacy = await seedPharmacy(5, { [KETIPINOR]: 0 });
      await optIn(pharmacy, KETIPINOR);
      const fake = fakeProviders();
      ctx.listCut = true;
      expect(await sendHeadsUp(db, fake.providers, pharmacy, { vnr: KETIPINOR, script: "back_in_stock" })).toMatchObject({ results: [], refused: "list_cut" });
      expect(fake.texts).toEqual([]);
      // The pharmacy's own count still backs it.
      await setShelf(pharmacy, KETIPINOR, 3);
      expect((await sendHeadsUp(db, fake.providers, pharmacy, { vnr: KETIPINOR, script: "back_in_stock" })).results.map((r) => r.status)).toEqual(["placed"]);
    });

    it("answers /api/heads-up with 409 and the reason, and sends once the shelf backs the script", async () => {
      const { POST } = await import("@/app/api/heads-up/route");
      const pharmacy = await seedPharmacy(5, { [DEPOT]: 0 });
      await optIn(pharmacy, DEPOT, "voice");
      const fake = fakeProviders();
      ctx.providers = fake.providers;
      ctx.user = { id: pharmacy.owner };
      const post = (body: unknown) => POST(new Request("http://localhost/api/heads-up", { method: "POST", body: JSON.stringify(body) }));

      for (const [script, refused, words] of [
        ["set_aside", "no_stock", /promises the patient a pack, and the shelf count is 0/],
        ["back_in_stock", "short_no_stock", /still on the official shortage list and the shelf count is 0/],
      ] as const) {
        const answer = await post({ vnr: DEPOT, script });
        expect(answer.status).toBe(409);
        const body = await answer.json();
        expect(body).toMatchObject({ refused, product: "Ketipinor" });
        expect(body.error).toMatch(words);
        expect(body.results).toBeUndefined();
      }
      expect(fake.calls).toEqual([]);
      expect(await headsUps(pharmacy)).toEqual([]);
      expect(await balance(pharmacy)).toBe(5);

      await setShelf(pharmacy, DEPOT, 1);
      for (const script of ["set_aside", "back_in_stock"]) {
        const answer = await post({ vnr: DEPOT, script });
        expect(answer.status).toBe(200);
        expect((await answer.json()).results.map((r: { status: string }) => r.status)).toEqual(["placed"]);
      }
      expect(fake.calls).toHaveLength(2);
      // Someone who is not signed in gets nothing.
      ctx.user = null;
      expect((await post({ vnr: DEPOT, script: "set_aside" })).status).toBe(401);
    });

    it("sends the pharmacist back to the page with the reason when the button's script is refused", async () => {
      const { notifyPatients } = await import("@/app/app/pack/[vnr]/patients-actions");
      const pharmacy = await seedPharmacy(5, { [DEPOT]: 0 });
      await optIn(pharmacy, DEPOT, "voice");
      const fake = fakeProviders();
      ctx.providers = fake.providers;
      ctx.pharmacy = { id: pharmacy.id };
      const press = (script: string, from?: string) => {
        const form = new FormData();
        form.set("vnr", DEPOT);
        form.set("script", script);
        if (from) form.set("from", from);
        return redirected(() => notifyPatients(form));
      };

      expect(await press("set_aside")).toBe(`/app/pack/${DEPOT}?refused=no_stock#patients`);
      expect(await press("back_in_stock")).toBe(`/app/pack/${DEPOT}?refused=short_no_stock#patients`);
      // The approvals queue: its preview was made when a pack was still on the shelf.
      expect(await press("set_aside", "patients")).toBe(`/app/patients?refused=no_stock&vnr=${DEPOT}`);
      expect(fake.calls).toEqual([]);

      await setShelf(pharmacy, DEPOT, 1);
      expect(await press("set_aside")).toMatch(new RegExp(`^/app/pack/${DEPOT}\\?notified=1&blocked=0&failed=0&duplicate=0`));
      expect(fake.calls).toHaveLength(1);
    });
  });

  describe("the automatic run", () => {
    it("moves past a change that throws: the others go out, and the next day's run repeats nothing", async () => {
      const pharmacy = await seedPharmacy(9, { [KETIPINOR]: 4, [BURANA]: 12, [CHEWABLE]: 2 });
      const first = phone(), second = phone(), third = phone();
      await optIn(pharmacy, KETIPINOR, "whatsapp", first);
      await optIn(pharmacy, BURANA, "whatsapp", second);
      await optIn(pharmacy, CHEWABLE, "whatsapp", third);
      const fake = fakeProviders();
      await automatic(pharmacy, fake);

      const day = farDay();
      const ids = [await change(KETIPINOR, "resolved", day), await change(BURANA, "resolved", day), await change(CHEWABLE, "resolved", day)];
      // sendHeadsUp throws on the second of the three changes.
      let sends = 0;
      ctx.send = (real, ...args) => {
        if (++sends === 2) throw new Error("injected failure in sendHeadsUp");
        return real(...args);
      };

      const [run] = await runAutoNotify(db, fake.providers, { pharmacyId: pharmacy.id, now: midday() });
      expect(run.failed).toBeUndefined();
      expect(run.sent.map((s) => [s.vnr, s.script, s.results.map((r) => r.status)])).toEqual([
        [KETIPINOR, "back_in_stock", ["placed"]],
        [CHEWABLE, "back_in_stock", ["placed"]],
      ]);
      expect(run.skipped).toEqual([{ vnr: BURANA, kind: "resolved", why: "error" }]);
      expect(fake.texts.map((t) => t.to)).toEqual([first, third]);
      expect(await cursor(pharmacy)).toBe(ids[2]);
      expect(await balance(pharmacy)).toBe(7);
      expect((await logged(pharmacy)).filter((m) => m.startsWith("Automatic Heads-up not sent"))).toEqual([
        `Automatic Heads-up not sent for Burana (pack ${BURANA}): an error stopped it. Check the latest contacts on the pack's page before sending by hand`,
      ]);

      // The next day, with the failure gone: the day key has changed, so anything still behind the cursor would go out again.
      ctx.send = null;
      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + DAY_MS });
      const [next] = await runAutoNotify(db, fake.providers, { pharmacyId: pharmacy.id, now: midday() });
      expect(next).toEqual({ pharmacy: pharmacy.id, sent: [], skipped: [] });
      expect(fake.texts).toHaveLength(2);
      expect(await headsUps(pharmacy)).toHaveLength(2);
      expect(await balance(pharmacy)).toBe(7);
      expect(await cursor(pharmacy)).toBe(ids[2]);
    });

    it("reports a pharmacy whose run breaks instead of throwing, so the pharmacies after it are still run", async () => {
      const pharmacy = await seedPharmacy(3, { [KETIPINOR]: 4 });
      await optIn(pharmacy, KETIPINOR);
      const fake = fakeProviders();
      await automatic(pharmacy, fake);
      const id = await change(KETIPINOR, "resolved", farDay());

      const broken = failingOnce(db, "shortage_change", "select");
      expect(await runAutoNotify(broken, fake.providers, { pharmacyId: pharmacy.id, now: midday() })).toEqual([{ pharmacy: pharmacy.id, sent: [], skipped: [], failed: true }]);
      expect(fake.texts).toEqual([]);
      // Nothing was marked as seen, so the next run sends it.
      const [run] = await runAutoNotify(db, fake.providers, { pharmacyId: pharmacy.id, now: midday() });
      expect(run.sent.map((s) => s.vnr)).toEqual([KETIPINOR]);
      expect(await cursor(pharmacy)).toBe(id);
    });

    it("skips a change whose pack is not in the register, with an event line, and goes on", async () => {
      const unknown = `99${digits(6)}`;
      expect((await db.from("pack").select("vnr").eq("vnr", unknown)).data).toEqual([]);
      const pharmacy = await seedPharmacy(3, { [unknown]: 5, [KETIPINOR]: 4 });
      await optIn(pharmacy, unknown);
      const to = phone();
      await optIn(pharmacy, KETIPINOR, "whatsapp", to);
      const fake = fakeProviders();
      await automatic(pharmacy, fake);
      const day = farDay();
      await change(unknown, "resolved", day);
      const last = await change(KETIPINOR, "resolved", day);

      const [run] = await runAutoNotify(db, fake.providers, { pharmacyId: pharmacy.id, now: midday() });
      expect(run.skipped).toEqual([{ vnr: unknown, kind: "resolved", why: "unknown_pack" }]);
      expect(run.sent.map((s) => s.vnr)).toEqual([KETIPINOR]);
      expect(fake.texts.map((t) => t.to)).toEqual([to]);
      expect(await cursor(pharmacy)).toBe(last);
      expect(await logged(pharmacy)).toContain(`Automatic Heads-up not sent for pack ${unknown}: this pack number is not in the medicine register`);
    });

    it("promises a pack only when the shelf has it, and uses each patient's own channel", async () => {
      // KETIPINOR: the shortage ended and the shelf is empty. DEPOT: a shortage started, two patients, one pack.
      const pharmacy = await seedPharmacy(9, { [KETIPINOR]: 0, [DEPOT]: 1 });
      await optIn(pharmacy, KETIPINOR, "voice");
      const caller = phone(), texter = phone();
      await optIn(pharmacy, DEPOT, "voice", caller);
      await optIn(pharmacy, DEPOT, "whatsapp", texter);
      const fake = fakeProviders();
      await automatic(pharmacy, fake, "auto_text");
      const day = farDay();
      await change(KETIPINOR, "resolved", day);
      await change(DEPOT, "new", day);
      await change(DEPOT, "end_moved_later", day); // a moved date stays with the pharmacist

      const [run] = await runAutoNotify(db, fake.providers, { pharmacyId: pharmacy.id, now: midday() });
      expect(run.sent).toEqual([]);
      expect(run.skipped).toEqual([
        { vnr: KETIPINOR, kind: "resolved", why: "no_stock" },
        { vnr: DEPOT, kind: "new", why: "not_covered" },
      ]);
      expect(fake.calls).toEqual([]);
      expect(fake.texts).toEqual([]);
      expect(await headsUps(pharmacy)).toEqual([]);
      expect(await logged(pharmacy)).toEqual([
        `Automatic Heads-up not sent for Ketipinor (pack ${KETIPINOR}): the shortage has ended, but the shelf count is 0. Send "in stock again" yourself once a pack is on the shelf`,
        `Automatic Heads-up not sent for Ketipinor (pack ${DEPOT}): a shortage has started, but the shelf count is 1 and 2 patient(s) opted in. "Set aside" promises each of them a pack`,
      ]);

      // Two packs for two patients, and a pack of the ended one: both go out. The mode says WhatsApp; the patient who
      // chose a call still gets a call.
      await setShelf(pharmacy, DEPOT, 2);
      await setShelf(pharmacy, KETIPINOR, 1);
      await change(DEPOT, "reopened", day);
      await change(KETIPINOR, "resolved", farDay());
      const [again] = await runAutoNotify(db, fake.providers, { pharmacyId: pharmacy.id, now: midday() });
      expect(again.skipped).toEqual([]);
      expect(again.sent.map((s) => [s.vnr, s.kind, s.script, s.results.map((r) => [r.channel, r.status])])).toEqual([
        [DEPOT, "reopened", "set_aside", [["voice", "placed"], ["whatsapp", "placed"]]],
        [KETIPINOR, "resolved", "back_in_stock", [["voice", "placed"]]],
      ]);
      expect(fake.calls.map((c) => c.to)).toContain(caller);
      expect(fake.texts.map((t) => t.to)).toEqual([texter]);
      expect(await balance(pharmacy)).toBe(6);
    });

    it("does not act on a change the list has taken back since", async () => {
      // "Resolved" for a pack that is in today's list as short, and "new" for one that is not on it.
      const pharmacy = await seedPharmacy(5, { [DEPOT]: 3, [KETIPINOR]: 3 });
      await optIn(pharmacy, DEPOT);
      await optIn(pharmacy, KETIPINOR);
      const fake = fakeProviders();
      await automatic(pharmacy, fake);
      const day = farDay();
      await change(DEPOT, "resolved", day);
      await change(KETIPINOR, "new", day);

      const [run] = await runAutoNotify(db, fake.providers, { pharmacyId: pharmacy.id, now: midday() });
      expect(run.sent).toEqual([]);
      expect(run.skipped).toEqual([
        { vnr: DEPOT, kind: "resolved", why: "list_changed" },
        { vnr: KETIPINOR, kind: "new", why: "list_changed" },
      ]);
      expect(fake.texts).toEqual([]);
    });

    it("sends nothing for a day on which the list lost more than a fifth of its rows", async () => {
      const pharmacy = await seedPharmacy(5, { [KETIPINOR]: 4, [BURANA]: 12 });
      await optIn(pharmacy, KETIPINOR);
      await optIn(pharmacy, BURANA);
      const fake = fakeProviders();
      await automatic(pharmacy, fake);

      // A short file: Fimea's list of that day misses most packs, so each of them reads as "resolved".
      const day = farDay();
      const before = (await listDay(db, day)).before!;
      expect(before).toBeGreaterThan(100);
      const lost = Math.floor(before * LIST_CUT_SHARE) + 1;
      const rows = Array.from({ length: lost - 2 }, (_, i) => ({ seen_on: day, vnr: `9${String(i).padStart(7, "0")}`, kind: "resolved" }));
      const made = await db.from("shortage_change").insert(rows).select("id");
      if (made.error) throw made.error;
      changes.push(...made.data.map((r) => r.id as number));
      await change(KETIPINOR, "resolved", day);
      const last = await change(BURANA, "resolved", day);
      const read = await listDay(db, day);
      expect(read).toEqual({ date: day, before, resolved: lost, appeared: 0 });
      expect(listCut(read)).toBe(true);

      const [run] = await runAutoNotify(db, fake.providers, { pharmacyId: pharmacy.id, now: midday() });
      expect(run.sent).toEqual([]);
      expect(run.skipped).toEqual([
        { vnr: KETIPINOR, kind: "resolved", why: "list_cut" },
        { vnr: BURANA, kind: "resolved", why: "list_cut" },
      ]);
      expect(fake.texts).toEqual([]);
      expect(await headsUps(pharmacy)).toEqual([]);
      expect(await balance(pharmacy)).toBe(5);
      // One line for the day, and the cursor is past it: these changes are never acted on.
      expect(await logged(pharmacy)).toEqual([`Automatic Heads-up not sent for Ketipinor (pack ${KETIPINOR}): the official shortage list of ${day} looks incomplete, so its changes are not acted on`]);
      expect(await cursor(pharmacy)).toBe(last);

      // The same change on an ordinary day goes out.
      await change(KETIPINOR, "resolved", farDay());
      const [next] = await runAutoNotify(db, fake.providers, { pharmacyId: pharmacy.id, now: midday() });
      expect(next.sent.map((s) => [s.vnr, s.script])).toEqual([[KETIPINOR, "back_in_stock"]]);
    });

    it("sends nothing outside 09:00 to 18:00, and sends it at the next run inside those hours", async () => {
      const pharmacy = await seedPharmacy(5, { [KETIPINOR]: 4 });
      const to = phone();
      await optIn(pharmacy, KETIPINOR, "whatsapp", to);
      const fake = fakeProviders();
      await automatic(pharmacy, fake);
      const start = await cursor(pharmacy);
      const id = await change(KETIPINOR, "resolved", farDay());

      // 05:30 UTC, when the cron ran until now: 07:30 in Helsinki in winter.
      expect(await runAutoNotify(db, fake.providers, { pharmacyId: pharmacy.id, now: early() })).toEqual([{ pharmacy: pharmacy.id, sent: [], skipped: [], held: "quiet_hours" }]);
      expect(await runAutoNotify(db, fake.providers, { pharmacyId: pharmacy.id, now: new Date("2026-12-09T16:00:00Z") })).toMatchObject([{ held: "quiet_hours" }]);
      expect(fake.texts).toEqual([]);
      expect(await headsUps(pharmacy)).toEqual([]);
      expect(await cursor(pharmacy)).toBe(start);

      const [run] = await runAutoNotify(db, fake.providers, { pharmacyId: pharmacy.id, now: midday() });
      expect(run.held).toBeUndefined();
      expect(run.sent.map((s) => [s.vnr, s.results.map((r) => r.status)])).toEqual([[KETIPINOR, ["placed"]]]);
      expect(fake.texts.map((t) => t.to)).toEqual([to]);
      expect(await cursor(pharmacy)).toBe(id);
    });

    it("tells the pharmacist who was not reached, since the cursor moves on", async () => {
      // Two patients and one credit: the second is stopped for credits.
      const pharmacy = await seedPharmacy(1, { [KETIPINOR]: 4 });
      await optIn(pharmacy, KETIPINOR);
      await optIn(pharmacy, KETIPINOR);
      const fake = fakeProviders();
      await automatic(pharmacy, fake);
      await change(KETIPINOR, "resolved", farDay());
      const [run] = await runAutoNotify(db, fake.providers, { pharmacyId: pharmacy.id, now: midday() });
      expect(run.sent[0].results.map((r) => r.status)).toEqual(["placed", "blocked"]);
      expect(await logged(pharmacy)).toContain(`Automatic Heads-up for Ketipinor (pack ${KETIPINOR}): 1 of 2 patient(s) were not contacted. Send it from the pack's page once the cause is cleared`);
    });
  });

  describe("the reminders", () => {
    /** A see_doctor contact answered "remind me" `days` ago, as recordChoice leaves it. */
    async function answeredRemind(pharmacy: Pharmacy, optinId: number, days: number) {
      const at = new Date(Date.now() - days * DAY_MS).toISOString();
      const { data, error } = await db
        .from("heads_up")
        .insert({
          pharmacy_id: pharmacy.id,
          vnr: DEPOT,
          optin_id: optinId,
          channel: "whatsapp",
          script: "see_doctor",
          status: "answered",
          result: { key: "2", meaning: "Wants a reminder in a week" },
          idem_key: `headsup:${pharmacy.id}:${DEPOT}:${optinId}:see_doctor:test-${randomUUID()}`,
          created_at: at,
          answered_at: at,
        })
        .select("id")
        .single();
      if (error) throw error;
      return data.id as number;
    }

    it("wait outside 09:00 to 18:00 and go out at the next run inside those hours", async () => {
      const pharmacy = await seedPharmacy(5);
      const to = phone();
      const answer = await answeredRemind(pharmacy, await optIn(pharmacy, DEPOT, "whatsapp", to), 8);
      const fake = fakeProviders();

      const held = await runReminders(db, fake.providers, { pharmacyId: pharmacy.id, now: early() });
      expect(held.map((r) => [r.id, r.result, r.skipped])).toEqual([[answer, null, "quiet_hours"]]);
      expect(fake.texts).toEqual([]);
      expect(await headsUps(pharmacy)).toHaveLength(1);

      const sent = await runReminders(db, fake.providers, { pharmacyId: pharmacy.id, now: midday() });
      expect(sent.map((r) => [r.id, r.result?.status])).toEqual([[answer, "placed"]]);
      expect(fake.texts.map((t) => t.to)).toEqual([to]);
    });

    it("are each tried on their own: one that throws does not stop the next", async () => {
      const pharmacy = await seedPharmacy(5);
      const first = await answeredRemind(pharmacy, await optIn(pharmacy, DEPOT), 8);
      const to = phone();
      const second = await answeredRemind(pharmacy, await optIn(pharmacy, DEPOT, "whatsapp", to), 8);
      const fake = fakeProviders();
      let sends = 0;
      ctx.send = (real, ...args) => {
        if (++sends === 1) throw new Error("injected failure in sendHeadsUp");
        return real(...args);
      };
      const run = await runReminders(db, fake.providers, { pharmacyId: pharmacy.id, now: midday() });
      expect(run.map((r) => [r.id, r.skipped, r.result?.status])).toEqual([[first, "error", undefined], [second, undefined, "placed"]]);
      expect(fake.texts.map((t) => t.to)).toEqual([to]);
    });

    it("are given up 7 days after they were due, with one event line", async () => {
      // No credits it paid for: a real number is stopped by the contact rule on every try.
      const pharmacy = await seedPharmacy(0);
      const young = await answeredRemind(pharmacy, await optIn(pharmacy, DEPOT), 10);
      const old = await answeredRemind(pharmacy, await optIn(pharmacy, DEPOT), 15);
      const fake = fakeProviders();

      const run = await runReminders(db, fake.providers, { pharmacyId: pharmacy.id, now: midday() });
      expect(run.map((r) => [r.id, r.result?.status, r.gaveUp])).toEqual([[young, "blocked", undefined], [old, "blocked", true]]);
      expect(fake.texts).toEqual([]);
      const rows = await headsUps(pharmacy);
      expect(rows.find((r) => r.id === young)).toMatchObject({ status: "answered", result: { key: "2", meaning: "Wants a reminder in a week" } });
      expect(rows.find((r) => r.id === old)).toMatchObject({ status: "answered", result: { key: "2", meaning: REMINDER_NOT_SENT } });
      const line = "Reminder given up after 7 days of trying: stopped by a rule (only bonus credits so far: demo numbers only). The patient asked for it and was not reminded";
      expect(await logged(pharmacy)).toEqual([line]);

      // The next run tries the younger one again and leaves the given-up one alone: no second line.
      const again = await runReminders(db, fake.providers, { pharmacyId: pharmacy.id, now: midday() });
      expect(again.map((r) => r.id)).toEqual([young]);
      expect(await logged(pharmacy)).toEqual([line]);

      // Held outside the contact hours is not a try: nothing is given up then.
      const late = await answeredRemind(pharmacy, await optIn(pharmacy, DEPOT), 20);
      const held = await runReminders(db, fake.providers, { pharmacyId: pharmacy.id, now: early() });
      expect(held.find((r) => r.id === late)).toMatchObject({ skipped: "quiet_hours" });
      expect(held.some((r) => r.gaveUp)).toBe(false);
      expect(await logged(pharmacy)).toEqual([line]);
    });
  });

  describe("leftovers", () => {
    /** A contact that stopped after its insert: `approved`, with the credit taken or not, and nothing sent. */
    async function stuck(pharmacy: Pharmacy, optinId: number, opts: { minutes: number; debit?: "row" | "slot" | "none"; idem?: string }) {
      const idem = opts.idem ?? `headsup:${pharmacy.id}:${DEPOT}:${optinId}:see_doctor:test-${randomUUID()}`;
      const { data, error } = await db
        .from("heads_up")
        .insert({
          pharmacy_id: pharmacy.id,
          vnr: DEPOT,
          optin_id: optinId,
          channel: "voice",
          script: "see_doctor",
          status: "approved",
          idem_key: idem,
          created_at: new Date(Date.now() - opts.minutes * 60_000).toISOString(),
        })
        .select("id")
        .single();
      if (error) throw error;
      const id = data.id as number;
      if (opts.debit !== "none") {
        // Keyed on the row since ARC-101, on the slot before it (the team database's row of 3 Dec).
        const ledger = await db.from("credit_ledger").insert({ pharmacy_id: pharmacy.id, delta: -1, reason: "heads_up", idem_key: opts.debit === "slot" ? idem : `${idem}:${id}`, ref: String(id) });
        if (ledger.error) throw ledger.error;
      }
      return { id, idem };
    }

    it("ends a contact stuck in approved for an hour: credit back, row failed, slot free; and only such a row", async () => {
      expect(STUCK_AFTER_MS).toBe(3_600_000);
      const pharmacy = await seedPharmacy(10);
      const optin = await optIn(pharmacy, DEPOT, "voice");
      const paid = await stuck(pharmacy, optin, { minutes: 61 });
      const old = await stuck(pharmacy, optin, { minutes: 6 * 24 * 60, debit: "slot" });
      const unpaid = await stuck(pharmacy, optin, { minutes: 90, debit: "none" });
      const fresh = await stuck(pharmacy, optin, { minutes: 59 });
      // One whose conversation was opened: the provider may have taken it, so it is left alone.
      const opened = await stuck(pharmacy, optin, { minutes: 120 });
      const conv = await db.from("conversation").insert({ pharmacy_id: pharmacy.id, channel: "voice", direction: "outbound", heads_up_id: opened.id });
      if (conv.error) throw conv.error;
      expect(await balance(pharmacy)).toBe(6);

      expect(await sweepStuck(db, { pharmacyId: pharmacy.id })).toBe(3);
      const rows = new Map((await headsUps(pharmacy)).map((r) => [r.id, r]));
      expect(rows.get(paid.id)).toMatchObject({ status: "failed", idem_key: `${paid.idem}:failed:${paid.id}` });
      expect(rows.get(old.id)).toMatchObject({ status: "failed", idem_key: `${old.idem}:failed:${old.id}` });
      expect(rows.get(unpaid.id)).toMatchObject({ status: "failed", idem_key: `${unpaid.idem}:failed:${unpaid.id}` });
      expect(rows.get(fresh.id)).toMatchObject({ status: "approved", idem_key: fresh.idem });
      expect(rows.get(opened.id)).toMatchObject({ status: "approved", idem_key: opened.idem });
      // Two credits back: the two rows that had paid. The unpaid one gets none.
      expect(await balance(pharmacy)).toBe(8);
      expect(await logged(pharmacy)).toEqual(["Heads-up was never placed · credit returned", "Heads-up was never placed · credit returned"]);

      // A second sweep finds nothing and refunds nothing.
      expect(await sweepStuck(db, { pharmacyId: pharmacy.id })).toBe(0);
      expect(await balance(pharmacy)).toBe(8);
    });

    it("refunds the call when the text sent after an unanswered call is the one that got stuck", async () => {
      const pharmacy = await seedPharmacy(3);
      const optin = await optIn(pharmacy, DEPOT, "voice");
      const call = await stuck(pharmacy, optin, { minutes: 200 });
      await db.from("heads_up").update({ status: "no_answer", provider_ref: `conv_${randomUUID()}` }).eq("id", call.id);
      const text = await stuck(pharmacy, optin, { minutes: 199, debit: "none", idem: `${call.idem}:text` });
      expect(await balance(pharmacy)).toBe(2);

      expect(await sweepStuck(db, { pharmacyId: pharmacy.id })).toBe(1);
      const rows = new Map((await headsUps(pharmacy)).map((r) => [r.id, r]));
      // The text keeps its key, so a retry of the call's event still finds it (and finds it failed).
      expect(rows.get(text.id)).toMatchObject({ status: "failed", idem_key: `${call.idem}:text` });
      expect(rows.get(call.id)).toMatchObject({ status: "no_answer", idem_key: call.idem });
      expect(await balance(pharmacy)).toBe(3);
      expect(await logged(pharmacy)).toEqual(["Heads-up reached nobody · credit returned"]);
    });

    it("lets the same contact be sent again the same day once its stuck row is an hour old", async () => {
      const pharmacy = await seedPharmacy(3);
      const optin = await optIn(pharmacy, DEPOT, "voice");
      const today = new Date().toISOString().slice(0, 10);
      const slot = `headsup:${pharmacy.id}:${DEPOT}:${optin}:see_doctor:${today}`;
      const fake = fakeProviders();

      // Going out a moment ago: a second press is a duplicate, as before.
      const row = await stuck(pharmacy, optin, { minutes: 1, idem: slot });
      expect((await sendHeadsUp(db, fake.providers, pharmacy, { vnr: DEPOT, script: "see_doctor" })).results.map((r) => r.status)).toEqual(["duplicate"]);
      expect(await balance(pharmacy)).toBe(2);

      await db.from("heads_up").update({ created_at: new Date(Date.now() - 61 * 60_000).toISOString() }).eq("id", row.id);
      const sent = await sendHeadsUp(db, fake.providers, pharmacy, { vnr: DEPOT, script: "see_doctor" });
      expect(sent.results.map((r) => r.status)).toEqual(["placed"]);
      expect(fake.calls).toHaveLength(1);
      // The stuck row's credit came back and the new contact took one.
      expect(await balance(pharmacy)).toBe(2);
      expect((await headsUps(pharmacy)).map((r) => r.status)).toEqual(["failed", "placed"]);
    });

    it("frees the day slot of a contact stopped for credits, so it goes out once credits are there", async () => {
      const pharmacy = await seedPharmacy(1);
      await optIn(pharmacy, DEPOT, "voice");
      await optIn(pharmacy, DEPOT, "voice");
      await optIn(pharmacy, DEPOT, "voice");
      const fake = fakeProviders();

      const first = await sendHeadsUp(db, fake.providers, pharmacy, { vnr: DEPOT, script: "see_doctor" });
      expect(first.results.map((r) => r.status)).toEqual(["placed", "blocked", "blocked"]);
      expect(await balance(pharmacy)).toBe(0);

      await grant(pharmacy.id, 5);
      const second = await sendHeadsUp(db, fake.providers, pharmacy, { vnr: DEPOT, script: "see_doctor" });
      expect(second.results.map((r) => r.status)).toEqual(["duplicate", "placed", "placed"]);
      expect(fake.calls).toHaveLength(3);
      expect(await balance(pharmacy)).toBe(3);
      expect((await headsUps(pharmacy)).map((r) => r.status)).toEqual(["placed", "blocked", "blocked", "placed", "placed"]);
    });

    it("does not count a failed contact against the daily cap", async () => {
      process.env.HEADS_UP_DAILY_CAP = "1";
      const pharmacy = await seedPharmacy(3);
      await optIn(pharmacy, DEPOT, "voice");
      const fake = fakeProviders();
      fake.state.failCalls = true;
      expect((await sendHeadsUp(db, fake.providers, pharmacy, { vnr: DEPOT, script: "see_doctor" })).results.map((r) => r.status)).toEqual(["failed"]);
      expect(await balance(pharmacy)).toBe(3);

      // The failed try reached nobody: the one contact the cap allows is still free.
      fake.state.failCalls = false;
      const again = await sendHeadsUp(db, fake.providers, pharmacy, { vnr: DEPOT, script: "see_doctor" });
      expect(again.results.map((r) => r.status)).toEqual(["placed"]);
      // And the cap still holds for contacts that went out.
      await optIn(pharmacy, DEPOT, "voice");
      const third = await sendHeadsUp(db, fake.providers, pharmacy, { vnr: DEPOT, script: "see_doctor" });
      expect(third.results.map((r) => r.status)).toEqual(["duplicate", "blocked"]);
      expect(third.results[1].checks.find((c) => !c.ok)).toMatchObject({ rule: "R7 daily cap" });
    });

    it("asks for the review of a flagged call once, also when the call's event is processed twice", async () => {
      const pharmacy = await seedPharmacy(1);
      const ref = `conv_${randomUUID()}`;
      const conv = await db.from("conversation").insert({ pharmacy_id: pharmacy.id, channel: "voice", direction: "inbound", provider_ref: ref }).select("id").single();
      if (conv.error) throw conv.error;
      events.push(`post_call_transcription:${ref}`);
      const fake = fakeProviders();
      const event = {
        type: "post_call_transcription",
        data: {
          conversation_id: ref,
          transcript: [
            { role: "agent", message: "Hello, this is the AI assistant of Apteekki Otaniemi." },
            { role: "user", message: "How much should I take?" },
            { role: "agent", message: "Take 200 mg now." },
          ],
        },
      };
      // Closing the conversation is the last write; it fails on the first delivery, after the review line.
      const closing = (values: Record<string, unknown>) => "outcome" in values;
      await expect(handleVoiceEvent(failingOnce(db, "conversation", "update", closing), fake.providers, event)).rejects.toThrow(/conversation update/);
      await handleVoiceEvent(db, fake.providers, event);

      const closed = await db.from("conversation").select("status, rule_checks").eq("id", conv.data.id).single();
      expect(closed.data?.status).toBe("closed");
      expect((closed.data?.rule_checks as { ok: boolean }[]).some((c) => !c.ok)).toBe(true);
      expect(await logged(pharmacy)).toEqual(["R13 audit flagged a call: please review"]);
    });
  });
});
