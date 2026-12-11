import type { Metadata } from "next";
import { RulesView } from "@/components/rules-view";
import { serviceOnline } from "@/lib/ch-rules";
import { DICTS, LOCALE } from "@/lib/i18n";
import { getLang, requirePharmacy } from "@/lib/session";

// The Swiss rules question box (ARC-68): a pharmacist asks what the federal rules allow during a shortage and gets
// statements with checked quotes and source links, or "not in my sources". Answered by rag/serve.py through
// app/api/ch/rules; the page only asks whether that service is up, so it can say how to start it.

export async function generateMetadata(): Promise<Metadata> {
  return { title: DICTS[await getLang()].rules.metaTitle };
}

export default async function RulesPage() {
  await requirePharmacy();
  const [lang, online] = await Promise.all([getLang(), serviceOnline(process.env.RAG_SERVICE_URL)]);
  return <RulesView t={DICTS[lang].rules} locale={LOCALE[lang]} online={online} />;
}
