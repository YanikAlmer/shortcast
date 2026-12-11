-- Heads-up calls and texts to opted-in patients (rule R12).
-- Applies on top of migrations 0001–0007. Safe to rerun (`make migrate` runs every file each time)
-- and follows its conventions: singular names, vnr as the product key, idem_key,
-- and "own rows" policies through pharmacy.owner.

-- The only patient data we hold: a phone number and a product number, recorded
-- at the counter. No name, no prescription, no diagnosis. The number lives in
-- this table and nowhere else, so deleting the row when the shortage ends
-- removes it completely.
create table if not exists patient_optin (
  id          bigint generated always as identity primary key,
  pharmacy_id uuid not null references pharmacy on delete cascade,
  vnr         text not null,
  phone       text not null,                       -- E.164, e.g. +358401234567
  opted_in_at timestamptz not null default now(),
  unique (pharmacy_id, vnr, phone)
);

-- One row per call or text. It points at the opt-in and never copies the phone
-- number, so the history survives when the opt-in is deleted.
create table if not exists heads_up (
  id           bigint generated always as identity primary key,
  pharmacy_id  uuid not null references pharmacy on delete cascade,
  vnr          text not null,
  optin_id     bigint references patient_optin on delete set null,
  channel      text not null check (channel in ('voice', 'sms')),
  script       text not null check (script in ('set_aside', 'solution_ready', 'see_doctor', 'back_in_stock')),
  status       text not null default 'approved'
               check (status in ('approved', 'placed', 'answered', 'no_answer', 'failed', 'blocked')),
  result       jsonb,                              -- {key, meaning}, e.g. {"key": "1", "meaning": "pickup this week"}
  rule_checks  jsonb not null default '[]',        -- R12 badges
  provider_ref text,                               -- the phone provider's call or message id
  idem_key     text not null unique,               -- also the credit_ledger key for this contact
  created_at   timestamptz not null default now(),
  answered_at  timestamptz
);
create index if not exists heads_up_pharmacy on heads_up (pharmacy_id, created_at desc);

alter table patient_optin enable row level security;
alter table heads_up      enable row level security;

-- The pharmacist records and removes opt-ins in the browser.
drop policy if exists own_rows on patient_optin;
create policy own_rows on patient_optin for all to authenticated
  using      (pharmacy_id in (select id from pharmacy where owner = auth.uid()))
  with check (pharmacy_id in (select id from pharmacy where owner = auth.uid()));

-- Calls are placed by the server only; the browser reads the outcome.
drop policy if exists own_rows on heads_up;
create policy own_rows on heads_up for select to authenticated
  using (pharmacy_id in (select id from pharmacy where owner = auth.uid()));

grant select, insert, update, delete on patient_optin to authenticated;
grant usage, select on sequence patient_optin_id_seq to authenticated;
grant select on heads_up to authenticated;
grant all on patient_optin, heads_up to service_role;

-- Live updates in the UI: the event log, and a patient's keypress landing on screen.
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'event_log') then
    alter publication supabase_realtime add table event_log;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'heads_up') then
    alter publication supabase_realtime add table heads_up;
  end if;
end $$;
