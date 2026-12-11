// Browser calls to the pharmacy's front desk. They stand in for a phone number while
// the pharmacy has none at ElevenLabs: the same agent, tools, rules and post-call audit,
// with the browser's microphone instead of a phone line.

import type { Db } from "@/lib/supabase/admin";
import { PHARMACY_COLUMNS, pharmacyInfo, type Pharmacy } from "@/lib/supabase/pharmacy";
import { config, normalizePhone, patientLangFor } from "./config";
import { dropWebCall, openWebCall } from "./limits";
import { elevenLabs } from "./providers";
import { CALL_PLACEHOLDERS, frontDeskOpener } from "./scripts";

export type WebCallSession = {
  /** One-use WebRTC token for the front-desk agent, which accepts no call without one. */
  token: string;
  /** The agent's variables, as a phone call would get them from the inbound-call webhook. */
  dynamicVariables: Record<string, string>;
};

/**
 * Opens a conversation for one browser call and returns what the page needs to start it.
 * `phone` is the number the caller typed for a call back; it is optional and unverified.
 * `address` is the caller's network address (limits.ts callerAddress), for the rate limit.
 * Returns null when there is no such pharmacy, and `retryAfter` (seconds) when this caller or
 * this pharmacy has started too many calls (ARC-96): then no row is kept and no token is made.
 */
export async function startWebCall(
  db: Db,
  pharmacyId: string,
  caller: { address: string; phone?: string },
): Promise<WebCallSession | { retryAfter: number } | null> {
  const { data, error } = await db.from("pharmacy").select(PHARMACY_COLUMNS).eq("id", pharmacyId).maybeSingle();
  if (error) throw new Error(`pharmacy lookup failed: ${error.message}`);
  if (!data) return null;
  const pharmacy = data as Pharmacy;

  const number = caller.phone ? normalizePhone(caller.phone) : "";
  const callerPhone = /^\+\d{6,15}$/.test(number) ? number : "";
  const conv = await openWebCall(db, pharmacy.id, caller.address);
  if ("retryAfter" in conv) return conv;

  let token: string;
  try {
    ({ token } = await elevenLabs().conversationalAi.conversations.getWebrtcToken({ agentId: config.frontDeskAgentId }));
  } catch (tokenError) {
    // No token, no call: the row must not count toward the limits (ARC-133).
    await dropWebCall(db, conv.id).catch((dropError) => console.error("could not drop the row of a browser call without a token:", dropError));
    throw tokenError;
  }
  return {
    token,
    dynamicVariables: {
      opener: frontDeskOpener(pharmacy.name, patientLangFor("voice")),
      pharmacy_name: pharmacy.name,
      opening_hours: pharmacy.opening_hours ?? CALL_PLACEHOLDERS[patientLangFor("voice")].notOnFile,
      pharmacy_info: pharmacyInfo(pharmacy),
      caller_phone: callerPhone || "unknown",
      call_ref: conv.id,
    },
  };
}
