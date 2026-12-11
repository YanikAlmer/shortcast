// Turns the forecasts into the shelf's 0–100 risk score and level, so a box can be read at a glance.
// Short now → Critical (80–100, higher when the return date is likely to slip).
// Not short → the 6-week onset probability, mapped onto the same bands Adrien's badges use:
// under 3.5 % Low, 3.5–6 % Watch, 6 % and up High (the base rate is about 2 %).

export type Level = "Critical" | "High" | "Watch" | "Low";

export const LEVELS: { name: Level; min: number; color: string; tint: string }[] = [
  // Colours for text and marks on the dark glass (all pass 4.5:1 there); tints are the pill backgrounds.
  // A level is never shown as colour only: it always comes with its rain bars and its name.
  { name: "Critical", min: 80, color: "var(--c-critical)", tint: "var(--t-critical)" },
  { name: "High", min: 60, color: "var(--c-high)", tint: "var(--t-high)" },
  { name: "Watch", min: 30, color: "var(--c-watch)", tint: "var(--t-watch)" },
  { name: "Low", min: 0, color: "var(--c-low)", tint: "var(--t-low)" },
];

// Piecewise linear: 0 → 0, 3.5 % → 30, 6 % → 60, 12 % and up → 79.
function onsetScore(p: number): number {
  const pts: [number, number][] = [[0, 0], [0.035, 30], [0.06, 60], [0.12, 79]];
  if (p >= 0.12) return 79;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1];
    const [x1, y1] = pts[i];
    if (p <= x1) return Math.round(y0 + ((p - x0) / (x1 - x0)) * (y1 - y0));
  }
  return 79;
}

export function riskScore(r: { shortage_active: boolean | null; onset: number | null; slip: number | null; abstained: boolean | null }): number | null {
  if (r.shortage_active) return 80 + Math.round(20 * (r.slip ?? 0.5));
  if (r.onset == null || r.abstained) return null;
  return onsetScore(r.onset);
}

export function levelOf(score: number | null) {
  if (score == null) return null;
  return LEVELS.find((l) => score >= l.min)!;
}
