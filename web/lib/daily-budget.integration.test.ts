// The per-pharmacy daily budgets (ARC-134) against a real Postgres: the count and the insert are one step,
// a use counts for 24 hours, and one pharmacy's uses never count for another.
// Needs TEST_DATABASE_URL: a direct connection to the local throwaway stack, never the team's project.
// Without it these tests are skipped.

import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const url = process.env.TEST_DATABASE_URL;

let seq = 0;
const unique = () => `${Date.now()}${process.pid}${seq++}`;

describe.skipIf(!url)("daily budgets (ARC-134)", () => {
  let other: ReturnType<typeof postgres>;
  let budget: typeof import("./daily-budget");
  const owners: string[] = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = url; // lib/sql.ts connects on import
    budget = await import("./daily-budget");
    other = postgres(url!, { max: 2, prepare: false, onnotice: () => {} });
  });

  afterAll(async () => {
    // Deleting the owner removes the pharmacy and, through it, its event_log rows.
    if (owners.length) await other`delete from auth.users where id = any(${owners})`;
    await other.end();
    await (await import("./sql")).sql.end();
  });

  async function seedPharmacy(): Promise<string> {
    const [user] = await other<{ id: string }[]>`
      insert into auth.users (id, email) values (gen_random_uuid(), ${`budget-${unique()}@example.com`}) returning id`;
    owners.push(user.id);
    const [pharmacy] = await other<{ id: string }[]>`insert into pharmacy (owner, name) values (${user.id}, 'Apteekki Raja') returning id`;
    return pharmacy.id;
  }

  const rows = (pharmacyId: string) =>
    other<{ source: string; message: string; data: Record<string, unknown> }[]>`
      select source, message, data from event_log where pharmacy_id = ${pharmacyId} order by id`;

  it("gives exactly the daily number of live reads, then refuses without writing", async () => {
    const { perDay } = budget.BUDGETS.live_check;
    const pharmacy = await seedPharmacy();
    expect(await budget.budgetLeft(pharmacy, "live_check")).toBe(perDay);
    for (let i = 0; i < perDay; i++) expect(await budget.takeBudget(pharmacy, "live_check", { vnr: "384498" }), `use ${i + 1}`).toBe(true);
    expect(await budget.budgetLeft(pharmacy, "live_check")).toBe(0);
    expect(await budget.takeBudget(pharmacy, "live_check", { vnr: "384498" })).toBe(false);
    expect(await budget.takeBudget(pharmacy, "live_check")).toBe(false);

    const log = await rows(pharmacy);
    expect(log).toHaveLength(perDay);
    expect(log[0]).toEqual({ source: "keenable", message: `Live read 1 of ${perDay} in 24 hours`, data: { budget: "live_check", vnr: "384498" } });
    expect(log.at(-1)!.message).toBe(`Live read ${perDay} of ${perDay} in 24 hours`);
  });

  it("never gives more than the daily number when many requests arrive at once", async () => {
    const { perDay } = budget.BUDGETS.rules_question;
    const pharmacy = await seedPharmacy();
    const taken = await Promise.all(Array.from({ length: perDay + 15 }, () => budget.takeBudget(pharmacy, "rules_question")));
    expect(taken.filter(Boolean)).toHaveLength(perDay);
    expect(await rows(pharmacy)).toHaveLength(perDay);
    expect(await budget.budgetLeft(pharmacy, "rules_question")).toBe(0);
  });

  it("counts a use for 24 hours and no longer", async () => {
    const { perDay } = budget.BUDGETS.live_check;
    const pharmacy = await seedPharmacy();
    for (let i = 0; i < perDay; i++) await budget.takeBudget(pharmacy, "live_check");
    expect(await budget.takeBudget(pharmacy, "live_check")).toBe(false);
    // The three oldest uses are now 24 hours and a minute old.
    await other`update event_log set at = now() - interval '24 hours 1 minute'
                where id in (select id from event_log where pharmacy_id = ${pharmacy} order by id limit 3)`;
    expect(await budget.budgetLeft(pharmacy, "live_check")).toBe(3);
    for (let i = 0; i < 3; i++) expect(await budget.takeBudget(pharmacy, "live_check")).toBe(true);
    expect(await budget.takeBudget(pharmacy, "live_check")).toBe(false);
  });

  it("keeps the two budgets and two pharmacies apart, and counts only its own rows", async () => {
    const a = await seedPharmacy(), b = await seedPharmacy();
    for (let i = 0; i < budget.BUDGETS.live_check.perDay; i++) await budget.takeBudget(a, "live_check");
    // The live read's own result rows and any other event of the pharmacy are not uses.
    await other`insert into event_log (pharmacy_id, source, message, data)
                values (${a}, 'keenable', 'POST /v1/fetch live', ${other.json({ kind: "live_fetch", vnr: "384498" })}),
                       (${a}, 'rules', 'something else', null)`;
    expect(await budget.budgetLeft(a, "live_check")).toBe(0);
    expect(await budget.budgetLeft(a, "rules_question")).toBe(budget.BUDGETS.rules_question.perDay);
    expect(await budget.takeBudget(a, "rules_question")).toBe(true);
    expect(await budget.budgetLeft(b, "live_check")).toBe(budget.BUDGETS.live_check.perDay);
    expect(await budget.takeBudget(b, "live_check")).toBe(true);
    expect((await rows(a)).filter((r) => r.data?.budget === "rules_question")).toEqual([
      { source: "rules", message: `Rules question 1 of ${budget.BUDGETS.rules_question.perDay} in 24 hours`, data: { budget: "rules_question" } },
    ]);
  });
});
