import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { freshTimestamp, signingKey, verifyKeenable } from "./keenable-webhook";

const KEY_B64 = Buffer.from("0123456789abcdef0123456789abcdef").toString("base64"); // 32 bytes, made up for the test
const SECRET = `whsec_${KEY_B64}`;
const NOW = 1_797_000_000_000; // ms
const TS = String(NOW / 1000);
const sign = (id: string, ts: string, raw: string, key = signingKey(SECRET)!) =>
  `v1,${crypto.createHmac("sha256", key).update(`${id}.${ts}.${raw}`).digest("base64")}`;

describe("signingKey", () => {
  it("reads whsec_ + base64 of at least 16 bytes", () => {
    expect(signingKey(SECRET)).toEqual(Buffer.from("0123456789abcdef0123456789abcdef"));
    expect(signingKey(`  ${SECRET}\n`)).not.toBeNull(); // a line break from an .env file
    expect(signingKey(`whsec_${Buffer.alloc(16, 7).toString("base64")}`)).toHaveLength(16);
    expect(signingKey(`whsec_${Buffer.alloc(17, 7).toString("base64").replace(/=+$/, "")}`)).toHaveLength(17); // padding left off
  });

  it.each([
    ["unset", undefined],
    ["empty", ""],
    ["no prefix", KEY_B64],
    ["prefix only", "whsec_"],
    ["too short", `whsec_${Buffer.alloc(15, 7).toString("base64")}`],
    ["not base64", "whsec_not base64 at all!!"],
    ["base64url", `whsec_${Buffer.alloc(24, 0xfb).toString("base64url")}`],
    ["a character cut off", `whsec_${KEY_B64.slice(0, -3)}`],
    ["a placeholder", "whsec_xxx"],
  ])("is null for a secret that is %s", (_, secret) => expect(signingKey(secret)).toBeNull());
});

describe("freshTimestamp", () => {
  it("accepts whole seconds within 5 minutes of now, either way", () => {
    for (const offset of [0, 300, -300, 299, -299]) expect(freshTimestamp(String(NOW / 1000 + offset), NOW), String(offset)).toBe(true);
  });

  it.each([
    ["older than 5 minutes", String(NOW / 1000 - 301)],
    ["more than 5 minutes ahead", String(NOW / 1000 + 301)],
    ["missing", null],
    ["empty", ""],
    ["a word", "abc"],
    ["NaN", "NaN"],
    ["Infinity", "Infinity"],
    ["a fraction", `${NOW / 1000}.5`],
    ["exponent form", "1.797e9"],
    ["negative", `-${NOW / 1000}`],
    ["padded", ` ${NOW / 1000}`],
    ["milliseconds", String(NOW)],
  ])("refuses a timestamp that is %s", (_, ts) => expect(freshTimestamp(ts, NOW)).toBe(false));
});

describe("verifyKeenable", () => {
  const key = signingKey(SECRET)!;
  const raw = JSON.stringify({ id: "evt_1", type: "monitor.result", data: { monitor_id: "mon_1" } });

  it("accepts the signature over id.timestamp.body, also as one of several", () => {
    expect(verifyKeenable(raw, "msg_1", TS, sign("msg_1", TS, raw), key, NOW)).toBe(true);
    expect(verifyKeenable(raw, "msg_1", TS, `v1,AAAA v2,zzz ${sign("msg_1", TS, raw)}`, key, NOW)).toBe(true);
  });

  it("refuses a changed body, id or timestamp, another key, and a signature that is not v1", () => {
    const good = sign("msg_1", TS, raw);
    expect(verifyKeenable(raw + " ", "msg_1", TS, good, key, NOW)).toBe(false);
    expect(verifyKeenable(raw, "msg_2", TS, good, key, NOW)).toBe(false);
    expect(verifyKeenable(raw, "msg_1", String(Number(TS) + 1), good, key, NOW)).toBe(false);
    expect(verifyKeenable(raw, "msg_1", TS, sign("msg_1", TS, raw, Buffer.alloc(32, 1)), key, NOW)).toBe(false);
    expect(verifyKeenable(raw, "msg_1", TS, good.replace("v1,", "v2,"), key, NOW)).toBe(false);
    expect(verifyKeenable(raw, "msg_1", TS, "v1,", key, NOW)).toBe(false);
    expect(verifyKeenable(raw, "msg_1", TS, "", key, NOW)).toBe(false);
    expect(verifyKeenable(raw, null, TS, good, key, NOW)).toBe(false);
  });

  it("refuses a correct signature once it is more than 5 minutes old, and one made over a timestamp that is not a number", () => {
    expect(verifyKeenable(raw, "msg_1", TS, sign("msg_1", TS, raw), key, NOW + 301_000)).toBe(false);
    // Before ARC-134 "abc" passed the window check (NaN > 300 is false), so a signature over it never expired.
    expect(verifyKeenable(raw, "msg_1", "abc", sign("msg_1", "abc", raw), key, NOW)).toBe(false);
  });
});
