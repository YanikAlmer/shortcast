// Inbound Twilio and ElevenLabs webhooks, processed once (ARC-101). The order is the CREEM route's: record the event,
// do the work, then set processed_at. An event is skipped only once processed_at is set, so one whose processing
// failed is done again when the provider retries; the work must therefore be safe to run again.
//
// Unlike the CREEM route, a delivery first claims the event: it writes a lease into `error` with one conditional
// update, so of two deliveries arriving together only one does the work. The other gets WebhookBusyError (the route
// answers 500, and the provider's retry then finds the event processed). A lease older than LEASE_MS is taken over,
// so a delivery killed half-way does not block the event for good. No migration: `processed_at` and `error` exist.

import { logError } from "@/lib/log-error";
import type { Db } from "@/lib/supabase/admin";

const LEASE = "processing since ";
const LEASE_MS = 5 * 60_000; // longer than any one request may run

export class WebhookBusyError extends Error {}

export type WebhookKey = { provider: "twilio" | "elevenlabs"; eventId: string; eventType: string };

/** Steps a handler has finished on an earlier delivery of the same event, kept in `payload` (never any patient data). */
export type Progress = { done: Record<string, unknown>; mark(step: string): Promise<void> };

function fail(what: string, error: { message: string } | null): asserts error is null {
  if (error) throw new Error(`${what} failed: ${error.message}`);
}

/** What `error` keeps of a failure: the message without anything that looks like a phone number. */
function stored(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.replace(/\+?\d[\d\s().-]{5,}\d/g, "[number]").slice(0, 500);
}

/** Runs `work` once for this event. `skipped` when an earlier delivery already processed it. */
export async function processOnce<T>(
  db: Db,
  key: WebhookKey,
  work: (progress: Progress) => Promise<T>,
): Promise<{ skipped: true } | { skipped: false; value: T }> {
  const row = () => db.from("webhook_event").select("processed_at").eq("provider", key.provider).eq("event_id", key.eventId);
  const recorded = await db
    .from("webhook_event")
    .upsert({ provider: key.provider, event_id: key.eventId, event_type: key.eventType, payload: {} }, { onConflict: "provider,event_id", ignoreDuplicates: true });
  fail("webhook_event insert", recorded.error);

  const now = new Date();
  const stale = new Date(now.getTime() - LEASE_MS).toISOString();
  const claim = await db
    .from("webhook_event")
    .update({ error: `${LEASE}${now.toISOString()}` })
    .eq("provider", key.provider)
    .eq("event_id", key.eventId)
    .is("processed_at", null)
    .or(`error.is.null,error.not.like."${LEASE}*",error.lt."${LEASE}${stale}"`)
    .select("payload");
  fail("webhook_event claim", claim.error);
  if (!claim.data?.length) {
    const seen = await row().maybeSingle();
    fail("webhook_event lookup", seen.error);
    if (seen.data?.processed_at) return { skipped: true };
    throw new WebhookBusyError(`${key.provider} event ${key.eventId} is being processed by another delivery`);
  }

  const update = (values: Record<string, unknown>) =>
    db.from("webhook_event").update(values).eq("provider", key.provider).eq("event_id", key.eventId);
  const done: Record<string, unknown> = { ...((claim.data[0].payload as Record<string, unknown> | null) ?? {}) };
  const progress: Progress = {
    done,
    async mark(step) {
      done[step] = true;
      fail("webhook_event progress", (await update({ payload: done })).error);
    },
  };
  try {
    const value = await work(progress);
    fail("webhook_event processed", (await update({ processed_at: new Date().toISOString(), error: null })).error);
    return { skipped: false, value };
  } catch (error) {
    // Ends the lease: the provider's retry may claim the event again at once.
    const noted = await update({ error: stored(error) });
    if (noted.error) logError(`could not record the failure of ${key.provider} event ${key.eventId}`, noted.error);
    throw error;
  }
}
