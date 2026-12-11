import type { Metadata } from "next";
import { StockupView } from "@/components/stockup-view";
import { localizeStockup } from "@/lib/ch-de";
import { DICTS, LOCALE } from "@/lib/i18n";
import { sql } from "@/lib/sql";
import { getLang, requirePharmacy } from "@/lib/session";
import { loadStockup } from "@/lib/stockup";

// The Swiss stock-up list (early-warning plan, task E6): what to order earlier this week, and why.
// Built weekly by early_warning/stockup.py from BWL's shortage list, BAG's illness data and Swissmedic's register.
// A pharmacy without its own Swiss list sees the demo pharmacy's, labelled as demo data.

export async function generateMetadata(): Promise<Metadata> {
  return { title: DICTS[await getLang()].stockup.metaTitle };
}

export default async function StockupPage() {
  const { pharmacy } = await requirePharmacy();
  const [data, lang] = await Promise.all([loadStockup(sql, pharmacy.id), getLang()]);
  const t = DICTS[lang].stockup;
  if (!data) {
    const [before, after = ""] = t.empty.split("{cmd}");
    return (
      <div className="mx-auto max-w-[760px] py-10">
        <h1 className="display text-[36px]">{t.title}</h1>
        <p className="mt-3 text-ink-2">{before}<code>python -m early_warning.stockup</code>{after}</p>
      </div>
    );
  }
  // German: the reasons and notes stored in English are rendered from their fixed templates (lib/ch-de.ts, ARC-80).
  return <StockupView data={lang === "de" ? localizeStockup(data) : data} t={t} locale={LOCALE[lang]} lang={lang} words={DICTS[lang].grid} />;
}
