// What the public browser call can cost, bounded (ARC-96). `/call/<pharmacy id>` is open to anyone
// with the link, so two things are counted in the database, where a restart or a second server
// process cannot reset them: browser calls started (per caller and per pharmacy), and stock-line
// credits charged (per pharmacy). The numbers are in config.ts.

import type { Lang } from "@/lib/i18n";
import type { Db } from "@/lib/supabase/admin";
import { config, WEB_CALL_LIMITS, WEB_CALLER, webCallerKey } from "./config";

type Limit = { max: number; minutes: number };
export type WebCallLimits = { caller: readonly Limit[]; pharmacy: readonly Limit[] };

const MINUTE = 60_000;
const longest = (limits: WebCallLimits) => Math.max(...[...limits.caller, ...limits.pharmacy].map((l) => l.minutes));

/**
 * The caller's network address, as the limit counts it. Vercel sets `x-real-ip` and overwrites
 * `x-forwarded-for` itself, so neither is the browser's to choose there; behind another proxy the
 * last `x-forwarded-for` entry is the one that proxy added. An IPv6 caller holds a whole /64, so
 * only that prefix counts. Without any header every caller shares one bucket.
 */
export function callerAddress(headers: Headers): string {
  const raw = headers.get("x-real-ip") ?? headers.get("x-forwarded-for")?.split(",").at(-1) ?? "";
  const ip = raw.trim().toLowerCase().replace(/^\[|\](?::\d+)?$/g, "");
  if (!ip) return "unknown";
  const v4 = ip.match(/^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?$/);
  if (v4) return v4[1];
  if (!ip.includes(":")) return ip;
  const [head, tail = ""] = ip.split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const groups = ip.includes("::") ? [...h, ...Array<string>(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t] : h;
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

/** The caller's keys for every UTC day the longest window touches; the last one is today's. */
export function webCallerKeys(address: string, now: Date, limits: WebCallLimits = WEB_CALL_LIMITS): string[] {
  const days = [new Date(now.getTime() - longest(limits) * MINUTE), now].map((d) => d.toISOString().slice(0, 10));
  return [...new Set(days)].map((day) => webCallerKey(address, day));
}

export type WebCallRow = { pharmacy_id: string; peer_hash: string | null; started_at: string; outcome?: { kind?: unknown } | null };
type Who = { pharmacyId: string; callerKeys: string[] };

/** The outcome of a browser call the page reported as never connected (releaseWebCall). */
const NOT_STARTED = "not_started";

/**
 * Seconds until this caller may start a browser call at this pharmacy, 0 when it may start now.
 * `adding` is 1 before the call's own row is written and 0 once `rows` already holds it.
 * A call the page released as never connected counts only toward the longest window (ARC-133): a few
 * failed starts do not lock a presenter out for 10 minutes, and since the page's word cannot be
 * checked, a script that releases every call is still held to the hourly limits.
 */
export function webCallWait(rows: WebCallRow[], who: Who, now: Date, adding: 0 | 1, limits: WebCallLimits = WEB_CALL_LIMITS): number {
  const scopes: [readonly Limit[], (row: WebCallRow) => boolean][] = [
    [limits.caller, (r) => r.peer_hash !== null && who.callerKeys.includes(r.peer_hash)],
    [limits.pharmacy, (r) => r.pharmacy_id === who.pharmacyId],
  ];
  let wait = 0;
  for (const [rules, mine] of scopes) {
    for (const { max, minutes } of rules) {
      const counted = rows.filter((r) => mine(r) && (minutes >= longest(limits) || r.outcome?.kind !== NOT_STARTED));
      const started = counted.map((r) => new Date(r.started_at).getTime()).sort((a, b) => a - b);
      const inWindow = started.filter((t) => t > now.getTime() - minutes * MINUTE);
      const over = inWindow.length + adding - max;
      // The call fits again once the `over` oldest calls have left the window.
      if (over > 0) wait = Math.max(wait, Math.ceil((inWindow[over - 1] + minutes * MINUTE - now.getTime()) / 1000));
    }
  }
  return wait;
}

/** Browser calls of the last hour that count against this caller or this pharmacy. */
async function recentWebCalls(db: Db, who: Who, now: Date, limits: WebCallLimits): Promise<WebCallRow[]> {
  const { data, error } = await db
    .from("conversation")
    .select("pharmacy_id, peer_hash, started_at, outcome")
    .eq("channel", "voice")
    .eq("direction", "inbound")
    .like("peer_hash", `${WEB_CALLER}%`)
    .gte("started_at", new Date(now.getTime() - longest(limits) * MINUTE).toISOString())
    .or(`pharmacy_id.eq.${who.pharmacyId},peer_hash.in.(${who.callerKeys.map((k) => `"${k}"`).join(",")})`)
    .limit(1000);
  if (error) throw new Error(`browser-call count failed: ${error.message}`);
  return (data ?? []) as WebCallRow[];
}

/**
 * Opens the conversation row of one browser call if the limits allow it. Returns its id, or the
 * seconds to wait. The limit is checked before the row is written (a refused request writes
 * nothing) and again after it, counting the row itself: of requests that arrive together, no more
 * than the limit keep their row, whichever server process took them.
 */
export async function openWebCall(
  db: Db,
  pharmacyId: string,
  address: string,
  now: Date = new Date(),
  limits: WebCallLimits = WEB_CALL_LIMITS,
): Promise<{ id: string } | { retryAfter: number }> {
  const who = { pharmacyId, callerKeys: webCallerKeys(address, now, limits) };
  const before = webCallWait(await recentWebCalls(db, who, now, limits), who, now, 1, limits);
  if (before > 0) return { retryAfter: before };

  const conv = await db
    .from("conversation")
    .insert({ pharmacy_id: pharmacyId, channel: "voice", direction: "inbound", peer_hash: who.callerKeys.at(-1) })
    .select("id")
    .single();
  if (conv.error) throw new Error(`conversation insert failed: ${conv.error.message}`);

  const after = webCallWait(await recentWebCalls(db, who, now, limits), who, now, 0, limits);
  if (after > 0) {
    const gone = await db.from("conversation").delete().eq("id", conv.data.id);
    if (gone.error) throw new Error(`conversation delete failed: ${gone.error.message}`);
    return { retryAfter: after };
  }
  return { id: conv.data.id as string };
}

/** Removes the row of a browser call that got no token: no call can follow, so it counts toward nothing. */
export async function dropWebCall(db: Db, id: string): Promise<void> {
  const gone = await db.from("conversation").delete().eq("id", id).eq("channel", "voice").eq("direction", "inbound").is("provider_ref", null);
  if (gone.error) throw new Error(`conversation delete failed: ${gone.error.message}`);
}

/** How long after the start the page may still report a call as never connected. A failed connection fails in seconds. */
const RELEASE_WITHIN_MS = 2 * MINUTE;

/**
 * The page reports that a browser call it started never connected (ARC-133). Only the same caller's own
 * browser call, still open, not yet bound to an ElevenLabs id, and started under two minutes ago. The row is
 * closed, not deleted: it can no longer be bound (voice.ts mayBind), so a call that did start after all gets
 * no tools, and it still counts toward the hourly limits (webCallWait). True when a row was released.
 */
export async function releaseWebCall(db: Db, id: string, address: string, now: Date = new Date()): Promise<boolean> {
  const { data, error } = await db
    .from("conversation")
    .update({ status: "closed", closed_at: now.toISOString(), outcome: { kind: NOT_STARTED } })
    .eq("id", id)
    .eq("channel", "voice")
    .eq("direction", "inbound")
    .eq("status", "open")
    .is("provider_ref", null)
    .is("heads_up_id", null)
    .in("peer_hash", webCallerKeys(address, now))
    .gte("started_at", new Date(now.getTime() - RELEASE_WITHIN_MS).toISOString())
    .select("id");
  if (error) throw new Error(`browser-call release failed: ${error.message}`);
  return (data ?? []).length > 0;
}

/** What the call page shows when a limit is reached. Minutes are written "min", so no language needs a plural. */
const LIMIT_TEXT: Record<Lang, string> = {
  en: "Too many calls were started in a short time. Please try again in about {n} min.",
  fi: "Puheluja on aloitettu liian monta lyhyessä ajassa. Yritä uudelleen noin {n} min kuluttua.",
  sv: "För många samtal har startats på kort tid. Försök igen om cirka {n} min.",
  de: "In kurzer Zeit wurden zu viele Anrufe gestartet. Bitte versuchen Sie es in etwa {n} Min. erneut.",
};

export function webCallLimitText(lang: Lang, retryAfterSeconds: number): string {
  return LIMIT_TEXT[lang].replace("{n}", String(Math.max(1, Math.ceil(retryAfterSeconds / 60))));
}

/** Whether the stock line has reached its hourly or daily cap, from the times of its recent debits. */
export function stockCapReached(debitTimes: string[], now: Date, caps: { hourly: number; daily: number }): boolean {
  const since = (minutes: number) => debitTimes.filter((t) => new Date(t).getTime() > now.getTime() - minutes * MINUTE).length;
  return since(60) >= caps.hourly || since(24 * 60) >= caps.daily;
}

/**
 * May this conversation take a stock-line credit now? No once the pharmacy's cap is reached
 * (config.stockLineHourlyCap, stockLineDailyCap). A conversation that has paid already keeps its
 * lookup: it is charged once. Two calls at the very same moment can both pass at the last free
 * place, so the cap can be overshot by the number of calls running at once, never by more.
 */
export async function stockLineOpen(db: Db, conv: { id: string; pharmacy_id: string }, now: Date = new Date()): Promise<boolean> {
  const { data, error } = await db
    .from("credit_ledger")
    .select("idem_key, created_at")
    .eq("pharmacy_id", conv.pharmacy_id)
    .eq("reason", "stock_inquiry")
    .gte("created_at", new Date(now.getTime() - 24 * 60 * MINUTE).toISOString())
    .limit(1000);
  if (error) throw new Error(`stock-line count failed: ${error.message}`);
  const rows = (data ?? []) as { idem_key: string; created_at: string }[];
  if (rows.some((r) => r.idem_key === `inquiry:${conv.id}`)) return true;
  return !stockCapReached(rows.map((r) => r.created_at), now, { hourly: config.stockLineHourlyCap, daily: config.stockLineDailyCap });
}
