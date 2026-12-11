// The illness wave card (components/surge.tsx Wave) rendered to HTML: its numbers come from the run it shows.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IllnessRow } from "./data";
import { DICTS } from "./i18n";

vi.mock("@/app/actions", () => ({ explainPack: async () => {} }));
const { Wave } = await import("@/components/surge");

const end = new Date("2026-12-13T00:00:00Z");
const row = (pathogen: IllnessRow["pathogen"], predicted: number, used: number, alert: boolean, backtest: IllnessRow["backtest"]): IllnessRow => ({
  region: "FI", pathogen, validated: true, last_complete_week: new Date("2026-11-23T00:00:00Z"), forecast_start: new Date("2026-11-30T00:00:00Z"),
  forecast_end: end, cases_last_2w: 100, cases_prev_2w: 80, predicted_ratio: predicted, ratio_used: used, surge_alert: alert,
  summary: "", source_url: "https://sampo.thl.fi/", quote: "", fetched_at: new Date("2026-12-08T10:50:00Z"), backtest,
});
// Surge run 19 as stored: COVID caught 9 of 19 surges in its walk-forward, RSV predicted ×1.4 but used ×1.0.
const RUN19 = [
  row("flu", 2.08, 2.08, true, { caught: 51, surge_events: 61 }),
  row("covid", 1.36, 1.36, true, { caught: 9, surge_events: 19 }),
  row("rsv", 1.4, 1, false, { caught: 34, surge_events: 46 }),
];

const html = (national: IllnessRow[], lang: keyof typeof DICTS = "en") => renderToStaticMarkup(createElement(Wave, {
  national, county: [], t: DICTS[lang].w.order, pathogens: DICTS[lang].pathogen, date: (d: Date | string) => new Date(d).toISOString().slice(0, 10),
})).replaceAll("<!-- -->", "");

describe("Wave", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-09T09:00:00Z")); });
  afterEach(() => vi.useRealTimers());

  it("prints the COVID count stored with the run, in every language", () => {
    expect(html(RUN19)).toContain("caught 9 of 19 past surges");
    expect(html(RUN19)).not.toContain("9 of 18");
    expect(html(RUN19, "fi")).toContain("tunnisti 9 aiemmasta 19 noususta");
    expect(html(RUN19, "sv")).toContain("fångade 9 av 19 tidigare toppar");
    expect(html(RUN19, "de")).toContain("erkannte 9 von 19 früheren Anstiegen");
  });

  it("leaves the COVID sentence out when the run stored no backtest", () => {
    expect(html([RUN19[0], { ...RUN19[1], backtest: null }])).not.toContain("past surges");
  });

  it("shows the RSV ratio that is used, with the prediction only as the reason", () => {
    const out = html(RUN19);
    expect(out).toContain("×1.00");
    expect(out).toContain("The model predicted ×1.40. Fewer than 50 cases, so no change to stock");
    expect(out).not.toMatch(/>×1\.40</);
    expect(out).toMatch(/>×2\.08</);
    expect(out.match(/The model predicted/g)).toHaveLength(1);
  });

  it("shows no multiplier and says the forecast is old once its window has ended", () => {
    vi.setSystemTime(new Date("2026-12-14T09:00:00Z"));
    const out = html(RUN19);
    expect(out).toContain("This forecast ran until 2026-12-13 and is out of date.");
    expect(out).not.toContain("×2.08");
    expect(out).not.toContain("past surges");
  });
});
