// One watched medicine with everything the workspace shows about it, in a shape client components can take.
export type ShelfItem = {
  vnr: string; name: string; strength: string | null; form: string | null; size_text: string | null;
  substance_names: string | null; shortage_active: boolean | null; shortage_end: string | null;
  onset: number | null; abstained: boolean | null; slip: number | null; predicted_end: string | null;
  signals: number; alts: number; alts_available: number; alts_mine: number;
  // Stock read from the pharmacy and the illness-wave sell-out forecast (null until stock and monthly sales are known).
  onHand: number | null;
  // The paywall (lib/access.ts): forecasts hidden because the medicine is over the free limit; sell-out dates hidden
  // because they come with the plan (true only when there is stock to work them out from).
  locked: boolean; sellOutLocked: boolean;
  stock: {
    coverDays: number; selloutDate: string; orderBy: string; suggestedQty: number; uplift: number;
    status: "order now" | "order this week" | "ok" | "short at supplier";
  } | null;
};
