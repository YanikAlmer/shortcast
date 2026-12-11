import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import type { GatedRow } from "@/components/shelf/items";
import { ask, systemPrompt } from "./agent";
import { unbacked } from "./numbers";
import { runTool, TOOL_DEFS, type Ctx, type Data } from "./tools";

const ctx: Ctx = { lang: "en", access: { paid: false, watchLimit: 3 }, today: "2026-12-10" };

const row = (over: Partial<GatedRow>): GatedRow => ({
  vnr: "384498", name: "Ketipinor", strength: "300 mg", form: null, size_text: null, substance_names: null, mah: null,
  shortage_active: true, shortage_start: new Date("2025-10-07"), shortage_end: new Date("2027-02-15"),
  onset: null, abstained: null, drivers: null, slip: 0.61, predicted_end: new Date("2027-10-25"), signals: 0, latest_signal: null,
  alts: 0, alts_available: 0, alts_mine: 0, atc: null, on_hand: 14, monthly_units: 9, stock_updated_at: null, added_at: null, locked: false,
  ...over,
});

const pack = {
  vnr: "384498", name: "Ketipinor", strength: "300 mg", form: "depottabletti", size_text: "100", substance_names: "Quetiapine",
  substitution_group: "1319", shortage_active: true, shortage_start: new Date("2025-10-07"), shortage_end: new Date("2027-02-15"),
};
const data = (shelf: GatedRow[], over: Partial<Data> = {}): Data => ({
  shelf: async () => shelf,
  search: async () => ({ rows: [], total: 0 }),
  detail: async () => ({
    pack, onset: null, history: [], changes: [], signals: [],
    slip: { probability: 0.61, predicted_end: new Date("2027-10-25"), drivers: null, abstained: false, explanation: { official_end: "2027-02-15", end_if_slips: "2027-05-25" }, as_of: new Date("2026-12-09") },
  }) as never,
  savedCheck: async () => null,
  finland: async () => ({ onset: [], slip: [] }),
  ...over,
});

// A fake Messages API: answers from a script, one response per call.
function fakeClient(script: Array<{ stop_reason: string; content: unknown[] }>) {
  const create = vi.fn(async () => script[Math.min(create.mock.calls.length - 1, script.length - 1)]);
  return { client: { beta: { messages: { create } } } as never, create };
}
const text = (t: string) => ({ stop_reason: "end_turn", content: [{ type: "text", text: t }] });
const tool = (name: string, input: unknown) => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: `t${Math.random()}`, name, input }] });

describe("number check", () => {
  it("accepts numbers written another way and flags new ones", () => {
    expect(unbacked("61% later, back about 25 Oct 2027", ['{"chance":"61 %","we_expect":"25 Oct 2027"}'])).toEqual([]);
    expect(unbacked("6,5 % and 02", ["6.5 %", "2"])).toEqual([]);
    expect(unbacked("about 70 % later", ['{"chance":"61 %"}'])).toEqual([70]);
  });
});

describe("tools", () => {
  it("take no pharmacy from the model: the session binds it", () => {
    for (const t of TOOL_DEFS) expect(JSON.stringify(t.input_schema)).not.toMatch(/pharmacy/i);
  });

  it("leave out a forecast the pharmacy may not see", async () => {
    const shelf = await runTool("shelf", { filter: "all" }, ctx, data([row({ locked: true, slip: null, predicted_end: null })])) as { rows: { forecast: unknown }[] };
    expect(shelf.rows[0].forecast).toMatch(/Locked/);
    // Not on this pharmacy's shelf: Fimea's facts, but no forecast of ours.
    const med = await runTool("medicine", { vnr: "384498" }, ctx, data([])) as { forecast: { locked?: boolean }; fimea_return_date: string };
    expect(med.forecast.locked).toBe(true);
    expect(JSON.stringify(med)).not.toMatch(/61/);
    expect(med.fimea_return_date).toBe("15 Feb 2027");
  });

  it("count changes of the announced date, not readings of it", async () => {
    const seen = (end: string) => ({ observed_at: new Date(), end_date: new Date(end), start_date: null, source: "fimea_file", source_url: "" });
    const d = data([row({})], { detail: async () => ({ pack, onset: null, slip: null, changes: [], signals: [],
      history: [seen("2026-05-18"), seen("2026-05-18"), seen("2026-09-01"), seen("2027-02-15"), seen("2027-02-15")] }) as never });
    const med = await runTool("medicine", { vnr: "384498" }, ctx, d) as { announced_date_history: Record<string, unknown> };
    expect(med.announced_date_history).toEqual({ first_announced: "18 May 2026", latest_announced: "15 Feb 2027", times_the_date_changed: 2 });
  });

  it("show the forecast on a watched, unlocked medicine", async () => {
    const med = await runTool("medicine", { vnr: "384498" }, ctx, data([row({})])) as { forecast: Record<string, string> };
    expect(med.forecast).toMatchObject({ chance_later_than_announced: "61 %", we_expect: "25 Oct 2027", date_if_it_slips: "25 May 2027" });
  });

  it("keep the Finland-wide lists for the plan", async () => {
    expect(await runTool("finland", {}, ctx, data([]))).toMatchObject({ locked: true });
  });
});

describe("ask", () => {
  const q = { history: [], question: "When is Ketipinor back?", ctx };

  it("answers with numbers from the tools", async () => {
    const { client } = fakeClient([tool("medicine", { vnr: "384498" }), text("Fimea says 15 Feb 2027; 61 % likely later, about 25 Oct 2027.")]);
    expect(await ask(q, { client, data: data([row({})]) })).toEqual({ text: "Fimea says 15 Feb 2027; 61 % likely later, about 25 Oct 2027.", checked: true });
  });

  it("sends an invented number back once, then shows only links", async () => {
    const { client, create } = fakeClient([tool("medicine", { vnr: "384498" }), text("About 75 % likely later."), text("Still 75 %.")]);
    const a = await ask(q, { client, data: data([row({})]) });
    expect(create).toHaveBeenCalledTimes(3);
    expect(a).toEqual({ text: "- [Ketipinor 300 mg](/app/pack/384498)", checked: false });
  });

  it("stops after the step cap", async () => {
    const { client, create } = fakeClient([tool("shelf", { filter: "all" })]);
    const a = await ask(q, { client, data: data([row({})]) });
    expect(create).toHaveBeenCalledTimes(6);
    expect(a.checked).toBe(false);
  });

  it("never names the model or its maker in its own words", () => {
    expect(systemPrompt("en", "10 Dec 2026")).toMatch(/Never name the AI model/);
  });
});
