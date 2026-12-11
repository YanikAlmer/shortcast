import { describe, expect, it } from "vitest";
import { canSeeForecast, canSeeSellOut, creditBackLink, FREE_WATCH, forecastLock, needCreditsHref, subscriptionPaid, unlockedVnrs, watchRoom } from "./access";

const free = { paid: false, watchLimit: FREE_WATCH, credits: 0 };
const paid = { paid: true, watchLimit: 500, credits: 100 };
const watched = (n: number) => Array.from({ length: n }, (_, i) => ({ vnr: String(100000 + i), added_at: new Date(2026, 11, 1, 0, n - i) }));

describe("paywall", () => {
  it("free shows forecasts for the first 10 medicines added, a plan for all", () => {
    const list = watched(13); // added in reverse order of vnr: the last three vnrs are the oldest
    const open = unlockedVnrs(free, list);
    expect(open.size).toBe(10);
    expect(open.has("100012")).toBe(true); // oldest
    expect(open.has("100000")).toBe(false); // newest, over the limit
    expect(unlockedVnrs(paid, list).size).toBe(13);
  });

  it("forecasts of medicines that are not watched stay closed on free and open on a plan", () => {
    const open = unlockedVnrs(free, watched(3));
    expect(canSeeForecast(free, "100001", open)).toBe(true);
    expect(canSeeForecast(free, "999999", open)).toBe(false);
    expect(canSeeForecast(paid, "999999", new Set())).toBe(true);
  });

  it("the sell-out forecast and its explanation are the plan's", () => {
    expect(canSeeSellOut(free)).toBe(false);
    expect(canSeeSellOut(paid)).toBe(true);
  });

  it("says why a forecast is hidden", () => {
    expect(forecastLock(free, { watched: false, unlocked: false, watching: 4 })).toBe("watch");
    expect(forecastLock(free, { watched: false, unlocked: false, watching: 10 })).toBe("full");
    expect(forecastLock(free, { watched: true, unlocked: false, watching: 13 })).toBe("over");
    expect(forecastLock(free, { watched: true, unlocked: true, watching: 5 })).toBeNull();
    expect(forecastLock(paid, { watched: false, unlocked: false, watching: 600 })).toBeNull();
  });

  it("adds only what fits under the limit", () => {
    expect(watchRoom(10, 9, 3)).toEqual({ add: 1, over: 2 });
    expect(watchRoom(10, 12, 1)).toEqual({ add: 0, over: 1 });
    expect(watchRoom(500, 9, 3)).toEqual({ add: 3, over: 0 });
  });

  it("out of credits leads to Plan & credits and back", () => {
    expect(needCreditsHref({ vnr: "384498" })).toBe("/app/billing?need=credits&vnr=384498");
    expect(needCreditsHref({ from: "patients" })).toBe("/app/billing?need=credits&from=patients");
    expect(needCreditsHref({ vnr: "x<script>" })).toBe("/app/billing?need=credits");
    expect(creditBackLink({ need: "credits", vnr: "384498" })).toEqual({ href: "/app/pack/384498", to: "pack" });
    expect(creditBackLink({ need: "credits", from: "patients" })).toEqual({ href: "/app/patients", to: "patients" });
    expect(creditBackLink({ need: "credits", vnr: "../x" })).toBeNull();
  });
});

describe("paid access ends when the paid period has ended (ARC-105)", () => {
  const now = new Date("2026-12-09T12:00:00Z");
  const at = (iso: string | null) => (iso ? new Date(iso) : null);
  const sub = (status: string, end: string | null) => ({ status, current_period_end: at(end) });

  it("a cancelled plan is paid until its period ends, and not after", () => {
    expect(subscriptionPaid(sub("scheduled_cancel", "2026-12-09T12:00:01Z"), now)).toBe(true);
    expect(subscriptionPaid(sub("scheduled_cancel", "2026-12-09T12:00:00Z"), now)).toBe(false);
    // The closing subscription.canceled or expired event was missed: a month later it is still not paid.
    expect(subscriptionPaid(sub("scheduled_cancel", "2026-11-09T12:00:00Z"), now)).toBe(false);
  });
  it("a cancelled plan with no known period end is not paid", () =>
    expect(subscriptionPaid(sub("scheduled_cancel", null), now)).toBe(false));
  it("an active plan or a trial has one day after the period end for the renewal to arrive", () => {
    for (const status of ["active", "trialing"]) {
      expect(subscriptionPaid(sub(status, "2027-01-01T00:00:00Z"), now)).toBe(true);
      expect(subscriptionPaid(sub(status, "2026-12-08T12:00:01Z"), now)).toBe(true); // ended 23 h 59 min 59 s ago
      expect(subscriptionPaid(sub(status, "2026-12-08T12:00:00Z"), now)).toBe(false); // ended 24 h ago
    }
  });
  it("an active plan or a trial with no known period end stays paid", () => {
    expect(subscriptionPaid(sub("active", null), now)).toBe(true);
    expect(subscriptionPaid(sub("trialing", null), now)).toBe(true);
  });
  it("reads the period end as a string too", () =>
    expect(subscriptionPaid({ status: "scheduled_cancel", current_period_end: "2026-12-10T00:00:00Z" }, now)).toBe(true));
  it("no other status is paid, whatever the period", () => {
    for (const status of ["canceled", "expired", "past_due", "unpaid", "paused", "incomplete", ""]) {
      expect(subscriptionPaid(sub(status, "2027-01-01T00:00:00Z"), now)).toBe(false);
      expect(subscriptionPaid(sub(status, null), now)).toBe(false);
    }
  });
});
