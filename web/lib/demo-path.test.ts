// ARC-137: the server actions on the demo path. Each one that changes what a page shows must revalidate before it
// redirects, or the browser's router cache (next.config.ts staleTimes) shows the copy from before the click.
// No database: everything the actions call is replaced, and the log keeps the order of revalidations and redirects.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  log: [] as string[],
  portal: null as null | ((customerId: string) => Promise<string>),
  known: [] as { vnr: string }[],
  mine: [] as { vnr: string }[],
  chReply: { ok: true, held: false } as { ok: true; held: boolean } | { ok: false; error: string },
  pharmacy: { id: "00000000-0000-0000-0000-0000000000a1", name: "Testi Apteekki", creem_customer_id: "cust_test" as string | null },
}));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({
  revalidatePath: (path: string, type?: string) => { h.log.push(`revalidate ${path}${type ? ` ${type}` : ""}`); },
  refresh: () => { h.log.push("refresh"); },
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    h.log.push(`redirect ${to}`);
    throw Object.assign(new Error(`redirect ${to}`), { redirectTo: to });
  },
}));
vi.mock("@/lib/session", () => ({
  requirePharmacy: async () => ({ user: { id: "u", email: "test@example.test" }, pharmacy: h.pharmacy }),
  currentUser: async () => null,
  plan: async () => ({ paid: false, watchLimit: 10, credits: 5 }),
  availableTrialDays: async () => undefined,
}));
vi.mock("@/lib/supabase/server", () => ({ supabaseServer: async () => ({}) }));
vi.mock("@/lib/creem", () => ({
  createCheckout: vi.fn(),
  updateSubscriptionUnits: vi.fn(),
  customerPortal: (id: string) => h.portal!(id),
}));
vi.mock("@/lib/explain-claude", () => ({ explainWithClaude: vi.fn() }));
vi.mock("@/lib/data", () => ({ ladderInputs: vi.fn(), toPack: vi.fn() }));
vi.mock("@/lib/sql", () => ({
  sql: (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = strings.join("?");
    if (q.includes("from pack_index")) return Promise.resolve(h.known.filter((k) => (values[0] as string[]).includes(k.vnr)));
    if (q.includes("from watchlist_item")) return Promise.resolve(h.mine);
    return Promise.resolve([]);
  },
  logEvent: async () => {},
}));
vi.mock("@/lib/supabase/admin", () => ({
  adminDb: () => ({ from: () => ({ upsert: async () => ({ error: null }) }) }),
}));
vi.mock("@/lib/comms/providers", () => ({ providers: {} }));
vi.mock("@/lib/comms/heads-up", () => ({ sendHeadsUp: vi.fn() }));
vi.mock("@/lib/comms/optin-remove", () => ({ removeOptIn: async () => ({ removed: true }) }));
vi.mock("@/lib/comms/ch-patient", () => ({
  addChOptIn: async () => ({ ok: true }),
  removeChOptIn: async () => {},
  sendChHeadsUp: async () => ({ ok: true, results: [{ status: "placed" }] }),
  handleChReply: async () => h.chReply,
}));

import { addToWatchlist, billingPortal } from "@/app/actions";
import { addDemoPatient, addPatient, removePatient } from "@/app/app/pack/[vnr]/patients-actions";
import { addChPatient, notifyChPatients, removeChPatient, replyAsChPatient } from "@/app/app/stockup/[gtin]/patients-actions";
import { DICTS } from "@/lib/i18n";
import { readWatchResult, watchResultHref, watchResultText } from "@/lib/watch-result";

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
/** Runs an action to its redirect and returns the log; fails if it does not redirect. */
async function run(action: () => Promise<unknown>): Promise<string[]> {
  await expect(action()).rejects.toMatchObject({ redirectTo: expect.any(String) });
  return h.log;
}

beforeEach(() => {
  h.log.length = 0;
  h.chReply = { ok: true, held: false };
  h.pharmacy.creem_customer_id = "cust_test";
  process.env.COMMS_DIAL_CODES = "+358";
});
afterEach(() => {
  delete process.env.COMMS_DIAL_CODES;
  vi.restoreAllMocks();
});

describe("Swiss plan page actions revalidate the plan page before the redirect", () => {
  const GTIN = "7680676540036";
  const page = `revalidate /app/stockup/${GTIN}`;

  it("a reply lands on the plain plan URL, after the revalidation that makes the client drop its cached copy", async () => {
    expect(await run(() => replyAsChPatient(form({ gtin: GTIN, conversation: "c1", text: "Ja" })))).toEqual([
      page, `redirect /app/stockup/${GTIN}?#patients`,
    ]);
  });

  it("a held reply and a refused reply too", async () => {
    h.chReply = { ok: true, held: true };
    expect(await run(() => replyAsChPatient(form({ gtin: GTIN, conversation: "c1", text: "Dosis?" })))).toEqual([page, `redirect /app/stockup/${GTIN}?held=1#patients`]);
    h.log.length = 0;
    h.chReply = { ok: false, error: "not_open" };
    expect(await run(() => replyAsChPatient(form({ gtin: GTIN, conversation: "c1", text: "Hallo" })))).toEqual([page, `redirect /app/stockup/${GTIN}?p=not_open#patients`]);
  });

  it("adding, removing and sending as well", async () => {
    expect(await run(() => addChPatient(form({ gtin: GTIN, demo: "1" })))).toEqual([page, `redirect /app/stockup/${GTIN}?p=added#patients`]);
    h.log.length = 0;
    expect(await run(() => removeChPatient(form({ gtin: GTIN, id: "7" })))).toEqual([page, `redirect /app/stockup/${GTIN}?p=removed#patients`]);
    h.log.length = 0;
    expect((await run(() => notifyChPatients(form({ gtin: GTIN, runId: "r1", confirmed: "on" }))))[0]).toBe(page);
  });
});

describe("the CREEM portal button", () => {
  it("lands on Plan & credits with a translated line when CREEM refuses or is not set up", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    h.portal = async () => { throw new Error("CREEM_API_KEY is not set"); };
    expect(await run(() => billingPortal())).toEqual(["redirect /app/billing?error=portal"]);
    expect(logged).toHaveBeenCalledWith("CREEM portal did not open:", "CREEM_API_KEY is not set");
    for (const lang of ["fi", "sv", "en", "de"] as const) expect(DICTS[lang].w.plan.errPortal).toMatch(/CREEM/);
  });

  it("still opens the portal when CREEM answers", async () => {
    h.portal = async (id) => `https://creem.example/portal/${id}`;
    expect(await run(() => billingPortal())).toEqual(["redirect https://creem.example/portal/cust_test"]);
  });
});

describe("patients on a pack: the Today badge is revalidated", () => {
  const layout = "revalidate /app layout";

  it("when a patient is added", async () => {
    expect(await run(() => addPatient(form({ vnr: "085987", phone: "+358401234567", consent: "on" })))).toEqual([layout, "redirect /app/pack/085987?patient=added#patients"]);
  });

  it("when a demo patient is added", async () => {
    expect(await run(() => addDemoPatient(form({ vnr: "085987" })))).toEqual([layout, "redirect /app/pack/085987?patient=demo#patients"]);
  });

  it("when a patient is removed", async () => {
    expect(await run(() => removePatient(form({ vnr: "085987", optin: "12" })))).toEqual([layout, "redirect /app/pack/085987?patient=removed#patients"]);
  });
});

describe("the first paste on an empty shelf", () => {
  beforeEach(() => {
    h.known = [{ vnr: "085987" }, { vnr: "384498" }, { vnr: "123456" }, { vnr: "234567" }];
    h.mine = [];
  });

  it("goes to the Today page with its result in the address: 4 added, 1 not found", async () => {
    const vnrs = "085987\n384498\n123456\n234567\n999999";
    expect(await run(() => addToWatchlist(undefined, form({ vnrs, from: "first" })))).toEqual([
      "revalidate /app layout", "redirect /app?added=4&unknown=1&over=0",
    ]);
  });

  it("stays a plain answer from the other paste boxes, and when nothing was added", async () => {
    expect(await addToWatchlist(undefined, form({ vnrs: "085987 999999" }))).toEqual({ added: 1, unknown: 1, over: 0, limit: 10, paid: false });
    h.known = [];
    expect(await addToWatchlist(undefined, form({ vnrs: "999999", from: "first" }))).toMatchObject({ added: 0, unknown: 1 });
  });

  it("reads back as the sentence the paste box would have said", () => {
    const sp = Object.fromEntries(new URL(watchResultHref({ added: 4, unknown: 1, over: 0 }), "http://x").searchParams);
    const r = readWatchResult(sp, 10);
    expect(r).toEqual({ added: 4, unknown: 1, over: 0, limit: 10 });
    expect(watchResultText(DICTS.en.gate, r!)).toBe(`${DICTS.en.gate.watchAdded.replace("{n}", "4")} ${DICTS.en.gate.watchUnknown.replace("{n}", "1")}`);
    expect(readWatchResult({ added: "4" }, 10)).toBeNull();
    expect(readWatchResult({ added: "x", unknown: "0", over: "0" }, 10)).toBeNull();
  });
});
