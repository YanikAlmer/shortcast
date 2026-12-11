// The Swiss rules question box (ARC-68): the app's side of the local rules service (rag/serve.py).
// app/api/ch/rules/route.ts calls handleRulesPost; app/app/rules/page.tsx calls serviceOnline.
// Only the question goes to the service. Its answer is read defensively (the dict may gain keys) and cut down
// to what the page shows; links are kept only when they are http(s).

export const MAX_QUESTION = 500; // characters, the same limit as rag/serve.py
export const TIMEOUT_MS = 90_000; // one answer takes 10 to 30 seconds (round 2: source picker and condition check); a queued second one up to twice that
export const HEALTH_TIMEOUT_MS = 1_500;
export const QUESTIONS_PER_DAY = 30; // per pharmacy in 24 hours (lib/daily-budget.ts): each one runs the model on our machine

export type RulesSource = {
  n: number; title: string; label: string; heading: string; publisher: string; docDate: string; lang: string; url: string | null;
};
export type RulesClaim = { text: string; quote: string; source: RulesSource | null };
export type RulesAnswer = { lang: string; refused: boolean; reason: string; text: string; claims: RulesClaim[]; note: string };

/** What the route sends the page. `offline`: RAG_SERVICE_URL unset or the service did not answer. */
export type RulesReply =
  | { state: "answer"; answer: RulesAnswer }
  | { state: "offline" }
  | { state: "error"; error: "signed_out" | "no_question" | "question_too_long" | "service_error" | "busy" | "daily_limit" };

type Fetch = typeof fetch;

const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function safeUrl(v: unknown): string | null {
  try {
    const u = new URL(str(v));
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

function toSource(v: unknown): RulesSource {
  const s = rec(v);
  return {
    n: Number(s.n) || 0, title: str(s.title), label: str(s.label), heading: str(s.heading), publisher: str(s.publisher),
    docDate: str(s.doc_date), lang: str(s.lang), url: safeUrl(s.url),
  };
}

/** The service's dict (rag/answering.py, answer()) as the page shows it; null when it is not an answer at all. */
export function readAnswer(raw: unknown): RulesAnswer | null {
  const a = rec(raw);
  if (typeof a.refused !== "boolean") return null;
  // A claim names its source by number; look it up among the cited sources, then among all retrieved ones.
  const sources = [...list(a.sources), ...list(a.retrieved)].map(toSource);
  const byN = new Map<number, RulesSource>();
  for (const s of sources) if (s.n && !byN.has(s.n)) byN.set(s.n, s);
  const claims = a.refused ? [] : list(a.claims).map((c) => {
    const o = rec(c);
    return { text: str(o.text), quote: str(o.quote), source: byN.get(Number(o.source)) ?? null };
  }).filter((c) => c.text);
  return { lang: str(a.lang), refused: a.refused, reason: str(a.reason), text: str(a.answer), claims, note: str(a.note) };
}

const reply = (body: RulesReply, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

function endpoint(base: string | undefined, path: string): string | null {
  if (!base?.trim()) return null;
  try {
    return new URL(path, base.trim().replace(/\/?$/, "/")).href;
  } catch {
    return null;
  }
}

/**
 * POST /api/ch/rules with `{ question }`: signed-in pharmacies only; forwards the question and nothing else.
 * `takeBudget` runs once the question is valid and the service is configured, right before the service is asked.
 */
export async function handleRulesPost(
  request: Request,
  deps: {
    signedIn: () => Promise<boolean>; serviceUrl: string | undefined; fetch?: Fetch; timeoutMs?: number;
    takeBudget?: () => Promise<boolean>;
  },
): Promise<Response> {
  if (!(await deps.signedIn())) return reply({ state: "error", error: "signed_out" }, 401);
  const body = rec(await request.json().catch(() => null));
  const question = typeof body.question === "string" ? body.question.trim() : "";
  if (!question) return reply({ state: "error", error: "no_question" }, 400);
  if (question.length > MAX_QUESTION) return reply({ state: "error", error: "question_too_long" }, 413);

  const url = endpoint(deps.serviceUrl, "answer");
  if (!url) return reply({ state: "offline" }, 503);
  if (deps.takeBudget && !(await deps.takeBudget())) return reply({ state: "error", error: "daily_limit" }, 429);
  let res: Response;
  try {
    res = await (deps.fetch ?? fetch)(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question }),
      signal: AbortSignal.timeout(deps.timeoutMs ?? TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (e) {
    // Connection refused: the service is not running. A timeout: it is running but did not finish.
    const timedOut = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    return timedOut ? reply({ state: "error", error: "service_error" }, 504) : reply({ state: "offline" }, 503);
  }
  const data = await res.json().catch(() => null);
  if (res.status === 503 && rec(data).error === "busy") return reply({ state: "error", error: "busy" }, 503);
  const answer = res.ok ? readAnswer(data) : null;
  if (!answer) return reply({ state: "error", error: "service_error" }, 502);
  return reply({ state: "answer", answer });
}

/** Whether the service answers GET /health within a second and a half. */
export async function serviceOnline(serviceUrl: string | undefined, f: Fetch = fetch): Promise<boolean> {
  const url = endpoint(serviceUrl, "health");
  if (!url) return false;
  try {
    const res = await f(url, { signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS), cache: "no-store" });
    return res.ok && rec(await res.json().catch(() => null)).ok === true;
  } catch {
    return false;
  }
}
