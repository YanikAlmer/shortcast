import Link from "next/link";
import { Pilvi } from "@/components/mascot";
import { Painting } from "@/components/scene/painting";
import { Logo } from "@/components/ui";
import { DICTS } from "@/lib/i18n";
import { getLang } from "@/lib/session";

export default async function NotFound() {
  const t = DICTS[await getLang()].site;
  return (
    <main id="main" className="mx-auto flex w-full max-w-[440px] flex-1 flex-col justify-center px-4 py-10">
      <Painting stage="front" />
      <div className="mb-5"><Logo /></div>
      <div className="panel relative p-6 sm:p-7">
        <div className="absolute -top-9 right-5"><Pilvi size={76} /></div>
        <h1 className="display text-[72px]">404</h1>
        <p className="mt-2 text-ink-2">{t.notFound}</p>
        <Link href="/" className="btn mt-5">{t.home}</Link>
      </div>
    </main>
  );
}
