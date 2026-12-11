import type { Metadata } from "next";
import { IconClock, IconPackage, IconPhoneIncoming, IconRobot } from "@tabler/icons-react";
import { GlassCard } from "@/components/liquid-glass/glass-card";
import { Painting } from "@/components/scene/painting";
import { SiteChrome } from "@/components/site";
import { LogoMark } from "@/components/ui";
import { COMMS_TEXT, type CommsText } from "@/lib/comms/ui-text";
import { isUuid, orNotFound } from "@/lib/not-found-gate";
import { getLang } from "@/lib/session";
import { adminDb } from "@/lib/supabase/admin";
import { WebCall } from "./web-call";

// The painting's own night ultramarine, as on the landing's cards.
const CALL_GLASS = { dark: { tintColor: "#0a1036" } };

/** The pharmacy's own "call us" page, opened by patients, mostly on a phone: one round button that starts a browser call to its AI front desk. */
export async function generateMetadata(): Promise<Metadata> {
  return { title: COMMS_TEXT[await getLang()].call.title, robots: { index: false } };
}

export default async function CallPage({ params }: PageProps<"/call/[pharmacyId]">) {
  const [t, { pharmacyId }] = await Promise.all([getLang().then((l) => COMMS_TEXT[l].call), params]);
  // Looked up before anything streams, so an unknown pharmacy answers HTTP 404 (lib/not-found-gate.ts).
  const pharmacy = orNotFound(isUuid(pharmacyId) && (await adminDb().from("pharmacy").select("id, name").eq("id", pharmacyId).maybeSingle()).data);
  return (
    <main id="main" className="mx-auto flex w-full max-w-[480px] flex-1 flex-col justify-center gap-5 px-4 py-8">
      <Painting stage="night" />
      <SiteChrome />
      <Pharmacy data={pharmacy} t={t} />
      <p className="glass-deep flex items-start gap-3 rounded-[16px] p-4 text-sm">
        <IconRobot size={20} aria-hidden="true" className="mt-0.5 shrink-0 text-ice" />
        <span>{t.ai}</span>
      </p>
      <div className="relative isolate mx-auto w-fit max-w-full">
        <div aria-hidden="true" className="sky-scrim sky-scrim-sm" />
        <p className="cap on-sky flex items-center justify-center gap-2"><LogoMark size={18} />Shortcast</p>
      </div>
    </main>
  );
}

function Pharmacy({ data, t }: { data: { id: string; name: string }; t: CommsText["call"] }) {
  // What a patient can ask on this line, as the assistant is set up to answer.
  const ask = [
    { Icon: IconPackage, text: t.ask1 },
    { Icon: IconClock, text: t.ask2 },
    { Icon: IconPhoneIncoming, text: t.ask3 },
  ];

  return (
    <GlassCard className="rounded-[24px] p-5 text-center sm:p-7" blur={8} tint={0.74} optics={CALL_GLASS}>
      <p className="cap">{t.title}</p>
      <h1 className="display mt-2 text-[40px] break-words sm:text-[48px]">{data.name}</h1>
      <WebCall pharmacyId={data.id} t={t} />
      <ul className="mt-6 flex flex-col gap-2 border-t border-line pt-5 text-left text-[15px]">
        {ask.map(({ Icon, text }) => (
          <li key={text} className="flex items-center gap-3"><Icon size={18} aria-hidden="true" className="shrink-0 text-ink-2" />{text}</li>
        ))}
      </ul>
    </GlassCard>
  );
}
