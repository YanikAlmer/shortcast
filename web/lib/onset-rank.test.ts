import { describe, expect, it } from "vitest";
import { onsetPairs } from "./onset-rank";

describe("onsetPairs", () => {
  it("uses the run's one test date when there is no headline (run 17)", () => {
    expect(onsetPairs({ auc: 0.755, auc_baseline: 0.661 })).toEqual({ ours: 76, rule: 66, dates: null });
  });
  it("picks up the seed-averaged headline by itself once a run has it", () => {
    expect(onsetPairs({ auc: 0.755, auc_baseline: 0.661, headline: { auc_model: 0.711, auc_rule: 0.66, n_dates: 13 } }))
      .toEqual({ ours: 71, rule: 66, dates: 13 });
  });
  it("falls back when the headline is incomplete, and gives null without numbers", () => {
    expect(onsetPairs({ auc: 0.7, auc_baseline: 0.6, headline: { auc_model: 0.71 } })).toEqual({ ours: 70, rule: 60, dates: null });
    expect(onsetPairs({})).toBeNull();
    expect(onsetPairs(undefined)).toBeNull();
  });
});
