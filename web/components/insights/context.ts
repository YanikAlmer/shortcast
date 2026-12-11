import "server-only";
import { insights } from "@/lib/insights";
import { DICTS, fill, LOCALE } from "@/lib/i18n";
import { getLang, plan, requirePharmacy } from "@/lib/session";
import type { OutlookWords } from "./outlook-chart";

/** What every design page starts from: the gated data, the words in the pharmacist's language and the formatters. */
export async function insightsPage() {
  const { pharmacy } = await requirePharmacy();
  const [p, lang] = await Promise.all([plan(pharmacy.id), getLang()]);
  const data = await insights(pharmacy.id, p.paid);
  const d = DICTS[lang], t = d.ins, locale = LOCALE[lang];
  const nf = (n: number | null | undefined, digits = 0) =>
    n == null ? "–" : n.toLocaleString(locale, { maximumFractionDigits: digits, minimumFractionDigits: digits });
  const pc = (p: number | null | undefined) => (p == null ? "–" : `${Math.round(p * 100)} %`.replace(" ", lang === "en" ? "" : " "));
  const thisYear = new Date().getUTCFullYear();
  const date = (s: string | null | undefined, o: Intl.DateTimeFormatOptions = {}) => {
    if (!s) return "";
    const x = new Date(s);
    return x.toLocaleDateString(locale, { day: "numeric", month: "short", timeZone: "UTC", ...(x.getUTCFullYear() === thisYear ? {} : { year: "numeric" }), ...o });
  };
  const outlookWords: OutlookWords = {
    fimea: t.outlook.fimea, ours: t.outlook.ours, band: t.outlook.band, now: t.outlook.now, wk: t.outlook.wk, caption: t.outlook.how,
  };
  const level = (name: string) => d.level[name as keyof typeof d.level] ?? name;
  return { pharmacy, plan: p, lang, d, t, locale, data, nf, pc, date, outlookWords, level, fill };
}
export type InsightsPage = Awaited<ReturnType<typeof insightsPage>>;
