import Link from "next/link";
import { IconCoins } from "@tabler/icons-react";
import { createPlan } from "@/app/actions";
import { SubmitButton } from "@/components/pending-button";
import { needCreditsHref } from "@/lib/access";
import { fill, type Dict } from "@/lib/i18n";
import type { PlanOffer } from "@/lib/saved-plan";

// The alternatives check and its price side by side: the pharmacist reads what the click costs before making it,
// with or without credits left (ARC-124). "Free" is said only when createPlan will replay today's plan.
export function PlanButton({ offer, saved, vnr, credits, m, getCredits }: {
  offer: PlanOffer; saved: boolean; vnr: string; credits: number; m: Dict["w"]["med"]; getCredits: string;
}) {
  if (offer === "vet") return null;
  const label = offer === "free" ? m.rerun : saved ? m.rerunPaid : m.run;
  return (
    <div>
      {offer === "credits" ? (
        <Link href={needCreditsHref({ vnr })} className="btn btn-wrap"><IconCoins size={17} aria-hidden="true" />{getCredits}</Link>
      ) : (
        <form action={createPlan}>
          <input type="hidden" name="vnr" value={vnr} />
          <SubmitButton variant={saved ? "ghost" : "primary"} size={saved ? "sm" : undefined} className="btn-wrap">{label}</SubmitButton>
        </form>
      )}
      <p className="mt-2 flex items-start gap-1.5 text-[13px] text-ink-2">
        <IconCoins size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-ice" />
        <span>{offer === "free" ? m.freeToday : offer === "credits" ? m.needCredits : fill(m.cost, { n: credits })}</span>
      </p>
    </div>
  );
}
