import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { checkAll, type Facts, type RenderedSentence } from "./explain";

export const EXPLAIN_MODEL = "claude-opus-5-5";

const Output = z.object({
  sentences: z.array(z.object({
    text: z.string().describe("One plain-English sentence. Every number, date, ratio, quantity, product name, direction, comparison, status and instruction is a {placeholder}."),
    facts: z.array(z.string()).describe("The ids of every fact this sentence rests on, including each placeholder it uses."),
  })),
});

const SYSTEM = `You explain a medicine stock forecast to a community pharmacist in Finland, in plain English.
The forecast is already computed. Your job is to say why, in 3 to 5 short sentences, using only the facts given.

Rules (an automatic check enforces them; a sentence that breaks one is thrown away):
- Write every number, date, ratio, quantity, day count and the product name ONLY as a placeholder: {fact_id}. Never type a digit.
- Never use number or quantity words (one, two, thirteen, tenfold, double, twice, half, a couple, a few, several, dozen, percent, fortnight, a week, a month), month or weekday names, tomorrow or yesterday, and never the symbols % or ×. The placeholders already carry units, dates and the × sign. The one exception is the forecast window itself: you may write "the next two weeks" or "the last two weeks".
- Which way something moved, how two values compare, the status and what to do are facts too, already worded by the code. The value of such a fact is a ready phrase that fits into your sentence as it is. Use the placeholder and never your own words for it:
  - {…_trend} and {…_region_trend}: how the cases moved, with both counts ("rose from … to …"). {…_outlook}: which way the prediction points ("predicted to rise"). {…_hold}: that a ratio was held and why.
  - {demand_change}: demand against usual ("higher than usual"). {cover_change}: how long the stock lasts against the usual rate.
  - {status}: the status ("order now", "enough for now"). {next_step}: what to do ("place the order now", "no order is needed yet").
  - {cover_normal} and {empty_date_normal} already end with "at the usual rate" and {r5_cap} already starts with "at most": do not repeat those words next to them.
  Examples: "{flu_name} cases in Finland {flu_trend} and are {flu_outlook}, at {flu_ratio}." "Demand for {product} is {demand_change}, at {demand}." "Your {on_hand} last {cover}, {cover_change}, so the shelf empties on {empty_date}." "The status is {status}: {next_step}." "{next_step}: the draft is {draft_qty}, to be placed by {order_by}; the anti-hoarding rule allows {r5_cap}, and the pharmacist decides."
- Outside placeholders, never write:
  - a direction word: rise, rose, fall, fell, increase, decrease, reduce, grow, drop, climb, surge, spike, decline, slow, peak, boost, lift, flat, stable, steady, unchanged, up, down;
  - a comparison word: than, more, less, fewer, higher, lower, longer, shorter, sooner, later, earlier, faster, better, worse, most, least, above, below, same, high, low, far, much, sharply, slightly, strongly, nearly, almost;
  - a negation or concession: no, not, any word ending in n't, cannot, never, none, without, unlikely, unnecessary, even, despite, regardless, avoid, skip, wait, delay, postpone, stop, cancel, ignore, exempt, except;
  - a judgement of the stock or the supply: enough, plenty, sufficient, safe, fine, short, shortage, supplier, available, unavailable, alternative, substitute, replace, switch;
  - a patient, a customer, a dose or any treatment.
- A sentence that mentions ordering (order, reorder, restock, buy) must contain {next_step} or {status}. At least one sentence must contain {next_step}.
- Every sentence uses at least one placeholder. List in "facts" every fact id the sentence relies on, including each placeholder it uses.
- Only state what the facts say. Do not add causes, advice or medical claims of your own.
- Order: what is happening to the illness, what that does to demand for this product, when the shelf empties, and what to do. For what to do, use {next_step}; when an order is drafted, add how many ({draft_qty}), by when ({order_by}), what the anti-hoarding rule allows ({r5_cap}) and that the pharmacist decides. If a {…_hold} fact is given, use it. If an {illness_link} fact is given, there are no illness facts: start with it instead, for example "For {product}, {illness_link}."
- Never mention the pharmacy or anything not in the facts.`;

export type Explanation =
  | { path: "claude"; sentences: RenderedSentence[]; model: string; attempts: number }
  | { path: "fallback"; reason: string };

/** The first message: the facts as a list. */
export const factsMessage = (facts: Facts): Anthropic.MessageParam => ({
  role: "user",
  content: `Facts (id, label, value):\n${JSON.stringify(Object.entries(facts).map(([id, f]) => ({ id, label: f.label, value: f.value })), null, 1)}`,
});

/** One call: the sentences as Claude wrote them, not yet checked. Exported so a probe can count first attempts with the app's own prompt. */
export const draft = (client: Anthropic, messages: Anthropic.MessageParam[]) => client.messages.parse({
  model: EXPLAIN_MODEL, max_tokens: 4000, system: SYSTEM,
  output_config: { effort: "low", format: zodOutputFormat(Output) }, messages,
});

/** Ask Claude for placeholder sentences, verify them, fill in the values. Any failure returns a fallback. */
export async function explainWithClaude(facts: Facts): Promise<Explanation> {
  if (!process.env.ANTHROPIC_API_KEY) return { path: "fallback", reason: "no ANTHROPIC_API_KEY" };
  try {
    const client = new Anthropic({ timeout: 45_000, maxRetries: 1 });
    const messages: Anthropic.MessageParam[] = [factsMessage(facts)];
    let reason = "";
    // Write, check, fix: one retry with the check's reason. The check, not the model, decides what is shown.
    for (let attempt = 1; attempt <= 2; attempt++) {
      const res = await draft(client, messages);
      if (res.stop_reason === "refusal") return { path: "fallback", reason: `refusal (${res.stop_details?.category ?? "no category"})` };
      if (res.stop_reason === "max_tokens") return { path: "fallback", reason: "hit max_tokens" };
      if (!res.parsed_output) return { path: "fallback", reason: "no parsable output" };
      const checked = checkAll(res.parsed_output.sentences, facts);
      if (checked.ok) return { path: "claude", sentences: checked.rendered, model: res.model, attempts: attempt };
      reason = checked.reason;
      messages.push({ role: "assistant", content: res.content });
      const hint = checked.hint ? ` (${checked.hint})` : "";
      messages.push({ role: "user", content: `The automatic check rejected this: ${reason}${hint}. Rewrite all sentences so they pass every rule.` });
    }
    return { path: "fallback", reason: `check failed twice: ${reason}` };
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return { path: "fallback", reason: "rate limited" };
    if (e instanceof Anthropic.APIError) return { path: "fallback", reason: `API error ${e.status ?? ""}`.trim() };
    return { path: "fallback", reason: e instanceof Error ? e.name : "unknown error" };
  }
}
