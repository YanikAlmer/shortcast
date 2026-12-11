import { addCredits, clawBack } from "@/lib/credits";
import { verifyCreemSignature } from "@/lib/creem";
import { eventTime, planCreemEvent, reversesGrant, type CreemPlan, type PlanSubscription } from "@/lib/creem-events";
import { fulfillMarketplace } from "@/lib/marketplace";
import { logError } from "@/lib/log-error";
import { logEvent, sql } from "@/lib/sql";
import { MAX_BODY, readCapped, tooLarge } from "@/lib/webhook-body";

// CREEM webhook. Access is granted here, never by the success redirect.
// 1. Verify the HMAC on the raw body. 2. Record the event and claim it, so one delivery works on it at a time.
// 3. Decide what the event means (planCreemEvent: pure, unit-tested). 4. Apply idempotently. 5. Mark processed,
// with what was done.
// A failure returns 500 so CREEM retries; a replayed event that was already processed returns 200 and does nothing.
// A refund or dispute whose grant we do not have yet is kept, not retried: see WAITING below (ARC-105).
// Events for products we don't sell are recorded and acknowledged, never retried (the test store is shared).

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type CreemEvent = { id: string; eventType: string; created_at?: unknown; object: Obj };

// The subscription row names its pharmacy, so it is asked first (ARC-118): a renewal carries no metadata, and its
// customer id can be linked to another pharmacy (two pharmacies paying with one billing e-mail) or to none (a
// pharmacy that paid with a second e-mail). Then the checkout's metadata, then the customer link.
async function pharmacyFor(o: Obj, subscriptionId: string | null, customerId: string | null): Promise<string | null> {
  if (subscriptionId) {
    const [s] = await sql<{ pharmacy_id: string }[]>`select pharmacy_id from subscription where id = ${subscriptionId}`;
    if (s) return s.pharmacy_id;
  }
  const meta = o.metadata ?? o.subscription?.metadata ?? {};
  if (meta.pharmacy_id) {
    const [p] = await sql<{ id: string }[]>`select id from pharmacy where id::text = ${String(meta.pharmacy_id)}`;
    if (p) return p.id;
  }
  if (!customerId) return null;
  const [p] = await sql<{ id: string }[]>`select id from pharmacy where creem_customer_id = ${customerId}`;
  return p?.id ?? null;
}

// Link the CREEM customer to the pharmacy once. Never throws on a customer already linked elsewhere,
// so a conflicting link can't block the grant (ARC-17).
async function linkCustomer(pharmacyId: string, customerId: string | null) {
  if (!customerId) return;
  await sql`update pharmacy set creem_customer_id = ${customerId}
            where id = ${pharmacyId} and creem_customer_id is null
              and not exists (select 1 from pharmacy where creem_customer_id = ${customerId})`;
}

// Write the subscription only if this event is not older than the one that last wrote it (ARC-17): CREEM retries
// for hours and events can be resent by hand, so a late subscription.active must not undo a later cancel.
// An event without a readable time only writes a row no timed event has written yet.
// The status is the one the event states (ARC-118). An event that states none keeps the stored status and writes
// the rest; with no stored row it writes nothing, so nothing becomes active by default.
// A plan whose payment was taken back (refunded, disputed: endReversedPlan) is turned on again only by a payment:
// CREEM keeps such a subscription running, and its next update still says active.
//   written: the row is as the event says   held: written, but the status stays refunded or disputed
//   stale: older than what we have          unknown: no status in the event and no row of ours
type Written = "written" | "held" | "stale" | "unknown";
async function upsertSubscription(
  pharmacyId: string, s: PlanSubscription, productId: string | null, eventAt: Date | null, payment: boolean,
): Promise<Written> {
  if (!s?.id) return "written";
  const units: number | null = s.units ?? null, periodEnd: string | null = s.current_period_end_date ?? null;
  if (!s.status) {
    const rows = await sql`
      update subscription set units = coalesce(${units}::int, units),
        current_period_end = coalesce(${periodEnd}::timestamptz, current_period_end), event_at = ${eventAt}, updated_at = now()
      where id = ${s.id} and (event_at is null or ${eventAt}::timestamptz >= event_at)
      returning id`;
    if (rows.length) return "written";
    const [known] = await sql`select 1 from subscription where id = ${s.id}`;
    return known ? "stale" : "unknown";
  }
  const rows = await sql<{ status: string }[]>`
    insert into subscription (id, pharmacy_id, product_id, status, units, current_period_end, event_at, updated_at)
    values (${s.id}, ${pharmacyId}, ${productId}, ${s.status}, ${units ?? 1}, ${periodEnd}, ${eventAt}, now())
    on conflict (id) do update set
      status = case when not ${payment}::boolean and subscription.status in ('refunded', 'disputed')
                         and excluded.status in ('active', 'trialing', 'scheduled_cancel')
                    then subscription.status else excluded.status end,
      units = coalesce(${units}::int, subscription.units),
      current_period_end = coalesce(excluded.current_period_end, subscription.current_period_end),
      event_at = excluded.event_at, updated_at = now()
    where subscription.event_at is null or excluded.event_at >= subscription.event_at
    returning status`;
  if (!rows.length) return "stale";
  return rows[0].status === s.status ? "written" : "held";
}

// A plan payment that is fully taken back no longer pays for the plan (ARC-118): a full refund, partial refunds
// that add up to the payment, or any dispute. The subscription then reads refunded or disputed, which plan() does
// not count as paid. Only the newest payment of a subscription decides: a refund of last month's payment does not
// end a month that was paid again. Everything is read from the ledger in this one statement, so it can run after
// every clawback and every plan grant, in any order and any number of times.
// Returns the status it wrote, or null when it changed nothing.
async function endReversedPlan(grantKeys: string[]): Promise<string | null> {
  const rows = await sql<{ status: string }[]>`
    update subscription s set status = r.status, updated_at = now()
    from (
      select g.ref, g.pharmacy_id,
        (select case when c.reason = 'creem_dispute' then 'disputed' else 'refunded' end from credit_ledger c
         where c.ref = g.idem_key and c.reason in ('creem_refund', 'creem_dispute') order by c.id desc limit 1) status
      from credit_ledger g
      where g.idem_key = any(${grantKeys}) and g.delta > 0 and g.reason in ('subscription_grant', 'renewal_grant')
        and g.delta <= (select coalesce(-sum(c.delta), 0) from credit_ledger c
                        where c.ref = g.idem_key and c.reason in ('creem_refund', 'creem_dispute'))
        and not exists (select 1 from credit_ledger n
                        where n.pharmacy_id = g.pharmacy_id and n.ref = g.ref and n.id > g.id
                          and n.reason in ('subscription_grant', 'renewal_grant'))
    ) r
    where s.id = r.ref and s.pharmacy_id = r.pharmacy_id and s.status in ('active', 'trialing', 'scheduled_cancel')
    returning s.status`;
  return rows[0]?.status ?? null;
}

type Clawback = Extract<CreemPlan, { action: "clawback" }>;
type Grant = Extract<CreemPlan, { action: "grant" }>;
type Products = Parameters<typeof planCreemEvent>[1];

// A refund or dispute can be delivered before the purchase event it reverses (that one failed and is retried, or
// they simply cross). It then finds no grant. Such an event stays in webhook_event with processed_at null and this
// note in error, and is answered 200: CREEM stops retrying after about 7 hours, so the reversal must not depend on
// a retry. Every grant then applies the waiting reversals of its own payment (applyWaitingReversals).
const WAITING = "waiting for its grant: no grant of ours for this payment yet";

// Takes the credits back and, when that leaves a plan payment with nothing, ends the plan it paid for. The second
// step also runs for a clawback that was already in the ledger, so a delivery that died between the two heals.
async function applyClawback(plan: Clawback) {
  const r = await clawBack({ idemKey: plan.idemKey, grantKeys: plan.grantKeys, orderId: plan.orderId, share: plan.share,
                             reason: plan.kind === "refund" ? "creem_refund" : "creem_dispute" });
  return r && { ...r, planEnded: await endReversedPlan(plan.grantKeys) };
}

const clawbackMessage = (plan: Clawback, r: { taken: number; grant: number; replayed: boolean; planEnded: string | null }) =>
  (r.replayed ? `${plan.message}: already applied (-${r.taken} credits)`
    : r.taken > 0 ? `${plan.message}: -${r.taken} of the ${r.grant} credits it granted`
    : `${plan.message}: those credits were already taken back`)
  + (r.planEnded ? `; the plan it paid for is off until the next payment (${r.planEnded})` : "");

// Runs after every grant, also a replayed one, so a crash between the grant and this step heals on the next
// delivery. Exactly once comes from clawBack: the ledger key creem:refund:<id> under the pharmacy's lock, so the
// reversal's own delivery racing this one is harmless (which is why a claimed event is not skipped here).
// Only waiting events whose payload holds an id of this payment are read (ARC-118): refunds of the other project in
// the shared test store wait for good, and reading the newest 100 of them on every grant could miss ours behind
// them. The text match only narrows the read; reversesGrant decides.
async function applyWaitingReversals(grant: Grant, products: Products) {
  if (!grant.paymentIds.length) return;
  const waiting = await sql<{ event_id: string; event_type: string; payload: Obj }[]>`
    select w.event_id, w.event_type, w.payload from webhook_event w
    where w.provider = 'creem' and w.processed_at is null and w.event_type in ('refund.created', 'dispute.created')
      and exists (select 1 from unnest(${grant.paymentIds}::text[]) id where position(id in w.payload::text) > 0)
    order by w.received_at`;
  for (const w of waiting) {
    const plan = planCreemEvent(w.payload, products);
    if (plan.action !== "clawback" || !reversesGrant(plan, { idemKey: grant.idemKey, reason: grant.reason, ref: grant.ref })) continue;
    const r = await applyClawback(plan);
    if (!r) continue;
    const message = clawbackMessage(plan, r);
    await markProcessed(w.event_id, `${message} (applied when its grant arrived)`);
    await logEvent("creem", `${message} (verified webhook ${w.event_id}, applied when its grant arrived)`, { type: w.event_type }, r.pharmacyId);
  }
}

// Two deliveries of one event can arrive together (a retry while the first is still running). The ledger keys keep
// the credits right either way, but both wrote the feed and ran every step twice. So a delivery first claims the
// event with a note in error, in the same statement that records it (ARC-118, the order of comms/webhook-event.ts).
// The one that finds it claimed answers 503 and CREEM's next retry finds the event processed. A claim older than
// LEASE_MS belongs to a delivery that died and is taken over: CREEM's second retry comes 5 minutes after the first.
const LEASE = "processing since ";
const LEASE_MS = 2 * 60_000; // longer than this route runs, shorter than the gap before CREEM's second retry

async function claim(event: CreemEvent): Promise<"claimed" | "done" | "busy"> {
  const now = Date.now();
  const lease = (ms: number) => LEASE + new Date(ms).toISOString();
  const rows = await sql`
    insert into webhook_event (provider, event_id, event_type, payload, error)
    values ('creem', ${event.id}, ${event.eventType}, ${sql.json(event as never)}, ${lease(now)})
    on conflict (provider, event_id) do update set event_type = excluded.event_type, error = excluded.error
    where webhook_event.processed_at is null
      and (webhook_event.error is null or webhook_event.error not like ${LEASE + "%"} or webhook_event.error < ${lease(now - LEASE_MS)})
    returning event_id`;
  if (rows.length) return "claimed";
  const [seen] = await sql<{ processed_at: Date | null }[]>`
    select processed_at from webhook_event where provider = 'creem' and event_id = ${event.id}`;
  return seen?.processed_at ? "done" : "busy";
}

// What was done with the event goes into webhook_event.outcome (migration 0028), also for an event without a
// pharmacy, which the feed never shows: an ignored payment keeps its reason there (ARC-118).
// Without the migration the event is marked processed as before and no outcome is kept.
async function markProcessed(eventId: string, outcome: string) {
  try {
    await sql`update webhook_event set processed_at = coalesce(processed_at, now()), error = null, outcome = ${outcome}
              where provider = 'creem' and event_id = ${eventId}`;
  } catch (e) {
    if ((e as { code?: string })?.code !== "42703") throw e; // undefined_column: outcome is not there yet
    await sql`update webhook_event set processed_at = coalesce(processed_at, now()), error = null
              where provider = 'creem' and event_id = ${eventId}`;
  }
}

// CREEM reads the answer to this event (the key, on every retry the same one), so it is never answered as a
// duplicate and takes no claim: fulfillMarketplace serializes on the grant itself. It is recorded like every other
// event (ARC-118). A request that could not be recorded is still fulfilled: the record must not stand between a
// buyer and the key. The stored payload is the request; the key is only in the answer.
async function marketplaceGrant(event: CreemEvent): Promise<Response> {
  let recorded = true;
  try {
    await sql`insert into webhook_event (provider, event_id, event_type, payload)
              values ('creem', ${event.id}, ${event.eventType}, ${sql.json(event as never)})
              on conflict (provider, event_id) do update set event_type = excluded.event_type`;
  } catch (e) {
    recorded = false;
    logError("marketplace grant request not recorded", e);
  }
  const res = await fulfillMarketplace(event.object);
  if (!recorded) return res;
  try {
    const answer: Obj = (await res.clone().json().catch(() => null)) ?? {};
    const outcome = `Marketplace ${String(event.object?.action ?? "request")}: ${answer.status ?? "no status"}`
      + (answer.failure_reason ? ` (${answer.failure_reason})` : "");
    // pending is "ask again": the event stays unprocessed until an answer is final.
    if (answer.status === "ready" || answer.status === "failed") await markProcessed(event.id, outcome);
    else await sql`update webhook_event set error = ${outcome} where provider = 'creem' and event_id = ${event.id} and processed_at is null`;
  } catch (e) {
    logError("marketplace grant request: outcome not recorded", e);
  }
  return res;
}

export async function POST(req: Request) {
  const secret = process.env.CREEM_WEBHOOK_SECRET;
  const signature = req.headers.get("creem-signature");
  // No secret or no signature: refused before the body is read. The read itself is capped (ARC-134).
  if (!secret || !signature) return new Response("invalid signature", { status: 401 });
  const raw = await readCapped(req, MAX_BODY.creem);
  if (raw === null) return tooLarge();
  if (!verifyCreemSignature(raw, signature, secret)) {
    return new Response("invalid signature", { status: 401 });
  }
  let event: CreemEvent;
  try {
    event = JSON.parse(raw);
  } catch {
    return new Response("invalid json", { status: 400 });
  }
  if (!event?.id || !event?.eventType) return new Response("not a CREEM event", { status: 400 });

  if (event.eventType === "marketplace.grant.requested") return marketplaceGrant(event);

  const claimed = await claim(event);
  if (claimed === "done") return Response.json({ ok: true, duplicate: true });
  if (claimed === "busy") {
    return new Response("busy: another delivery of this event is being processed", { status: 503, headers: { "Retry-After": "30" } });
  }

  try {
    const products = { pharmacy: process.env.CREEM_PRODUCT_PHARMACY, credits: process.env.CREEM_PRODUCT_CREDITS };
    const plan = planCreemEvent(event, products);
    let pharmacyId: string | null = null;
    let message: string;

    if (plan.action === "ignore") {
      message = `CREEM ${event.eventType} recorded: ${plan.reason}`;
    } else if (plan.action === "clawback") {
      // The grant's ledger row names the pharmacy. No grant of ours yet: keep the event unprocessed and acknowledge it.
      const r = await applyClawback(plan);
      if (!r) {
        await sql`update webhook_event set error = ${WAITING} where provider = 'creem' and event_id = ${event.id} and processed_at is null`;
        return Response.json({ ok: true, action: plan.action, waiting: true });
      }
      pharmacyId = r.pharmacyId;
      message = clawbackMessage(plan, r);
    } else {
      const subscriptionId = typeof plan.subscription?.id === "string" ? plan.subscription.id : null;
      pharmacyId = await pharmacyFor(event.object ?? {}, subscriptionId, plan.customerId);
      if (!pharmacyId) throw new Error(`no pharmacy for ${event.eventType}`); // 500: CREEM retries
      await linkCustomer(pharmacyId, plan.customerId);
      if (plan.action === "grant") {
        // A stale event still grants: the payment happened, and the ledger key keeps it to one grant.
        // The grant is written before the subscription, so a refund of an older payment that runs at the same
        // moment either sees this payment in the ledger or is overwritten by the status written here.
        const added = await addCredits(pharmacyId, plan.amount, plan.reason, plan.idemKey, plan.ref ?? undefined);
        message = added ? plan.message : `${plan.message.split(":")[0]}: already applied, no second grant`;
        if (plan.subscription) await upsertSubscription(pharmacyId, plan.subscription, plan.productId, eventTime(event), true);
        await applyWaitingReversals(plan, products);
        // This payment's own event sent again after its refund must not turn the plan back on.
        if (plan.subscription && await endReversedPlan([plan.idemKey])) message += "; this payment was taken back, the plan stays off";
      } else {
        const written = await upsertSubscription(pharmacyId, plan.subscription, plan.productId, eventTime(event), false);
        message = plan.message + (written === "stale" ? ": older than the status we have, not applied"
          : written === "held" ? ": the last payment was taken back, the plan stays off until the next payment"
          : written === "unknown" ? ": no status in the event and no subscription of ours, nothing written" : "");
      }
    }
    await markProcessed(event.id, message);
    // Ignored events stay in webhook_event only: a null pharmacy_id would show them in every pharmacy's feed.
    if (pharmacyId) await logEvent("creem", `${message} (verified webhook ${event.id})`, { type: event.eventType }, pharmacyId);
    return Response.json({ ok: true, action: plan.action });
  } catch (e) {
    // Ends the claim: CREEM's retry may take the event again at once.
    await sql`update webhook_event set error = ${String(e)} where provider = 'creem' and event_id = ${event.id}`;
    return new Response("retry", { status: 500 });
  }
}
