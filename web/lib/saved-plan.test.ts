// The alternatives button on the pack page (ARC-124): "free" only for a plan of today, otherwise the price is shown
// before the click, also without credits; a veterinary pack gets no button.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DICTS, fill, type Lang } from "./i18n";
import { planKey, planOffer, type PlanOffer } from "./saved-plan";

vi.mock("@/app/actions", () => ({ createPlan: async () => {} }));
const { PlanButton } = await import("@/app/app/pack/[vnr]/plan-button");

const PH = "11111111-2222-3333-4444-555555555555", VNR = "384498", TODAY = "2026-12-09";
const offer = (o: { savedKey?: string | null; credits?: number; human?: boolean }) =>
  planOffer({ human: o.human ?? true, savedKey: o.savedKey ?? null, pharmacyId: PH, vnr: VNR, today: TODAY, credits: o.credits ?? 3 });

const html = (o: PlanOffer, saved: boolean, lang: Lang = "en", credits = 3) => renderToStaticMarkup(createElement(PlanButton, {
  offer: o, saved, vnr: VNR, credits, m: DICTS[lang].w.med, getCredits: DICTS[lang].ui.getCredits,
})).replaceAll("<!-- -->", "").replaceAll("&#x27;", "'");

describe("planOffer", () => {
  it("is free only for a plan of today for this pharmacy and pack", () => {
    expect(planKey(PH, VNR, TODAY)).toBe(`plan:${PH}:${VNR}:${TODAY}`);
    expect(offer({ savedKey: planKey(PH, VNR, TODAY) })).toBe("free");
    expect(offer({ savedKey: planKey(PH, VNR, "2026-12-08") })).toBe("paid");
    expect(offer({ savedKey: planKey(PH, "123456", TODAY) })).toBe("paid");
    expect(offer({ savedKey: null })).toBe("paid");
  });

  it("asks for credits when a new check is needed and none is left, but a plan of today stays free", () => {
    expect(offer({ savedKey: planKey(PH, VNR, "2026-12-08"), credits: 0 })).toBe("credits");
    expect(offer({ savedKey: null, credits: 0 })).toBe("credits");
    expect(offer({ savedKey: planKey(PH, VNR, TODAY), credits: 0 })).toBe("free");
  });

  it("is vet for a veterinary pack, whatever is saved and whatever the balance", () => {
    expect(offer({ human: false, savedKey: planKey(PH, VNR, TODAY) })).toBe("vet");
    expect(offer({ human: false, credits: 0 })).toBe("vet");
  });
});

describe.each(["en", "fi", "sv", "de"] as Lang[])("PlanButton (%s)", (lang) => {
  const m = DICTS[lang].w.med;

  it("a plan of today: the free rerun, and says no credit is taken", () => {
    const h = html(offer({ savedKey: planKey(PH, VNR, TODAY) }), true, lang);
    expect(h).toContain(m.rerun);
    expect(h).toContain(m.freeToday);
    expect(h).not.toContain(fill(m.cost, { n: 3 }));
  });

  it("a plan of yesterday: never says free, names the 1-credit cost next to the button", () => {
    const h = html(offer({ savedKey: planKey(PH, VNR, "2026-12-08") }), true, lang);
    expect(h).toContain(m.rerunPaid);
    expect(h).toContain(fill(m.cost, { n: 3 }));
    expect(h).not.toContain(m.rerun);
    expect(h).not.toContain(m.freeToday);
    expect(h).toContain('name="vnr" value="384498"');
  });

  it("a plan of yesterday and no credits: a link to buy credits and the reason, no button that charges", () => {
    const h = html(offer({ savedKey: planKey(PH, VNR, "2026-12-08"), credits: 0 }), true, lang, 0);
    expect(h).toContain(m.needCredits);
    expect(h).toContain('href="/app/billing?need=credits&amp;vnr=384498"');
    expect(h).not.toContain("<form");
    expect(h).not.toContain(m.rerun);
  });

  it("no plan yet: the first check with its cost", () => {
    const h = html(offer({}), false, lang);
    expect(h).toContain(m.run);
    expect(h).toContain(fill(m.cost, { n: 3 }));
  });

  it("a veterinary pack: nothing to click", () => {
    expect(html(offer({ human: false }), false, lang)).toBe("");
  });

  it("has the new texts filled in, with no dash used as punctuation", () => {
    for (const k of ["rerunPaid", "freeToday", "planToday", "planStale", "vetTitle", "vetLead"] as const) {
      expect(m[k].length).toBeGreaterThan(5);
      expect(m[k]).not.toMatch(/\s[–—-]\s/);
    }
    expect(fill(m.planStale, { date: "8 Dec 2026" })).toContain("8 Dec 2026");
  });
});
