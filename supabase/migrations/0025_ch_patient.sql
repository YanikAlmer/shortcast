-- Switzerland: from an approved resolver plan to the opted-in patients of that pack (Linear ARC-110).
--
-- Three new ch_ tables. Nothing that exists is altered, dropped or written. They need ch_pack (0020) and
-- ch_resolver_plan (0022). Until those exist this file does nothing but say so (a notice), because
-- pipeline/migrate.py applies every file each time and stops at the first error.
--
-- Safe to rerun (migrate.py applies every file each time): tables and indexes use "if not exists", and each
-- policy is created only when it is missing. Nothing in this file drops anything.
--
-- Written and read by web/lib/comms/ch-patient.ts, through the server's secret key after its own checks.
-- DEMO ONLY: an opt-in can hold nothing but a number set aside for fiction (the check below, and isDemoNumber
-- in web/lib/comms/demo.ts), so no row here can lead to a message on a real phone. Sending for real is a later
-- decision and needs a new migration that changes that check.

do $$
begin
  if to_regclass('public.ch_pack') is null or to_regclass('public.ch_resolver_plan') is null then
    raise notice '0025: ch_pack (0020) or ch_resolver_plan (0022) does not exist yet; the ch_ patient tables are not created';
    return;
  end if;

  -- The only patient data: a phone number and a pack, recorded at the counter. No name, no prescription.
  -- The number lives in this table and nowhere else, so deleting the row removes it completely.
  -- pharmacy_id is the app pharmacy that recorded it: the Swiss demo pharmacy is shared by every account,
  -- and one account's patients must not be another's.
  create table if not exists ch_patient_optin (
    id           bigint generated always as identity primary key,
    pharmacy_id  uuid not null references pharmacy (id) on delete cascade,
    gtin         text not null references ch_pack (gtin),
    phone        text not null
                 check (phone ~ '^\+447700900[0-9]{3}$' or phone ~ '^\+1[0-9]{3}55501[0-9]{2}$'),  -- fictional numbers only
    channel_pref text not null default 'whatsapp' check (channel_pref in ('whatsapp')),  -- text only: calls are not connected
    opted_in_at  timestamptz not null default now(),
    unique (pharmacy_id, gtin, phone)
  );

  -- One row per contact. It points at the opt-in and never copies the number, so the history survives when
  -- the opt-in is deleted. opener and briefing are the exact German text the pharmacist saw before sending;
  -- the agent speaks from this row, not from a later plan.
  create table if not exists ch_heads_up (
    id             bigint generated always as identity primary key,
    pharmacy_id    uuid not null references pharmacy (id) on delete cascade,
    optin_id       bigint references ch_patient_optin (id) on delete set null,
    run_id         bigint not null,
    ch_pharmacy_id uuid not null,
    gtin           text not null,
    channel        text not null check (channel in ('whatsapp')),
    script         text not null check (script in ('set_aside', 'solution_ready', 'see_doctor', 'back_in_stock')),
    opener         text not null,
    briefing       jsonb not null,                    -- {medicine, substance, strengths, basis, lines, plan}
    status         text not null default 'approved'
                   check (status in ('approved', 'placed', 'answered', 'failed', 'blocked')),
    result         jsonb,                             -- {key, meaning}
    rule_checks    jsonb not null default '[]',       -- R12 badges
    provider_ref   text,                              -- 'demo:…' for a demo contact
    idem_key       text not null unique,              -- once per patient, pack, script and day
    created_at     timestamptz not null default now(),
    answered_at    timestamptz,
    -- The approved plan this contact rests on.
    foreign key (run_id, ch_pharmacy_id, gtin) references ch_resolver_plan (run_id, ch_pharmacy_id, gtin) on delete cascade
  );
  create index if not exists ch_heads_up_pharmacy on ch_heads_up (pharmacy_id, gtin, created_at desc);

  -- The conversation after a Heads-up. `turns` is the agent's working memory while it is open and is cleared
  -- when it closes. No number is stored here.
  create table if not exists ch_conversation (
    id           uuid primary key default gen_random_uuid(),
    pharmacy_id  uuid not null references pharmacy (id) on delete cascade,
    heads_up_id  bigint not null references ch_heads_up (id) on delete cascade,
    provider_ref text,
    status       text not null default 'open' check (status in ('open', 'closed')),
    outcome      jsonb,                               -- {kind}: pickup, callback, remind, opt_out
    turns        jsonb,                               -- [{role, text}], null once closed
    rule_checks  jsonb not null default '[]',         -- R13 badges
    started_at   timestamptz not null default now(),
    closed_at    timestamptz
  );
  create index if not exists ch_conversation_heads_up on ch_conversation (heads_up_id);

  -- Row-level security. The app reads and writes through the server's own key after its own checks; these
  -- policies cover the Supabase API keys: a pharmacy's owner may read its rows, nobody may write.
  alter table ch_patient_optin enable row level security;
  alter table ch_heads_up      enable row level security;
  alter table ch_conversation  enable row level security;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ch_patient_optin' and policyname = 'own_rows') then
    create policy own_rows on ch_patient_optin for select to authenticated
      using (pharmacy_id in (select id from pharmacy where owner = auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ch_heads_up' and policyname = 'own_rows') then
    create policy own_rows on ch_heads_up for select to authenticated
      using (pharmacy_id in (select id from pharmacy where owner = auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ch_conversation' and policyname = 'own_rows') then
    create policy own_rows on ch_conversation for select to authenticated
      using (pharmacy_id in (select id from pharmacy where owner = auth.uid()));
  end if;

  grant select on ch_patient_optin, ch_heads_up, ch_conversation to authenticated;
  grant all on ch_patient_optin, ch_heads_up, ch_conversation to service_role;
  grant usage, select on sequence ch_patient_optin_id_seq, ch_heads_up_id_seq to service_role;
end $$;
