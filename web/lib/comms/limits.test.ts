import { beforeAll, describe, expect, it } from "vitest";
import { WEB_CALL_LIMITS, webCallerKey } from "./config";
import { callerAddress, stockCapReached, webCallerKeys, webCallLimitText, webCallWait, type WebCallRow } from "./limits";
import { mayBind } from "./voice";

const NOW = new Date("2026-12-09T12:00:00Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const PHARMACY = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

beforeAll(() => {
  process.env.COMMS_SECRET = "test-secret";
});

describe("the browser-call limit (ARC-96)", () => {
  const who = () => ({ pharmacyId: PHARMACY, callerKeys: webCallerKeys("203.0.113.7", NOW) });
  const calls = (n: number, minutesAgo: number, over: Partial<WebCallRow> = {}): WebCallRow[] =>
    Array.from({ length: n }, (_, i) => ({ pharmacy_id: PHARMACY, peer_hash: who().callerKeys.at(-1)!, started_at: ago(minutesAgo + i / 100), ...over }));

  it("leaves room for a live demo: 8 calls in a few minutes from one laptop, and stops the 9th", () => {
    expect(WEB_CALL_LIMITS.caller[0]).toEqual({ max: 8, minutes: 10 });
    expect(webCallWait(calls(7, 2), who(), NOW, 1)).toBe(0);
    expect(webCallWait(calls(8, 2), who(), NOW, 1)).toBeGreaterThan(0);
  });

  it("says how long to wait: until the oldest call leaves the window", () => {
    // 8 calls, the oldest 9 minutes ago: one place frees up in a minute.
    const rows = [...calls(7, 1), ...calls(1, 9)];
    expect(webCallWait(rows, who(), NOW, 1)).toBe(60);
  });

  it("counts a caller across pharmacies, and a pharmacy across callers", () => {
    const elsewhere = calls(8, 2, { pharmacy_id: OTHER });
    expect(webCallWait(elsewhere, who(), NOW, 1)).toBeGreaterThan(0);
    const others = calls(20, 2, { peer_hash: webCallerKey("198.51.100.1", "2026-12-09") });
    expect(webCallWait(others.slice(0, 19), who(), NOW, 1)).toBe(0);
    expect(webCallWait(others, who(), NOW, 1)).toBeGreaterThan(0);
  });

  it("holds an hourly limit above the 10-minute one", () => {
    // 20 calls spread over the hour, never more than 8 in 10 minutes.
    const spread = Array.from({ length: 20 }, (_, i) => calls(1, 5 + i * 2.5)[0]);
    expect(webCallWait(spread.slice(0, 19), who(), NOW, 1)).toBe(0);
    expect(webCallWait(spread, who(), NOW, 1)).toBeGreaterThan(0);
    expect(webCallWait(calls(20, 61), who(), NOW, 1)).toBe(0);
  });

  it("after the row is written, counts the row itself: 8 stay, a 9th goes", () => {
    expect(webCallWait(calls(8, 0), who(), NOW, 0)).toBe(0);
    expect(webCallWait(calls(9, 0), who(), NOW, 0)).toBeGreaterThan(0);
  });

  it("counts a call that never connected only toward the hourly limits (ARC-133)", () => {
    const released = { outcome: { kind: "not_started" } };
    // 8 failed starts in two minutes leave the next one free.
    expect(webCallWait(calls(8, 2, released), who(), NOW, 1)).toBe(0);
    // A script that releases every call is still stopped at 20 in the hour, and a pharmacy at 40.
    expect(webCallWait(calls(19, 2, released), who(), NOW, 1)).toBe(0);
    expect(webCallWait(calls(20, 2, released), who(), NOW, 1)).toBeGreaterThan(0);
    const fromMany = calls(40, 2, { ...released, peer_hash: webCallerKey("198.51.100.1", "2026-12-09") });
    expect(webCallWait(fromMany, who(), NOW, 1)).toBeGreaterThan(0);
    // A call closed for another reason counts as before.
    expect(webCallWait(calls(8, 2, { outcome: { kind: "no_request" } }), who(), NOW, 1)).toBeGreaterThan(0);
  });

  it("keys a caller by address and day, never by the address itself", () => {
    const key = webCallerKey("203.0.113.7", "2026-12-09");
    expect(key).toMatch(/^web:[0-9a-f]{64}$/);
    expect(key).not.toContain("203.0.113.7");
    expect(webCallerKey("203.0.113.7", "2026-12-10")).not.toBe(key);
    expect(webCallerKey("203.0.113.8", "2026-12-09")).not.toBe(key);
    // Just after midnight the window still reaches into yesterday, so both days' keys count.
    expect(webCallerKeys("203.0.113.7", new Date("2026-12-10T00:20:00Z"))).toEqual([key, webCallerKey("203.0.113.7", "2026-12-10")]);
    expect(webCallerKeys("203.0.113.7", NOW)).toEqual([key]);
  });

  it("reads the address the proxy set, and a whole /64 for IPv6", () => {
    const h = (init: Record<string, string>) => new Headers(init);
    expect(callerAddress(h({ "x-real-ip": "203.0.113.7", "x-forwarded-for": "1.2.3.4" }))).toBe("203.0.113.7");
    // Without x-real-ip, the last entry: the first is whatever the client claimed.
    expect(callerAddress(h({ "x-forwarded-for": "1.2.3.4, 203.0.113.7" }))).toBe("203.0.113.7");
    expect(callerAddress(h({ "x-forwarded-for": "::ffff:203.0.113.7" }))).toBe("203.0.113.7");
    expect(callerAddress(h({ "x-real-ip": "2001:db8:12:3400:aaaa:bbbb:cccc:dddd" }))).toBe("2001:db8:12:3400::/64");
    expect(callerAddress(h({ "x-real-ip": "2001:0db8:12:3400::1" }))).toBe("2001:db8:12:3400::/64");
    expect(callerAddress(h({ "x-real-ip": "2001:db8::1" }))).toBe("2001:db8:0:0::/64");
    expect(callerAddress(h({}))).toBe("unknown");
  });

  it("has the limit text in four languages, with the wait in minutes", () => {
    expect(webCallLimitText("en", 61)).toBe("Too many calls were started in a short time. Please try again in about 2 min.");
    expect(webCallLimitText("fi", 5)).toContain("noin 1 min");
    expect(webCallLimitText("sv", 600)).toContain("cirka 10 min");
    expect(webCallLimitText("de", 600)).toBe("In kurzer Zeit wurden zu viele Anrufe gestartet. Bitte versuchen Sie es in etwa 10 Min. erneut.");
  });
});

describe("the stock-line cap (ARC-96)", () => {
  const caps = { hourly: 12, daily: 40 };
  const debits = (n: number, minutesAgo: number) => Array.from({ length: n }, () => ago(minutesAgo));

  it("closes at 12 debits in an hour and opens again when they age out", () => {
    expect(stockCapReached(debits(11, 30), NOW, caps)).toBe(false);
    expect(stockCapReached(debits(12, 30), NOW, caps)).toBe(true);
    expect(stockCapReached(debits(12, 61), NOW, caps)).toBe(false);
  });

  it("closes at 40 debits in a day even when no hour is full", () => {
    const day = [...debits(10, 90), ...debits(10, 300), ...debits(10, 600), ...debits(9, 900)];
    expect(stockCapReached(day, NOW, caps)).toBe(false);
    expect(stockCapReached([...day, ago(1000)], NOW, caps)).toBe(true);
  });
});

describe("which conversation a call may bind through call_ref (ARC-96)", () => {
  const base = { channel: "voice", status: "open", direction: "inbound", heads_up_id: null, provider_ref: null } as const;

  it("binds a waiting browser call and a Heads-up call Twilio dialled", () => {
    expect(mayBind(base)).toBe(true);
    expect(mayBind({ ...base, direction: "outbound", heads_up_id: 7, provider_ref: "CA123" })).toBe(true);
  });

  it("binds nothing else", () => {
    expect(mayBind({ ...base, status: "closed" })).toBe(false);
    expect(mayBind({ ...base, channel: "whatsapp" })).toBe(false);
    // A Heads-up whose call is still being placed: outbound, no id yet.
    expect(mayBind({ ...base, direction: "outbound", heads_up_id: 7 })).toBe(false);
    expect(mayBind({ ...base, heads_up_id: 7 })).toBe(false);
    // An inbound row under a Twilio sid, and any row that already has an ElevenLabs id.
    expect(mayBind({ ...base, provider_ref: "CA123" })).toBe(false);
    expect(mayBind({ ...base, direction: "outbound", heads_up_id: 7, provider_ref: "conv_abc" })).toBe(false);
    expect(mayBind({ ...base, direction: "outbound", heads_up_id: 7, provider_ref: "demo:abc" })).toBe(false);
  });
});
