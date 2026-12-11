import type { ShelfItem } from "./types";

// What on the shelf needs the pharmacist, sorted the way they would act on it. One place for this, so the
// "Needs you" list, the side bulletin, the greeting and the sky all agree.
// Demand (sell-out forecast) → order more. Slip model → when a short pack really comes back. Onset model → what goes short next.

export type NeedKind = "order" | "late" | "short" | "risk";
export type Need = { kind: NeedKind; r: ShelfItem; urgent: boolean };

export const isLate = (r: ShelfItem) => r.slip != null && r.slip >= 0.5 && !!r.predicted_end;

export function needsOf(items: ShelfItem[]): Need[] {
  const order: Need[] = items
    .filter((r) => r.stock && (r.stock.status === "order now" || r.stock.status === "order this week"))
    .sort((a, b) => a.stock!.orderBy.localeCompare(b.stock!.orderBy))
    .map((r) => ({ kind: "order", r, urgent: r.stock!.status === "order now" }));

  const back = (r: ShelfItem) => (isLate(r) ? r.predicted_end : r.shortage_end) ?? "9999";
  const short: Need[] = items
    .filter((r) => r.shortage_active)
    .sort((a, b) => Number(isLate(b)) - Number(isLate(a)) || back(a).localeCompare(back(b)))
    .map((r) => ({ kind: isLate(r) ? "late" : "short", r, urgent: isLate(r) }));

  // A pack already on the order list shows once: the order is the action.
  const ordering = new Set(order.map((o) => o.r.vnr));
  const risk: Need[] = items
    .filter((r) => !ordering.has(r.vnr) && !r.shortage_active && !r.abstained && r.onset != null && r.onset >= 0.035)
    .sort((a, b) => b.onset! - a.onset!)
    .map((r) => ({ kind: "risk", r, urgent: false }));

  return [...order, ...short, ...risk];
}

export type Weather = { mood: "calm" | "watch" | "storm"; heat: number };

/** The shelf's weather: how much of it needs attention. Drives the sky's ember front and the forecaster's mood. */
export function weatherOf(needs: Need[], watched: number): Weather {
  if (needs.length === 0) return { mood: "calm", heat: 0.14 };
  const share = needs.length / Math.max(watched, 1);
  const pressing = needs.some((n) => n.kind === "order" && n.urgent);
  const stormy = pressing || share >= 0.25;
  return { mood: stormy ? "storm" : "watch", heat: Math.min(0.9, Math.max(0.3, 0.3 + share * 0.8 + (pressing ? 0.12 : 0))) };
}
