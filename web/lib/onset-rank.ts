// The onset ranking in plain words for the landing page (ARC-91). AUC is the share of (went short, stayed fine) pack
// pairs that a ranking orders correctly, so "about 75 of 100 pairs" is the same number without the jargon.
// Prefers the seed-averaged headline over many test dates (pipeline/onset_headline.py, metrics.headline) and falls back
// to the run's single test date. Nothing is typed in: every figure comes from the stored run.

type OnsetMetrics = {
  auc?: number | null; auc_baseline?: number | null;
  headline?: { auc_model?: number | null; auc_rule?: number | null; n_dates?: number | null } | null;
};

export type OnsetPairs = { ours: number; rule: number; dates: number | null };

const ok = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** Correctly ordered pairs out of 100, ours and the rule of thumb's; null when the run lacks the numbers. */
export function onsetPairs(m: OnsetMetrics | null | undefined): OnsetPairs | null {
  const h = m?.headline;
  if (h && ok(h.auc_model) && ok(h.auc_rule)) return { ours: Math.round(h.auc_model * 100), rule: Math.round(h.auc_rule * 100), dates: ok(h.n_dates) ? h.n_dates : null };
  if (m && ok(m.auc) && ok(m.auc_baseline)) return { ours: Math.round(m.auc * 100), rule: Math.round(m.auc_baseline * 100), dates: null };
  return null;
}
