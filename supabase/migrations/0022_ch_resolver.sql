-- Swiss shortage resolver: published plans (Linear ARC-74; the app page that reads them is ARC-75).
--
-- New ch_ tables only. Nothing that exists is altered, dropped or written. The links to existing tables are
-- foreign keys to ch_pharmacy and ch_pack (migration 0020).
--
-- Safe to rerun (migrate.py applies every file each time): tables and indexes use "if not exists", and each
-- policy is created only when it is missing. Nothing in this file drops anything.
--
-- Written by resolver/publish.py. A plan is a DRAFT for the pharmacist: nothing in these tables is sent to a
-- patient or a prescriber, and nothing is ordered.

-- One run of resolver/publish.py: the BWL snapshot day it read, and in params the mode, the code commit, the
-- register date and the sources.
create table if not exists ch_resolver_run (
  id         bigint generated always as identity primary key,
  as_of      date not null,                 -- the BWL snapshot day
  params     jsonb not null,
  created_at timestamptz not null default now()
);

-- One plan per run, pharmacy and watched pack. `plan` is the final plan exactly as resolver/rules.py returns
-- it (null when the run failed); `interventions` lists what the rules removed, moved or replaced.
create table if not exists ch_resolver_plan (
  run_id         bigint not null references ch_resolver_run (id) on delete cascade,
  ch_pharmacy_id uuid not null references ch_pharmacy (id) on delete cascade,
  gtin           text not null references ch_pack (gtin),
  mode           text not null check (mode in ('workflow', 'agent')),
  status         text not null check (status in ('ok', 'failed')),
  plan           jsonb,
  interventions  jsonb not null default '[]',
  error          text,
  created_at     timestamptz not null default now(),
  primary key (run_id, ch_pharmacy_id, gtin)
);
create index if not exists ch_resolver_plan_pharmacy on ch_resolver_plan (ch_pharmacy_id, run_id desc);

-- Row-level security. The app reads through the server's own connection; these policies cover the Supabase
-- API keys. Writes come from the pipeline only (no write policy for signed-in users).
alter table ch_resolver_run  enable row level security;
alter table ch_resolver_plan enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ch_resolver_run' and policyname = 'read_signed_in') then
    create policy read_signed_in on ch_resolver_run for select to authenticated using (true);
  end if;
  -- The demo pharmacy is readable by every signed-in user; a real one only by its owner (as in 0020).
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ch_resolver_plan' and policyname = 'own_or_demo') then
    create policy own_or_demo on ch_resolver_plan for select to authenticated
      using (ch_pharmacy_id in (select id from ch_pharmacy where demo or pharmacy_id in (select id from pharmacy where owner = auth.uid())));
  end if;
end $$;

grant select on ch_resolver_run, ch_resolver_plan to authenticated;
grant all on ch_resolver_run, ch_resolver_plan to service_role;
grant usage, select on sequence ch_resolver_run_id_seq to service_role;
