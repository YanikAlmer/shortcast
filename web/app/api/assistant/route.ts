import Anthropic from "@anthropic-ai/sdk";
import { gatedShelf } from "@/components/shelf/items";
import { ask, type Turn } from "@/lib/assistant/agent";
import type { Data, SavedCheck } from "@/lib/assistant/tools";
import { sees } from "@/lib/country";
import { takeBudget } from "@/lib/daily-budget";
import { packDetail, searchPacks } from "@/lib/data";
import { DICTS } from "@/lib/i18n";
import { insights } from "@/lib/insights";
import { logError } from "@/lib/log-error";
import { currentUser, getLang, pharmacyCountry, plan } from "@/lib/session";
import { sql } from "@/lib/sql";

/**
 * The assistant (lib/assistant): body `{ question, history }`, answer `{ text, checked }`. The pharmacy is the one
 * of the signed-in user, and every tool reads only its data. A fetch that is not signed in gets 401 JSON, not the
 * login page. The tools read Finnish tables, so a Swiss pharmacy is turned away.
 */
export async function POST(request: Request) {
  const user = await currentUser();
  if (!user) return Response.json({ error: "Sign in first." }, { status: 401 });
  const [pharmacy] = await sql<{ id: string; city: string | null }[]>`select id, city from pharmacy where owner = ${user.id}`;
  if (!pharmacy) return Response.json({ error: "Set up the pharmacy first." }, { status: 401 });

  const [lang, { country }, access] = await Promise.all([getLang(), pharmacyCountry(pharmacy.id), plan(pharmacy.id)]);
  const t = DICTS[lang].assistant;
  if (!sees(country, "FI")) return Response.json({ error: t.error }, { status: 403 });

  const body = (await request.json().catch(() => null)) as { question?: unknown; history?: unknown } | null;
  const question = typeof body?.question === "string" ? body.question.trim() : "";
  if (!question || question.length > 1000) return Response.json({ error: t.error }, { status: 400 });
  // Only plain user and assistant text from the browser, the last 20 turns, each cut to 4,000 characters.
  const history: Turn[] = (Array.isArray(body?.history) ? body.history : []).flatMap((x: unknown): Turn[] => {
    const o = x as { role?: unknown; text?: unknown };
    return (o?.role === "user" || o?.role === "assistant") && typeof o.text === "string" ? [{ role: o.role, text: o.text.slice(0, 4000) }] : [];
  }).slice(-20);

  if (!(await takeBudget(pharmacy.id, "assistant_question"))) return Response.json({ error: t.limit }, { status: 429 });

  const data: Data = {
    shelf: () => gatedShelf(pharmacy.id),
    search: (q) => searchPacks(q),
    detail: (vnr) => packDetail(vnr),
    savedCheck: async (vnr) => {
      const [row] = await sql<SavedCheck[]>`select ladder, created_at from action_plan where pharmacy_id = ${pharmacy.id} and vnr = ${vnr}
        order by created_at desc limit 1`;
      return row ?? null;
    },
    finland: async () => (access.paid ? (await insights(pharmacy.id, true)).top : null),
  };
  try {
    const answer = await ask({ history, question, ctx: { lang, access, today: new Date().toISOString().slice(0, 10) } }, { data });
    if (answer.checked) return Response.json(answer);
    return Response.json({ text: answer.text ? `${t.unchecked}\n${answer.text}` : t.nothing, checked: false });
  } catch (error) {
    if (error instanceof Anthropic.RateLimitError) return Response.json({ error: t.error }, { status: 503 });
    logError("assistant failed", error);
    return Response.json({ error: t.error }, { status: 502 });
  }
}
