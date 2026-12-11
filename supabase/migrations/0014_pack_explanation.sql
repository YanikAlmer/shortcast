-- ARC-34: Claude explains a sell-out recommendation. Numbers are filled in and checked by code (web/lib/explain.ts);
-- the row stores what the pharmacist saw, keyed by the facts it was written from, so a replay is instant and
-- any change (new stock, new illness run, a new day) makes a new explanation.
-- Idempotent: migrate.py applies every file on every run.

create table if not exists pack_explanation (
  id           uuid primary key default gen_random_uuid(),
  pharmacy_id  uuid not null references pharmacy(id) on delete cascade,
  vnr          text not null,
  facts_key    text not null,                  -- factsKey(): sorted [id, value] pairs
  facts        jsonb not null,                 -- every fact offered to the model, with labels and sources
  sentences    jsonb,                          -- verified, rendered sentences; null when the fallback was shown
  path         text not null check (path in ('claude','fallback')),
  reason       text,                           -- why the fallback ran
  model        text,
  created_at   timestamptz not null default now(),
  unique (pharmacy_id, vnr, facts_key)
);
create index if not exists pack_explanation_latest on pack_explanation (pharmacy_id, vnr, created_at desc);

alter table pack_explanation enable row level security;
drop policy if exists own_rows on pack_explanation;
create policy own_rows on pack_explanation for select to authenticated
  using (pharmacy_id in (select id from pharmacy where owner = auth.uid()));
-- Same grants as 0011 gives the older tables (0011's "on all tables" only covered tables that existed then).
grant select on pack_explanation to authenticated;
grant all on pack_explanation to service_role;
