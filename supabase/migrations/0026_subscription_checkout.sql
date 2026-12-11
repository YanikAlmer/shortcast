-- One open subscription checkout per pharmacy (ARC-119).
-- checkout() took a new CREEM checkout on every click until the first webhook arrived, so a pharmacy could pay for
-- two subscriptions. checkout() now claims this row before it calls CREEM (web/lib/billing-state.ts): one statement
-- inserts it or takes over a row older than 15 minutes. A second click with the same offer gets checkout_url back
-- (the same CREEM page); other details wait until the 15 minutes are over. claim tells the click that opened the
-- checkout from a later one, so a failed checkout frees only its own row.
-- The app works without this migration (the guard is then off). Safe to rerun.
create table if not exists subscription_checkout (
  pharmacy_id  uuid primary key references pharmacy(id) on delete cascade,
  opened_at    timestamptz not null default now(),
  offer        text not null,  -- locations, trial, discount and referral of the checkout, as one key
  claim        text not null,
  checkout_url text
);

-- Only the server's own connection uses it; no policy, so the Supabase API keys see nothing.
alter table subscription_checkout enable row level security;
grant all on subscription_checkout to service_role;
