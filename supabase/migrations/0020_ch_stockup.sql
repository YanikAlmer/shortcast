-- Swiss stock-up list (early-warning plan, task E6; Linear ARC-57).
--
-- New ch_ tables only. Nothing that exists is altered, dropped or written: the Finnish app reads the same
-- Supabase project (decided 6 Dec 2026, ARC-55). The only link to an existing table is the optional foreign
-- key ch_pharmacy.pharmacy_id -> pharmacy(id), for when a Swiss pharmacy has an app account.
--
-- Safe to rerun (migrate.py applies every file each time): tables and indexes use "if not exists", and each
-- policy is created only when it is missing. Nothing in this file drops anything.
--
-- Written by early_warning/stockup.py (weekly job) and early_warning/seed_stockup_demo.py (demo watch list),
-- read by web/lib/stockup.ts.

-- Swissmedic's register of authorised human-medicine packs, from opendata.swiss (open use). One row per pack.
create table if not exists ch_pack (
  gtin          text primary key check (gtin ~ '^7680[0-9]{9}$'),  -- 7680 + authorisation + pack code + check digit
  auth_no       text not null,          -- Zulassungsnummer
  seq_no        text not null,          -- Dosisstärke-Nummer
  pack_code     text not null,
  name          text not null,          -- product, strength and form as Swissmedic writes it
  pack_size     text,                   -- e.g. '20 TABL'
  substance     text,                   -- active substances (Latin), empty where the register declares none
  atc           text,
  holder        text,                   -- authorisation holder
  form          text,                   -- the pharmaceutical form: the name after its first comma
  strength      text,                   -- read from the name, e.g. '500 mg'; null when the name gives none
  dispensing    text,                   -- Abgabekategorie A-E
  register_date date not null,          -- Swissmedic export date of the register this row came from
  source_url    text not null
);
create index if not exists ch_pack_atc on ch_pack (atc);

-- A Swiss pharmacy. pharmacy_id links it to an app account once one exists; the demo pharmacy has none.
create table if not exists ch_pharmacy (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  canton      text,
  pharmacy_id uuid unique references pharmacy (id) on delete set null,
  demo        boolean not null default false,
  created_at  timestamptz not null default now()
);

-- The packs a Swiss pharmacy watches, with its own stock and usage. Usage may be unknown: then the
-- pharmacist sets the quantity (rule R5 has nothing to cap against).
create table if not exists ch_watch_item (
  ch_pharmacy_id uuid not null references ch_pharmacy (id) on delete cascade,
  gtin           text not null references ch_pack (gtin),
  on_hand        integer check (on_hand >= 0),
  monthly_units  numeric check (monthly_units > 0),
  demo           boolean not null default false,
  added_at       timestamptz not null default now(),
  primary key (ch_pharmacy_id, gtin)
);

-- One weekly run of early_warning/stockup.py: cut-offs, data versions and source URLs in params.
create table if not exists ch_stockup_run (
  id         bigint generated always as identity primary key,
  as_of      date not null,
  params     jsonb not null,
  metrics    jsonb,
  created_at timestamptz not null default now()
);

-- The stock-up list: one row per run, pharmacy and watched pack (plan section 7).
create table if not exists ch_stockup_item (
  run_id                bigint not null references ch_stockup_run (id) on delete cascade,
  ch_pharmacy_id        uuid not null references ch_pharmacy (id) on delete cascade,
  gtin                  text not null references ch_pack (gtin),
  risk                  text not null check (risk in ('low', 'watch', 'high')),
  kind                  text check (kind in ('supplier', 'shelf', 'both')),   -- null when the risk is low
  reasons               jsonb not null default '[]',   -- [{type, text, source_url, source_label}]
  supplier_risk         text not null check (supplier_risk in ('low', 'watch', 'high')),
  supplier_rank         integer,                       -- this week's rank of the substance on BWL's list
  supplier_note         text,
  reported_short        boolean not null default false, -- the pack itself has an open BWL report: no quantity
  shelf_risk            text check (shelf_risk in ('low', 'watch', 'high')),  -- null when usage is unknown
  shelf_status          text,
  shelf_note            text,
  uplift                numeric,                       -- forecast demand over the next two weeks / normal
  on_hand               integer,                       -- the stock and usage this list was computed from
  monthly_units         numeric,
  sellout_date          date,
  order_by              date,                          -- where the illness layer gives one
  alternative_available boolean,                       -- null when the register cannot tell
  alternative           jsonb,                         -- {gtin, name, holder} of one such pack
  primary key (run_id, ch_pharmacy_id, gtin)
);
create index if not exists ch_stockup_item_pharmacy on ch_stockup_item (ch_pharmacy_id, run_id desc);

-- Row-level security. The app reads through the server's own connection; these policies cover the
-- Supabase API keys. Writes come from the pipeline only (no write policy for signed-in users).
alter table ch_pack         enable row level security;
alter table ch_pharmacy     enable row level security;
alter table ch_watch_item   enable row level security;
alter table ch_stockup_run  enable row level security;
alter table ch_stockup_item enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ch_pack' and policyname = 'read_signed_in') then
    create policy read_signed_in on ch_pack for select to authenticated using (true);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ch_stockup_run' and policyname = 'read_signed_in') then
    create policy read_signed_in on ch_stockup_run for select to authenticated using (true);
  end if;
  -- The demo pharmacy is readable by every signed-in user; a real one only by its owner.
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ch_pharmacy' and policyname = 'own_or_demo') then
    create policy own_or_demo on ch_pharmacy for select to authenticated
      using (demo or pharmacy_id in (select id from pharmacy where owner = auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ch_watch_item' and policyname = 'own_or_demo') then
    create policy own_or_demo on ch_watch_item for select to authenticated
      using (ch_pharmacy_id in (select id from ch_pharmacy where demo or pharmacy_id in (select id from pharmacy where owner = auth.uid())));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ch_stockup_item' and policyname = 'own_or_demo') then
    create policy own_or_demo on ch_stockup_item for select to authenticated
      using (ch_pharmacy_id in (select id from ch_pharmacy where demo or pharmacy_id in (select id from pharmacy where owner = auth.uid())));
  end if;
end $$;

grant select on ch_pack, ch_pharmacy, ch_watch_item, ch_stockup_run, ch_stockup_item to authenticated;
grant all on ch_pack, ch_pharmacy, ch_watch_item, ch_stockup_run, ch_stockup_item to service_role;
grant usage, select on sequence ch_stockup_run_id_seq to service_role;
