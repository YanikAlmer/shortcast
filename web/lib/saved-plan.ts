// One plan per pharmacy, pack and UTC day: the key createPlan charges under, and the page reads to tell the
// pharmacist, before the click, whether a check is free (a replay of today's plan) or costs a credit (ARC-124).

export const planKey = (pharmacyId: string, vnr: string, day: string) => `plan:${pharmacyId}:${vnr}:${day}`;

/**
 * What the alternatives button does. `free`: today's plan is shown again, no credit. `paid`: a new check, 1 credit
 * (none saved yet, or the saved plan is from an earlier day). `credits`: a new check is needed and no credit is left.
 * `vet`: a veterinary pack, not covered and never charged.
 */
export type PlanOffer = "free" | "paid" | "credits" | "vet";

export function planOffer(o: { human: boolean; savedKey: string | null; pharmacyId: string; vnr: string; today: string; credits: number }): PlanOffer {
  if (!o.human) return "vet";
  if (o.savedKey === planKey(o.pharmacyId, o.vnr, o.today)) return "free";
  return o.credits < 1 ? "credits" : "paid";
}
