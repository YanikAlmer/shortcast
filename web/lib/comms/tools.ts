// What the agent can look up and record. The voice agent (ElevenLabs) reaches these
// through /api/agent-tools/[tool]; the WhatsApp agent (Claude) calls them in-process.
// Both get the same answers, and an answer never holds more than the agent may say:
// no stock counts, no medicine or date our system did not supply, no dose beyond a
// product's own strength. The alternative it may name comes from the ladder (briefing.ts).

import { logError } from "@/lib/log-error";
import type { Db } from "@/lib/supabase/admin";
import { alternativeLines, currentSlipEnd, loadBriefing, shortageLines, type Briefing } from "./briefing";
import { normalizePhone, peerHash } from "./config";
import type { Check, StockFact } from "./guard";
import { stockLineOpen } from "./limits";
import { optOut } from "./opt-out";
import { identityConfirmed, identityQuestion, optionByAction, type Action, type PatientLang, type Script } from "./scripts";

export type Turn = {
  role: "user" | "assistant";
  text: string;
  /**
   * WhatsApp: what the tools had returned by this reply, so a later message may repeat the medicine's name
   * and strength (R13). Kept in the working memory, so it goes when `turns` is cleared. Never sent to the model.
   */
  facts?: Facts;
};

export type Conversation = {
  id: string;
  pharmacy_id: string;
  channel: "voice" | "whatsapp";
  direction: "outbound" | "inbound";
  heads_up_id: number | null;
  /** The provider's id for it: ElevenLabs conversation id, Twilio call sid until bound, or WhatsApp sid. */
  provider_ref: string | null;
  status: "open" | "closed";
  outcome: Record<string, unknown> | null;
  turns: Turn[] | null;
  rule_checks: Check[];
  /**
   * Set (empty) by a WhatsApp reply while the agent runs: a choice the agent records waits here and is
   * written only once R13 lets the reply go. Not a column.
   */
  pending?: (() => Promise<void>)[];
};

export const CONVERSATION_COLUMNS = "id, pharmacy_id, channel, direction, heads_up_id, provider_ref, status, outcome, turns, rule_checks";

export const TOOL_NAMES = ["check_stock", "medicine_briefing", "shortage_status", "confirm_pickup", "request_callback", "remind_later", "stop_calls"] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

export function isToolName(value: string): value is ToolName {
  return (TOOL_NAMES as readonly string[]).includes(value);
}

/**
 * Which tools a conversation may use. A Heads-up is about one medicine, so it gets that medicine's briefing, not the stock lookup.
 * stop_calls is the spoken STOP of a Heads-up call (ARC-133): on WhatsApp the server reads STOP itself, and on a call we
 * received the number is the caller's word (a browser call) or a caller ID, so nobody can end someone else's opt-in there.
 */
export function toolsFor(conv: Pick<Conversation, "direction" | "channel">): ToolName[] {
  return conv.direction === "inbound"
    ? ["check_stock", "request_callback"]
    : ["medicine_briefing", "shortage_status", "confirm_pickup", "request_callback", "remind_later", ...(conv.channel === "voice" ? (["stop_calls"] as const) : [])];
}

/** What a tool call added to the facts rule R13 checks replies against. */
export type Facts = {
  names: string[];
  strengths: string[];
  /** What each stock lookup returned, per product: R13 checks the direction of a stock claim against it. */
  stock: StockFact[];
  /** A tool returned an alternative from the ladder, so the agent may talk about switching to it. */
  plan: boolean;
};

export type ToolOutput = {
  result: Record<string, unknown>;
  facts?: Partial<Facts>;
  /** The patient has not confirmed who they are yet: the reply is the scripted identity question (scripts.ts), not the model's text. */
  askIdentity?: boolean;
};

/** What the server knows about the message being answered. Never from the model. */
export type ToolContext = {
  /** The patient's message this reply answers. It is not in `conv.turns` yet. */
  userText?: string;
  /**
   * A call's transcript so far, read from ElevenLabs by our server (providers.callTranscript),
   * or null when it cannot be read. The voice agent cannot change it.
   */
  callTranscript?: () => Promise<Turn[] | null>;
};

type StockRow = {
  vnr: string;
  name: string;
  strength: string | null;
  form: string | null;
  narcotic: boolean;
  on_hand: number | null;
  short: boolean;
  official_end: string | null;
  predicted_end: string | null; // not read: stockEnd() checks the estimate first (ARC-140)
  score: number;
};

const PHARMACIST = "Offer to have the pharmacist call them back.";

export async function logEvent(db: Db, pharmacyId: string, message: string, data?: Record<string, unknown>) {
  const { error } = await db.from("event_log").insert({ pharmacy_id: pharmacyId, source: "comms", message, data: data ?? null });
  if (error) logError("event_log insert failed", error);
}

/** "2027-02-15" → "February 2027". A month, not a day: end dates slip. */
export function monthOf(date: string | null): string | null {
  if (!date) return null;
  const d = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}

/** A shelf reading as the answer R13 compares stock claims with. */
function shelfAnswer(onShelf: boolean | null | undefined): StockFact["answer"] {
  return onShelf === true ? "in_stock" : onShelf === false ? "not_in_stock" : "unknown";
}

function label(row: Pick<StockRow, "name" | "strength" | "form">): string {
  return [row.name, row.strength, row.form].filter(Boolean).join(" ");
}

async function setOutcome(db: Db, conv: Conversation, outcome: Record<string, unknown>, extra?: Record<string, unknown>) {
  const { error } = await db.from("conversation").update({ outcome, ...extra }).eq("id", conv.id);
  if (error) throw new Error(`conversation update failed: ${error.message}`);
  conv.outcome = outcome;
}

/** One credit per conversation that gets a stock answer, however many medicines it asks about. */
async function chargeStockLine(db: Db, conv: Conversation): Promise<"charged" | "paid" | "insufficient"> {
  const debit = await db.rpc("debit_credit", {
    p_pharmacy: conv.pharmacy_id,
    p_reason: "stock_inquiry",
    p_idem: `inquiry:${conv.id}`,
    p_ref: conv.id,
  });
  if (debit.error) throw new Error(`debit_credit failed: ${debit.error.message}`);
  if (debit.data === "insufficient") {
    await logEvent(db, conv.pharmacy_id, "Stock line paused: no credits left", { conversation: conv.id });
    return "insufficient";
  }
  if (debit.data !== "ok") return "paid";
  await logEvent(db, conv.pharmacy_id, "Stock question answered by the agent · −1 credit", { conversation: conv.id });
  return "charged";
}

/** The answer was paid for but could not be given. Keyed on the conversation, so it is returned once. */
async function refundStockLine(db: Db, conv: Conversation) {
  const { error } = await db.from("credit_ledger").insert({
    pharmacy_id: conv.pharmacy_id,
    delta: 1,
    reason: "refund_no_answer",
    idem_key: `refund:inquiry:${conv.id}`,
    ref: conv.id,
  });
  if (error && error.code !== "23505") logError("stock-line refund failed", error);
  else if (!error) await logEvent(db, conv.pharmacy_id, "Stock answer could not be given · credit returned", { conversation: conv.id });
}

/**
 * The date check_stock may name for a product (ARC-140): per pack, our estimate only while it still holds (slipEnd,
 * ARC-117), else Fimea's date; the latest of them. find_stock's own predicted_end is not read: it comes from the newest
 * non-abstained slip row of any age, so it could name a month the pack page no longer shows.
 */
export async function stockEnd(db: Db, packs: Pick<StockRow, "vnr" | "official_end">[], today: string): Promise<string | null> {
  const ends = await Promise.all(packs.map(async (p) => {
    const official = p.official_end ? String(p.official_end).slice(0, 10) : null;
    return (await currentSlipEnd(db, p.vnr, official, today)) ?? official;
  }));
  return ends.filter((e): e is string => Boolean(e)).sort().at(-1) ?? null;
}

async function checkStock(db: Db, conv: Conversation, args: Record<string, unknown>): Promise<ToolOutput> {
  const query = typeof args.query === "string" ? args.query.trim().slice(0, 120) : "";
  if (!query) return { result: { error: "Ask which medicine they mean, then call again with its name." } };

  // A cap per pharmacy and hour bounds what scripted calls can spend (ARC-96, limits.ts). Nothing was looked up,
  // so the answer carries no facts: the agent can only offer the pharmacist.
  if (!(await stockLineOpen(db, conv))) {
    await logEvent(db, conv.pharmacy_id, "Stock line paused: the hourly or daily limit of stock questions is reached", { conversation: conv.id });
    return { result: { found: false, cannot_answer: true, say: `Say you can't check stock right now. ${PHARMACIST}` } };
  }

  // Looked up first, charged after (ARC-133): a lookup that fails, or finds no shelf answer to give, costs nothing.
  const { data, error } = await db.rpc("find_stock", { p_pharmacy: conv.pharmacy_id, p_query: query });
  if (error) throw new Error(`find_stock failed: ${error.message}`);
  const rows = (data ?? []) as StockRow[];
  if (rows.length === 0) {
    return {
      result: { found: false, say: `Say you can't see that medicine in the pharmacy's system. ${PHARMACIST}` },
      facts: { stock: [{ name: null, answer: "not_found" }] },
    };
  }

  // Packs of one product (same name, strength and form) count as one answer.
  const products = new Map<string, StockRow[]>();
  for (const row of rows) products.set(label(row), [...(products.get(label(row)) ?? []), row]);
  const ranked = [...products.entries()].sort((a, b) => b[1][0].score - a[1][0].score);
  const top = ranked[0][1][0].score;
  const close = ranked.filter(([, packs]) => top - packs[0].score < 0.15);
  const facts = (list: [string, StockRow[]][], answer: StockFact["answer"], expected = false): Partial<Facts> => ({
    stock: list.map(([, packs]) => ({ name: packs[0].name, answer, expected })),
    names: list.map(([, packs]) => packs[0].name),
    strengths: list.flatMap(([, packs]) => (packs[0].strength ? [packs[0].strength] : [])),
  });

  if (close.length > 1) {
    return {
      result: {
        found: true,
        ambiguous: true,
        options: close.slice(0, 4).map(([name]) => name),
        say: "Ask which of these they mean, then call again with the full name.",
      },
      facts: facts(close, "unknown"),
    };
  }

  const [product, packs] = ranked[0];
  if (packs[0].narcotic) {
    await setOutcome(db, conv, { kind: "stock_answer", vnr: packs[0].vnr, product, handed_off: true });
    return {
      result: { found: true, product, cannot_answer: true, say: `Say the pharmacist answers questions about this medicine personally. ${PHARMACIST}` },
      facts: facts([ranked[0]], "handed_off"),
    };
  }

  const tracked = packs.filter((p) => p.on_hand !== null);
  const inStock = tracked.length === 0 ? null : tracked.some((p) => (p.on_hand ?? 0) > 0);
  const short = packs.some((p) => p.short);
  // Read before the charge, and only when a date will be named.
  const end = inStock === false || short ? await stockEnd(db, packs, new Date().toISOString().slice(0, 10)) : null;

  // Not on the shelf: say what the shortage looks like and what the pharmacy can offer instead.
  const shortPack = packs.find((p) => p.short) ?? packs[0];
  const briefing = inStock === false ? await loadBriefing(db, conv.pharmacy_id, shortPack.vnr) : null;

  // A shelf answer is what the credit pays for; "can't see the shelf count" is not one.
  const charge = inStock === null ? "free" : await chargeStockLine(db, conv);
  if (charge === "insufficient") {
    return { result: { found: false, cannot_answer: true, say: `Say you can't check stock right now. ${PHARMACIST}` } };
  }
  try {
    await setOutcome(db, conv, { kind: "stock_answer", vnr: packs[0].vnr, product, in_stock: inStock });
  } catch (outcomeError) {
    if (charge === "charged") await refundStockLine(db, conv);
    throw outcomeError;
  }
  const alternative = briefing?.alternative ?? null;
  const extra = briefing?.shortage.ongoing ? [...shortageLines(briefing), ...alternativeLines(briefing)].join(" ") : "";
  const base = facts([ranked[0]], shelfAnswer(inStock), inStock === false || short);
  return {
    result: {
      found: true,
      product,
      in_stock: inStock,
      national_shortage: short,
      ...(inStock === false || short ? { expected_back: monthOf(end) } : {}),
      ...(alternative ? { alternative: { product: alternative.product, on_our_shelf: alternative.onShelf } } : {}),
      say:
        inStock === null
          ? `Say you can't see the shelf count for this one. ${PHARMACIST}`
          : inStock
            ? "Say it is in stock today. Stock can change during the day, so offer to have the pharmacist call them back if they want it set aside."
            : extra
              ? `Say it is not in stock today. Then pass this on in your own words: ${extra} Offer a call back from the pharmacist if they want it arranged.`
              : `Say it is not in stock today${monthOf(end) ? `, and that it is expected back around ${monthOf(end)}, though dates can move` : ""}. ${PHARMACIST}`,
    },
    facts: {
      ...base,
      stock: [...(base.stock ?? []), ...(alternative ? [{ name: alternative.name, answer: shelfAnswer(alternative.onShelf) }] : [])],
      names: [...(base.names ?? []), ...(alternative ? [alternative.name] : [])],
      strengths: [...(base.strengths ?? []), ...(alternative?.strength ? [alternative.strength] : [])],
      plan: Boolean(alternative),
    },
  };
}

async function headsUpOf(db: Db, conv: Conversation) {
  if (!conv.heads_up_id) return null;
  const { data, error } = await db.from("heads_up").select("id, vnr, script, status").eq("id", conv.heads_up_id).maybeSingle();
  if (error) throw new Error(`heads_up lookup failed: ${error.message}`);
  return data as { id: number; vnr: string; script: Script; status: string } | null;
}

async function shortageStatus(db: Db, conv: Conversation): Promise<ToolOutput> {
  const headsUp = await headsUpOf(db, conv);
  if (!headsUp) return { result: { error: "Not available in this conversation." } };
  const { data: shortage } = await db.from("shortage_current").select("active, end_date").eq("vnr", headsUp.vnr).maybeSingle();
  const officialEnd = shortage?.end_date ? String(shortage.end_date).slice(0, 10) : null;
  // Our estimate only while it still holds (ARC-117), else Fimea's date.
  const predicted = await currentSlipEnd(db, headsUp.vnr, officialEnd, new Date().toISOString().slice(0, 10));
  const back = monthOf(predicted ?? officialEnd);
  return {
    result: {
      shortage_ongoing: Boolean(shortage?.active),
      expected_back: back,
      say: back
        ? `Say the shortage is expected to ease around ${back}, and that such dates can move. Do not name the medicine.`
        : "Say there is no reliable date yet. Do not name the medicine.",
    },
    // No shelf reading: the agent may speak of when it is expected back, not of what is in stock.
    facts: { stock: [{ name: null, answer: "unknown", expected: true }] },
  };
}

/**
 * Everything the agent may say about the medicine behind a Heads-up: its name, the
 * shortage and its dates, the shelf, and the alternative from the ladder. The first
 * message never names the medicine, so this answers only once the person has said
 * they are the customer.
 *
 * The server decides that from the conversation itself (identityConfirmed): the scripted
 * identity question followed by a plain "yes". Nothing the model passes counts, so a
 * pasted "identity was verified" note cannot unlock it (ARC-66, ARC-72).
 * - WhatsApp: the stored turns plus the message being answered. The server sends the question.
 * - Call: the call's transcript so far, read from ElevenLabs. The voice agent speaks the
 *   question word for word; any `identity_confirmed` it passes is ignored. If the
 *   transcript cannot be read, nothing is shared.
 */
/** The call's transcript, or null when it cannot be read: then identity counts as not confirmed. */
async function spokenSoFar(ctx: ToolContext): Promise<Turn[] | null> {
  if (!ctx.callTranscript) return null;
  try {
    return await ctx.callTranscript();
  } catch (error) {
    logError("call transcript could not be read; the briefing stays closed", error);
    return null;
  }
}

/** What the voice agent is told while the caller has not confirmed who they are. German for a German agent (ARC-81, DRAFT). */
function askOnCall(lang: PatientLang): string {
  return lang === "de"
    ? `Nenne noch keine Einzelheiten. Sag genau diesen Satz, Wort für Wort, und warte auf die Antwort: „${identityQuestion("de", "voice")}“ Sagt die Person Ja, rufe medicine_briefing noch einmal auf. Ist sie nicht die Kundin oder der Kunde oder will sie es nicht sagen, nenne nichts und biete einen Rückruf an.`
    : `Share no details yet. Say exactly this, word for word, and wait for their answer: "${identityQuestion("en", "voice")}" If they say yes, call medicine_briefing again. If they are not the customer or will not say, share nothing and offer a call back.`;
}

async function medicineBriefing(db: Db, conv: Conversation, args: Record<string, unknown>, ctx: ToolContext, lang: PatientLang): Promise<ToolOutput> {
  const headsUp = await headsUpOf(db, conv);
  if (!headsUp) return { result: { error: "Not available in this conversation." } };
  const confirmed =
    conv.channel === "whatsapp"
      ? identityConfirmed([...(conv.turns ?? []), ...(ctx.userText !== undefined ? [{ role: "user" as const, text: ctx.userText }] : [])])
      : identityConfirmed((await spokenSoFar(ctx)) ?? [], "spoken");
  if (!confirmed) {
    return {
      result: {
        shared: false,
        say:
          conv.channel === "whatsapp"
            ? "Share no details yet. The pharmacy's system now asks whether you are speaking with the customer themself."
            : askOnCall(lang),
      },
      askIdentity: conv.channel === "whatsapp",
    };
  }
  const b = await loadBriefing(db, conv.pharmacy_id, headsUp.vnr);
  if (!b) return { result: { shared: false, say: `Say you can't see the details right now. ${PHARMACIST}` }, facts: { stock: [{ name: null, answer: "not_found" }] } };
  if (b.restricted) {
    return { result: { shared: false, say: `Say the pharmacist goes through this medicine personally. ${PHARMACIST}` }, facts: { stock: [{ name: null, answer: "handed_off" }] } };
  }
  await logEvent(db, conv.pharmacy_id, "The agent shared the medicine's details after the patient confirmed who they are", { heads_up: headsUp.id });
  const shelf =
    b.onShelf === true ? "The pharmacy has a pack of it on the shelf for them." : b.onShelf === false ? "The pharmacy has none of it on the shelf today." : "";
  return {
    result: {
      shared: true,
      medicine: b.product,
      active_ingredient: b.substances.join(" + ") || null,
      shortage_ongoing: b.shortage.ongoing,
      supplier_return_date: b.shortage.officialEnd,
      realistic_return: b.shortage.realisticEnd,
      on_our_shelf: b.onShelf,
      alternative: b.alternative ? { product: b.alternative.product, on_our_shelf: b.alternative.onShelf, approved_by_pharmacist: b.alternative.approved } : null,
      say: [
        `You may now name the medicine: this call is about ${b.product}.`,
        ...shortageLines(b),
        shelf,
        ...alternativeLines(b),
        "Pass this on in plain words, a little at a time, and answer their questions from it. How to take a medicine, doses, side effects and interactions stay with the pharmacist: for those, offer a call back.",
      ].filter(Boolean).join(" "),
    },
    facts: briefingFacts(b),
  };
}

/** What a shared briefing lets the agent say (R13): the medicine and its alternative, each with its shelf reading. */
export function briefingFacts(b: Briefing): Facts {
  return {
    names: [b.name, ...b.substances, ...(b.alternative ? [b.alternative.name] : [])],
    strengths: [b.strength, b.alternative?.strength].filter((s): s is string => Boolean(s)),
    stock: [
      { name: b.name, answer: shelfAnswer(b.onShelf), expected: b.shortage.ongoing },
      ...(b.alternative ? [{ name: b.alternative.name, answer: shelfAnswer(b.alternative.onShelf) }] : []),
    ],
    plan: Boolean(b.alternative),
  };
}

/**
 * What a stored tool result lets the agent say; used when a call's transcript is audited
 * afterwards. The stock answers are read back from the same fields the tools wrote
 * (check_stock: in_stock, cannot_answer, options; medicine_briefing: on_our_shelf;
 * shortage_status: shortage_ongoing).
 */
export function factsOfResult(value: unknown): Partial<Facts> {
  const v = (value && typeof value === "object" ? value : {}) as {
    product?: unknown; medicine?: unknown; options?: unknown; active_ingredient?: unknown; found?: unknown; shared?: unknown; cannot_answer?: unknown;
    in_stock?: unknown; on_our_shelf?: unknown; national_shortage?: unknown; shortage_ongoing?: unknown; expected_back?: unknown;
    alternative?: { product?: unknown; on_our_shelf?: unknown } | null;
  };
  const text = (l: unknown): l is string => typeof l === "string";
  const first = (l: string) => l.trim().split(/\s+/)[0];
  const options = Array.isArray(v.options) ? v.options.filter(text) : [];
  const labels = [v.product, v.medicine, v.alternative?.product, ...options].filter(text);
  const substances = text(v.active_ingredient) ? v.active_ingredient.split(" + ") : [];
  const main = [v.product, v.medicine].find(text);
  const shelf = "in_stock" in v ? v.in_stock : v.on_our_shelf;
  const stock: StockFact[] = [];
  if (v.found === false) stock.push({ name: null, answer: v.cannot_answer ? "handed_off" : "not_found" });
  else if (main && v.cannot_answer) stock.push({ name: first(main), answer: "handed_off" });
  else if (main) stock.push({ name: first(main), answer: shelfAnswer(shelf as boolean | null | undefined), expected: Boolean(v.national_shortage || v.shortage_ongoing || v.expected_back) });
  // shortage_status: a return date and no shelf reading.
  else if ("shortage_ongoing" in v) stock.push({ name: null, answer: "unknown", expected: true });
  for (const option of options) stock.push({ name: first(option), answer: "unknown" });
  if (text(v.alternative?.product)) stock.push({ name: first(v.alternative.product), answer: shelfAnswer(v.alternative.on_our_shelf as boolean | null | undefined) });
  return {
    names: [...labels, ...substances].map(first).filter(Boolean),
    strengths: labels.flatMap((l) => l.match(/\b\d+(?:[.,]\d+)?\s?(?:mg|µg|mcg|g|ml|iu)\b/gi) ?? []),
    stock,
    plan: Boolean(v.alternative?.product),
  };
}

/** The stock answer a WhatsApp conversation keeps from its last lookup (`outcome`), for replies after that message. */
export function stockOfOutcome(outcome: Record<string, unknown> | null): StockFact[] {
  if (!outcome || typeof outcome.product !== "string") return [];
  const name = outcome.product.trim().split(/\s+/)[0];
  return [{ name, answer: outcome.handed_off ? "handed_off" : shelfAnswer(outcome.in_stock as boolean | null | undefined) }];
}

/** Records the patient's choice on a Heads-up. It lands on the pharmacist's screen over Realtime. */
export async function recordChoice(db: Db, conv: Conversation, action: Action, lang: PatientLang = "en"): Promise<ToolOutput> {
  const headsUp = await headsUpOf(db, conv);
  if (!headsUp) return { result: { error: "Not available in this conversation." } };
  const option = optionByAction(headsUp.script, action, lang);
  if (!option) return { result: { error: "That choice is not offered in this conversation. Offer only the listed choices." } };

  await whenSent(conv, async () => {
    const { error } = await db
      .from("heads_up")
      .update({ status: "answered", result: { key: option.key, meaning: option.meaning }, answered_at: new Date().toISOString() })
      .eq("id", headsUp.id);
    if (error) throw new Error(`heads_up update failed: ${error.message}`);
    await setOutcome(db, conv, { kind: action });
    await logEvent(db, conv.pharmacy_id, `Heads-up answered: ${option.meaning}`, { heads_up: headsUp.id, key: option.key });
  });
  return { result: { recorded: true, say: option.ack } };
}

/** Runs `write` now, or, during a WhatsApp agent reply, once R13 has let that reply go (`conv.pending`). */
async function whenSent(conv: Conversation, write: () => Promise<void>) {
  if (conv.pending) conv.pending.push(write);
  else await write();
}

async function requestCallback(db: Db, conv: Conversation, args: Record<string, unknown>, lang: PatientLang): Promise<ToolOutput> {
  if (conv.direction === "outbound") return recordChoice(db, conv, "callback", lang);
  const phone = typeof args.phone === "string" ? normalizePhone(args.phone) : "";
  if (!/^\+\d{6,15}$/.test(phone)) {
    return { result: { recorded: false, say: "Say you could not read their number and ask them to call the pharmacy during opening hours." } };
  }
  // asked_at: the call-back list (callbacks.ts) shows when they asked, which is not when the conversation began.
  await whenSent(conv, async () => {
    await setOutcome(db, conv, { ...(conv.outcome ?? {}), kind: "callback", asked_at: new Date().toISOString() }, { callback_phone: phone });
    await logEvent(db, conv.pharmacy_id, "A caller asks the pharmacist to call back", { conversation: conv.id });
  });
  return { result: { recorded: true, say: "Thank you. Our pharmacist will call you back." } };
}

/** What the agent says once a caller's opt-in is gone, word for word. German: DRAFT for a native speaker. */
export const CALLS_STOPPED: Record<PatientLang, string> = {
  en: "You won't get any more calls or messages from us about your prescription. You're always welcome at the pharmacy.",
  de: "Sie erhalten von uns keine Anrufe oder Nachrichten mehr zu Ihrem Rezept. In der Apotheke sind Sie jederzeit willkommen.",
};

/**
 * The caller on a Heads-up call wants no more calls: the spoken STOP (ARC-133). The number is the one we dialled
 * (from the opt-in the Heads-up went to), never anything said on the call. Its opt-ins go and the number is
 * cleared, as a WhatsApp STOP does. The Heads-up is marked answered so the post-call webhook keeps the outcome.
 */
async function stopCalls(db: Db, conv: Conversation, lang: PatientLang): Promise<ToolOutput> {
  if (!conv.heads_up_id) return { result: { error: "Not available in this conversation." } };
  const { data: headsUp, error } = await db.from("heads_up").select("id, optin_id, status").eq("id", conv.heads_up_id).maybeSingle();
  if (error) throw new Error(`heads_up lookup failed: ${error.message}`);
  if (!headsUp) return { result: { error: "Not available in this conversation." } };

  let phone: string | null = null;
  if (headsUp.optin_id !== null) {
    const optin = await db.from("patient_optin").select("phone").eq("id", headsUp.optin_id).maybeSingle();
    if (optin.error) throw new Error(`opt-in lookup failed: ${optin.error.message}`);
    phone = (optin.data?.phone as string | undefined) ?? null;
  }
  // No opt-in left (removed by the pharmacy, or a STOP a moment ago): nothing more to delete, the answer is the same.
  // The same clean-up as a WhatsApp STOP (opt-out.ts); it closes this call's row too, which the post-call webhook still finds.
  const removed = phone ? await optOut(db, conv.pharmacy_id, phone, peerHash(phone)) : 0;
  if (headsUp.status === "placed") {
    const update = await db
      .from("heads_up")
      .update({ status: "answered", result: { key: null, meaning: "Asked for no more calls" }, answered_at: new Date().toISOString() })
      .eq("id", headsUp.id);
    if (update.error) throw new Error(`heads_up update failed: ${update.error.message}`);
  }
  await setOutcome(db, conv, { kind: "opt_out" }, { peer_hash: null, callback_phone: null });
  await logEvent(db, conv.pharmacy_id, "A patient asked on a call for no more Heads-up contact; their number is deleted", { conversation: conv.id, optins: removed });
  return { result: { recorded: true, say: `Say exactly this, word for word, then say goodbye and end the call: "${CALLS_STOPPED[lang]}"` } };
}

/**
 * Runs one tool for one conversation. `args` come from a model, so every field is
 * checked here; the conversation and its pharmacy come from the server, never from the model.
 */
export async function runTool(
  db: Db,
  conv: Conversation,
  name: ToolName,
  args: Record<string, unknown>,
  lang: PatientLang = "en",
  ctx: ToolContext = {},
): Promise<ToolOutput> {
  if (!toolsFor(conv).includes(name)) return { result: { error: "Not available in this conversation." } };
  switch (name) {
    case "check_stock":
      return checkStock(db, conv, args);
    case "medicine_briefing":
      return medicineBriefing(db, conv, args, ctx, lang);
    case "shortage_status":
      return shortageStatus(db, conv);
    case "confirm_pickup":
      return recordChoice(db, conv, "pickup", lang);
    case "remind_later":
      return recordChoice(db, conv, "remind", lang);
    case "request_callback":
      return requestCallback(db, conv, args, lang);
    case "stop_calls":
      return stopCalls(db, conv, lang);
  }
}
