-- The pharmacist's decision on a resolver plan (Linear ARC-75). The plan page /app/stockup/[gtin] writes it.
--
-- One new ch_ table. Nothing that exists is altered, dropped or written. It needs ch_resolver_run and
-- ch_resolver_plan from 0022_ch_resolver.sql (ARC-74). Until that table exists this file does nothing but
-- say so (a notice), because pipeline/migrate.py applies every file each time and stops at the first error.
--
-- Safe to rerun (migrate.py applies every file each time): the table uses "if not exists", and the policy is
-- created only when it is missing. Nothing in this file drops anything.
--
-- A decision records what the pharmacist decided about a draft plan. Approving sends nothing and orders
-- nothing: no message, no order, no note to a prescriber leaves the app because of this row.

do $$
begin
  if to_regclass('public.ch_resolver_plan') is null then
    raise notice '0023: ch_resolver_plan does not exist yet (0022, ARC-74); ch_resolver_decision not created';
    return;
  end if;

  -- One row per run, Swiss pharmacy and pack: the newest decision. Changing it overwrites the row.
  create table if not exists ch_resolver_decision (
    run_id              bigint not null,
    ch_pharmacy_id      uuid not null,
    gtin                text not null check (gtin ~ '^7680[0-9]{9}$'),
    decision            text not null check (decision in ('approved', 'rejected')),
    note                text check (char_length(note) <= 1000),
    decided_by          uuid not null,                 -- the signed-in user (auth.users.id) who decided
    decided_by_pharmacy uuid references pharmacy (id) on delete set null,  -- their app pharmacy, shown as "who"
    decided_at          timestamptz not null default now(),
    primary key (run_id, ch_pharmacy_id, gtin),
    -- The plan the decision is about; this also ties it to ch_resolver_run and ch_pharmacy.
    foreign key (run_id, ch_pharmacy_id, gtin) references ch_resolver_plan (run_id, ch_pharmacy_id, gtin) on delete cascade
  );

  -- Row-level security. The app writes through the server's own connection after its own checks; this policy
  -- covers the Supabase API keys: read for the demo pharmacy and one's own, no write policy.
  alter table ch_resolver_decision enable row level security;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ch_resolver_decision' and policyname = 'own_or_demo') then
    create policy own_or_demo on ch_resolver_decision for select to authenticated
      using (ch_pharmacy_id in (select id from ch_pharmacy where demo or pharmacy_id in (select id from pharmacy where owner = auth.uid())));
  end if;

  grant select on ch_resolver_decision to authenticated;
  grant all on ch_resolver_decision to service_role;
end $$;
