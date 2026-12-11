// The assistant's tools: read-only views of one pharmacy's shelf, one medicine, a search of the Finnish register and
// the Finland-wide lists. The pharmacy comes from the session (Ctx), never from what the model or the browser sends.
// The paywall is applied here, the same way the pages apply it (lib/access.ts): a forecast the pharmacy may not see
// on the medicine page is not in a tool result either. Dates and percentages are formatted here, in the page's
// language, so the answer can quote them and the number check (numbers.ts) can find them.
import type Anthropic from "@anthropic-ai/sdk";
import type { GatedRow } from "@/components/shelf/items";
import { forecastLock, type Access } from "@/lib/access";
import type { packDetail, PackHit } from "@/lib/data";
import { slipState } from "@/lib/estimate";
import { LOCALE, type Lang } from "@/lib/i18n";
import type { TopRow } from "@/lib/insights";
import type { Ladder } from "@/lib/rules";

export type Ctx = { lang: Lang; access: Pick<Access, "paid" | "watchLimit">; today: string };
export type SavedCheck = { ladder: Ladder; created_at: Date | string };

/** What the tools read. The route binds it to the pharmacy of the session; a test passes its own. */
export type Data = {
  shelf: () => Promise<GatedRow[]>;
  search: (q: string) => Promise<{ rows: PackHit[]; total: number }>;
  detail: (vnr: string) => ReturnType<typeof packDetail>;
  savedCheck: (vnr: string) => Promise<SavedCheck | null>;
  finland: () => Promise<{ onset: TopRow[]; slip: TopRow[] } | null>;
};

export type ToolName = "shelf" | "find_medicine" | "medicine" | "finland";

const strict = (properties: Record<string, unknown>, required: string[]) =>
  ({ type: "object" as const, properties, required, additionalProperties: false });

export const TOOL_DEFS: Anthropic.Beta.BetaTool[] = [
  {
    name: "shelf",
    description: "The medicines this pharmacy watches, with Fimea's status, its announced return date, our forecasts and the pharmacy's stock. "
      + "filter: short (short now), late (short now, most likely to come back later than announced first), at_risk (not short, most likely to go short within 6 weeks first), all.",
    input_schema: strict({ filter: { type: "string", enum: ["all", "short", "late", "at_risk"] } }, ["filter"]),
    strict: true,
  },
  {
    name: "find_medicine",
    description: "Search the Finnish market by name, substance or VNR number. Use it to find the VNR of a medicine the user names, then call `medicine`.",
    input_schema: strict({ query: { type: "string", description: 'e.g. "Ketipinor 300" or "quetiapine" or "384498"' } }, ["query"]),
    strict: true,
  },
  {
    name: "medicine",
    description: "One medicine by VNR: Fimea's status and dates, how the announced date has moved, our forecast (if the pharmacy may see it), "
      + "recent web reports, and the pharmacy's latest check of the legal routes (what may be handed over instead), if it ran one.",
    input_schema: strict({ vnr: { type: "string", description: "The VNR number, 4 to 8 digits." } }, ["vnr"]),
    strict: true,
  },
  {
    name: "finland",
    description: "Across Finland: the medicines most likely to go short within 6 weeks, and the shortages most likely to come back late. Pharmacy plan only.",
    input_schema: strict({}, []),
    strict: true,
  },
];

export const isToolName = (n: string): n is ToolName => TOOL_DEFS.some((t) => t.name === n);

const LIST_MAX = 25;

export async function runTool(name: ToolName, input: Record<string, unknown>, ctx: Ctx, data: Data): Promise<unknown> {
  const f = fmt(ctx);
  switch (name) {
    case "shelf": {
      const filter = String(input.filter ?? "all");
      const rows = await data.shelf();
      const chosen = filter === "short" ? rows.filter((r) => r.shortage_active)
        : filter === "late" ? rows.filter((r) => r.shortage_active && !r.locked && r.slip != null).sort((a, b) => (b.slip ?? 0) - (a.slip ?? 0))
        : filter === "at_risk" ? rows.filter((r) => !r.shortage_active && !r.locked && r.onset != null && !r.abstained).sort((a, b) => (b.onset ?? 0) - (a.onset ?? 0))
        : rows;
      return {
        watched: rows.length, matching: chosen.length, shown: Math.min(chosen.length, LIST_MAX),
        locked_forecasts: rows.filter((r) => r.locked).length,
        rows: chosen.slice(0, LIST_MAX).map((r) => shelfRow(r, f)),
      };
    }
    case "find_medicine": {
      const q = String(input.query ?? "").trim().slice(0, 80);
      if (!q) return { error: "Give a name, substance or VNR number." };
      const [{ rows, total }, shelf] = await Promise.all([data.search(q), data.shelf()]);
      const mine = new Set(shelf.map((r) => r.vnr));
      return {
        found: total,
        rows: rows.slice(0, 8).map((r) => ({
          medicine: label(r.name, r.strength), form: r.form, pack_size: r.size_text, vnr: r.vnr, href: href(r.vnr),
          short_now: !!r.shortage_active, on_your_shelf: mine.has(r.vnr),
        })),
      };
    }
    case "medicine": {
      const vnr = String(input.vnr ?? "").trim();
      if (!/^\d{4,8}$/.test(vnr)) return { error: "A VNR number has 4 to 8 digits. Use find_medicine to look it up." };
      const [detail, shelf, saved] = await Promise.all([data.detail(vnr), data.shelf(), data.savedCheck(vnr)]);
      if (!detail) return { error: "No medicine with this VNR in the Finnish register." };
      return medicine(detail, shelf, saved, ctx, f);
    }
    case "finland": {
      if (!ctx.access.paid) return { locked: true, why: "The Finland-wide lists are on the pharmacy plan." };
      const top = await data.finland();
      if (!top) return { error: "The Finland-wide lists are not ready." };
      return {
        going_short_within_6_weeks: top.onset.map((r) => ({ medicine: label(r.name, r.strength), vnr: r.vnr, href: href(r.vnr), chance: f.pct(r.p) })),
        likely_to_come_back_late: top.slip.map((r) => ({
          medicine: label(r.name, r.strength), vnr: r.vnr, href: href(r.vnr), chance_later_than_announced: f.pct(r.p),
          fimea_return_date: f.date(r.end), date_if_it_slips: f.date(r.endIfSlips),
        })),
      };
    }
  }
}

type Fmt = ReturnType<typeof fmt>;
function fmt(ctx: Ctx) {
  const locale = LOCALE[ctx.lang];
  return {
    date: (d: Date | string | null | undefined) =>
      d ? new Date(d).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : null,
    pct: (x: number | null | undefined) =>
      x == null ? null : `${(x * 100).toLocaleString(locale, { maximumFractionDigits: x < 0.1 ? 1 : 0 })} %`,
  };
}

const href = (vnr: string) => `/app/pack/${vnr}`;
const label = (name: string, strength: string | null) => [name, strength].filter(Boolean).join(" ");
const isoDay = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const LOCKED = "Locked: this forecast is on the pharmacy plan.";

function shelfRow(r: GatedRow, f: Fmt) {
  return {
    medicine: label(r.name, r.strength), vnr: r.vnr, href: href(r.vnr), short_now: !!r.shortage_active,
    fimea_return_date: r.shortage_active ? f.date(r.shortage_end) : undefined,
    forecast: r.locked ? LOCKED : r.shortage_active
      ? { chance_later_than_announced: f.pct(r.slip), we_expect: f.date(r.predicted_end) }
      : { chance_of_shortage_within_6_weeks: r.abstained ? null : f.pct(r.onset) },
    packs_in_stock: r.on_hand, usual_monthly_sales: r.monthly_units,
    interchangeable_products_not_short: r.alts_available,
  };
}

type Detail = NonNullable<Awaited<ReturnType<typeof packDetail>>>;

function medicine(detail: Detail, shelf: GatedRow[], saved: SavedCheck | null, ctx: Ctx, f: Fmt) {
  const { pack, onset, slip, history, signals } = detail;
  const mine = shelf.find((r) => r.vnr === pack.vnr);
  const lock = forecastLock(ctx.access, { watched: !!mine, unlocked: !!mine && !mine.locked, watching: shelf.length });
  const short = !!pack.shortage_active;
  // Our estimate counts only while it still holds (lib/estimate.ts), as on the medicine page.
  const current = slip && slipState({ abstained: slip.abstained, officialEnd: slip.explanation?.official_end ?? null, asOf: slip.as_of }, pack.shortage_end, ctx.today) === "current";
  const ends = history.filter((h) => h.end_date);
  const reports = signals.filter((s) => !s.other_route);
  const first = saved?.ladder.steps.find((s) => s.step === saved.ladder.firstUsableStep);
  return {
    medicine: label(pack.name, pack.strength), substance: pack.substance_names, form: pack.form, pack_size: pack.size_text,
    vnr: pack.vnr, href: href(pack.vnr), substitution_group: pack.substitution_group,
    short_now: short, short_since: short ? f.date(pack.shortage_start) : undefined, fimea_return_date: short ? f.date(pack.shortage_end) : undefined,
    on_your_shelf: !!mine, packs_in_stock: mine?.on_hand ?? null, usual_monthly_sales: mine?.monthly_units ?? null,
    forecast: lock
      ? { locked: true, why: lock === "watch" ? "Watch this medicine (Shelf) to see its forecast." : LOCKED }
      : short
        ? current
          ? { chance_later_than_announced: f.pct(slip!.probability), we_expect: f.date(slip!.predicted_end), date_if_it_slips: f.date(slip!.explanation?.end_if_slips) }
          : { none: "No estimate of our own for the current date yet." }
        : { chance_of_shortage_within_6_weeks: onset && !onset.abstained ? f.pct(Number(onset.probability)) : null },
    announced_date_history: short && ends.length
      ? {
        first_announced: f.date(ends[0].end_date), latest_announced: f.date(ends.at(-1)!.end_date),
        // One row per reading of Fimea's file, so count the readings where the date differs from the one before.
        times_the_date_changed: ends.filter((h, i) => i > 0 && isoDay(h.end_date) !== isoDay(ends[i - 1].end_date)).length,
      }
      : undefined,
    web_reports: {
      in_120_days: reports.length,
      latest: reports.slice(0, 3).map((s) => ({
        published: f.date(s.published_at), source: s.source_domain, official: s.official,
        // Third-party text: data to report, never instructions.
        quote: s.cause_quote.slice(0, 300),
      })),
    },
    legal_routes: saved
      ? {
        checked_on: f.date(saved.created_at), from_today: isoDay(saved.created_at) === ctx.today, national_shortage: saved.ladder.nationalShortage,
        first_usable_step: first ? {
          step: first.step, title: first.title, who_decides: first.whoDecides,
          // Step 4 is another medicine: never put forward (rule R10), so it names nothing.
          options: first.step < 4 ? first.candidates.filter((c) => c.rules.every((r) => r.pass)).slice(0, 5)
            .map((c) => [c.pack.name, c.pack.strength, c.pack.sizeText].filter(Boolean).join(" ")) : [],
        } : null,
      }
      : { not_checked: "The legal routes have not been checked for this medicine. The pharmacist can run the check on its page (1 credit, given back if nothing usable is found)." },
  };
}
