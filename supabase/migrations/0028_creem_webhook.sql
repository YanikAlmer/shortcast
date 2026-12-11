-- CREEM webhook (ARC-118): what was done with each event, and two indexes for lookups the route makes.
-- The app works without this migration: no outcome is stored then, and the two lookups scan. Safe to rerun.

-- What the route did with the event, in one sentence: the grant, the status written, the reason an event was
-- ignored or held. Until now that sentence went only to event_log, and only for an event with a pharmacy, so an
-- ignored payment (no transaction id, a product we don't sell) left no trace of why.
alter table webhook_event add column if not exists outcome text;

-- A refund that names only the order finds a credit pack through the order kept in its ref (ARC-105, clawBack in
-- web/lib/credits.ts). 0015's index on ref covers refund and dispute rows only.
create index if not exists credit_ledger_pack_order on credit_ledger (ref) where reason = 'credit_pack';

-- Every grant looks for refunds and disputes that arrived before it and are still waiting (processed_at null).
-- The table also holds every Twilio and ElevenLabs event, so that read should not scan them all.
create index if not exists webhook_event_unprocessed on webhook_event (provider, event_type) where processed_at is null;
