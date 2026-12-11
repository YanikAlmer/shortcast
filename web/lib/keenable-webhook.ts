import crypto from "node:crypto";

// Keenable Monitors webhook signatures (Standard Webhooks): base64 HMAC-SHA256 over "id.timestamp.body",
// keyed with the base64-decoded secret after "whsec_", 5-minute tolerance. app/api/keenable/webhook/route.ts uses it.

/** The signing key, or null when the secret is not "whsec_" and strict base64 of at least 16 bytes. */
export function signingKey(secret: string | undefined): Buffer | null {
  const b64 = /^whsec_([A-Za-z0-9+/]+={0,2})$/.exec(secret?.trim() ?? "")?.[1];
  if (!b64) return null;
  const key = Buffer.from(b64, "base64");
  // Buffer.from skips characters it cannot read, so a key that does not encode back to the same text is a typo.
  if (key.length < 16 || key.toString("base64").replace(/=+$/, "") !== b64.replace(/=+$/, "")) return null;
  return key;
}

/** Whole seconds within 5 minutes of now. Number("abc") is NaN, and NaN > 300 is false, so a plain window check lets it through. */
export function freshTimestamp(ts: string | null, nowMs = Date.now()): boolean {
  if (!ts || !/^\d{1,12}$/.test(ts)) return false;
  return Math.abs(nowMs / 1000 - Number(ts)) <= 300;
}

export function verifyKeenable(raw: string, id: string | null, ts: string | null, sigHeader: string | null, key: Buffer, nowMs = Date.now()) {
  if (!id || !sigHeader || !freshTimestamp(ts, nowMs)) return false;
  const expected = crypto.createHmac("sha256", key).update(`${id}.${ts}.${raw}`).digest();
  return sigHeader.split(" ").some((part) => {
    const [v, sig] = part.split(",");
    if (v !== "v1" || !sig) return false;
    const got = Buffer.from(sig, "base64");
    return got.length === expected.length && crypto.timingSafeEqual(got, expected);
  });
}
