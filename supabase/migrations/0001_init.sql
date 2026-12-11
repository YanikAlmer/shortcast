-- Shortcast schema.
-- Reference data comes from Fimea's open data (CC BY 4.0), loaded nightly by pipeline/ingest_fimea.py.
-- Pharmacy data is owned by an auth user and protected by RLS. Webhooks and pipelines use the secret key.

create extension if not exists pg_trgm;

-- ───────────────────────── Fimea register ─────────────────────────

create table if not exists register_version (
  id            bigserial primary key,
  run_date      date not null,          -- Versiotiedot/Ajopvm
  batch         text,                   -- Versiotiedot/Aineistoera, e.g. 2026-49
  loaded_at     timestamptz not null default now(),
  products      int,
  packs         int,
  unique (run_date, batch)
);

create table if not exists substance (
  id        int primary key,              -- Aine@id
  name_en   text not null,
  cas       text
);
create index if not exists substance_name_trgm on substance using gin (name_en gin_trgm_ops);
create index if not exists substance_cas on substance (cas);

-- One composition (Laakeaine) is referenced by one or more packs.
create table if not exists composition (
  id   text primary key                  -- Laakeaine@id, e.g. RES13004
);

create table if not exists composition_ingredient (
  composition_id text not null references composition(id) on delete cascade,
  ord            int  not null,
  substance_id   int  not null references substance(id),
  amount         numeric,
  unit           text,
  strength_text  text,                    -- JakamatonVahvuus
  primary key (composition_id, ord)
);
create index if not exists ci_substance on composition_ingredient (substance_id);

create table if not exists product (
  id                    text primary key,  -- Laakevalmiste@id, e.g. REL26290
  name                  text not null,
  atc                   text,
  atc_name              text,
  strength              text,
  form                  text,
  route                 text,
  n_active              int,
  human                 boolean not null,
  vet                   boolean not null,
  narcotic              text,             -- Huume@value, null when empty
  pkv                   text,             -- PKV@value or text, null when empty
  prescribing_condition text,             -- Maaraamisehto
  biological            boolean,
  biosimilar            boolean,
  eu_critical           boolean,
  mandatory_reserve     boolean,
  reserve_group         text,
  substitution_group    text,             -- Substituutioryhma@id
  child_medicine        boolean,
  additional_monitoring boolean,
  previous_name         text,
  mah                   text,             -- Myyntilupa/Haltija (or Rekisterointi/Haltija)
  ma_number             text,
  eu_number             text,
  procedure             text,
  ma_status             text,
  ma_granted            date,
  ma_ended              date,
  parallel_import       boolean,
  parallel_distribution boolean,
  special_permit        boolean not null default false,  -- has an Erityislupa block
  special_permit_end    date,
  updated_at            timestamptz not null default now()
);
create index if not exists product_atc on product (atc);
create index if not exists product_subgroup on product (substitution_group) where substitution_group is not null;
create index if not exists product_mah on product (mah);
create index if not exists product_name_trgm on product using gin (name gin_trgm_ops);

create table if not exists pack (
  product_id      text not null references product(id) on delete cascade,
  pack_no         int  not null,           -- Pakkaustunnus
  vnr             text unique,             -- VNR-numero (Nordic article number), null for old packs
  old_vnr         text,
  size_text       text,
  size            numeric,
  size_multiplier numeric,
  size_unit       text,
  rx_status       text,                    -- Reseptistatus@value
  eu_pack_number  text,
  composition_id  text references composition(id),
  on_market       boolean not null,
  market_start    date,
  market_end      date,
  in_shortage     boolean not null,        -- register flag on the day of the load
  primary key (product_id, pack_no)
);
create index if not exists pack_on_market on pack (on_market) where on_market;

-- ───────────────────────── Shortage history ─────────────────────────
-- Fimea publishes only today's state. We keep every daily copy and derive the history ourselves.

create table if not exists shortage_snapshot (
  snapshot_date date not null,             -- the day we downloaded the file
  vnr           text not null,
  active        boolean not null,          -- Voimassa K/E
  start_date    date,
  end_date      date,
  notified_date date,
  modified_date date,
  company       text,
  primary key (snapshot_date, vnr)
);
create index if not exists shortage_snapshot_vnr on shortage_snapshot (vnr, snapshot_date);

-- Day-to-day differences between snapshots: what changed and when we first saw it.
create table if not exists shortage_change (
  id          bigserial primary key,
  seen_on     date not null,
  vnr         text not null,
  kind        text not null check (kind in ('new','end_moved_later','end_moved_earlier','start_changed','resolved','reopened')),
  old_value   date,
  new_value   date,
  unique (seen_on, vnr, kind)
);
create index if not exists shortage_change_vnr on shortage_change (vnr, seen_on);

-- Announced return-date observations from any source (Fimea file, Keenable stored copies, Time Machine versions, live fetches).
-- This is the label source for the slip forecast.
create table if not exists end_date_observation (
  id           bigserial primary key,
  vnr          text,
  product_id   text references product(id),
  observed_at  timestamptz not null,       -- when the source said it (page acquired / snapshot date)
  start_date   date,
  end_date     date,
  source       text not null check (source in ('fimea_file','keenable_stored','keenable_live','keenable_timemachine')),
  source_url   text,
  quote        text,
  unique (vnr, observed_at, source, end_date)
);
create index if not exists edo_vnr on end_date_observation (vnr, observed_at);

-- ───────────────────────── External signals (Keenable) ─────────────────────────

create table if not exists signal (
  id             bigserial primary key,
  dedupe_key     text not null unique,     -- sha256 of url + extracted event
  kind           text not null check (kind in ('manufacturing_problem','discontinuation','export_ban','foreign_shortage','regulator_rule','demand_surge','recall','other')),
  country        text,                     -- ISO code of the source country
  substance_text text,
  substance_id   int references substance(id),
  atc            text,
  company        text,
  product_text   text,
  cause_quote    text not null,            -- R1: verbatim quote required
  expected_end   date,
  published_at   timestamptz,
  source_url     text not null,
  source_domain  text not null,
  official       boolean not null default false,  -- R2: on the regulator allowlist
  via            text not null check (via in ('monitor','search','fetch')),
  monitor_id     text,
  extracted_by   text,                     -- model id
  raw            jsonb,
  created_at     timestamptz not null default now()
);
create index if not exists signal_substance on signal (substance_id);
create index if not exists signal_atc on signal (atc);

-- Which Finnish products a signal touches, and why we think so.
create table if not exists signal_product (
  signal_id   bigint not null references signal(id) on delete cascade,
  product_id  text not null references product(id) on delete cascade,
  match_on    text not null check (match_on in ('substance','substance+company','eu_number','atc','company')),
  score       real not null,
  primary key (signal_id, product_id)
);
create index if not exists signal_product_product on signal_product (product_id);

-- Official substitution rules from regulators (ANSM, UK SSPs, Fimea). Applied only when official and valid (R2, R3).
create table if not exists regulator_rule (
  id           bigserial primary key,
  country      text not null,
  substance_id int references substance(id),
  substance_text text not null,
  rule_text    text not null,              -- verbatim
  valid_from   date,
  valid_to     date,
  source_url   text not null,
  official     boolean not null,
  fetched_at   timestamptz not null default now(),
  unique (source_url, substance_text)
);

-- ───────────────────────── Forecasts ─────────────────────────

create table if not exists model_run (
  id          bigserial primary key,
  kind        text not null check (kind in ('onset','slip')),
  as_of       date not null,
  trained_at  timestamptz not null default now(),
  params      jsonb,
  metrics     jsonb                         -- backtest numbers, baseline comparison, calibration bins
);

create table if not exists forecast (
  run_id      bigint not null references model_run(id) on delete cascade,
  vnr         text not null,
  kind        text not null check (kind in ('onset','slip')),
  probability real not null check (probability between 0 and 1),
  horizon_days int not null,
  predicted_end date,                       -- slip: our estimate of the real return date
  abstained   boolean not null default false,  -- R8
  drivers     jsonb not null,               -- top features with values, for the explanation
  primary key (run_id, vnr, kind)
);
create index if not exists forecast_vnr on forecast (vnr, kind);

-- ───────────────────────── Pharmacies and billing ─────────────────────────

create table if not exists pharmacy (
  id                 uuid primary key default gen_random_uuid(),
  owner              uuid not null unique references auth.users(id) on delete cascade,
  name               text not null,
  city               text,
  creem_customer_id  text unique,
  created_at         timestamptz not null default now()
);

create table if not exists subscription (
  id                     text primary key,  -- CREEM subscription id
  pharmacy_id            uuid not null references pharmacy(id) on delete cascade,
  product_id             text not null,
  status                 text not null,
  units                  int not null default 1,
  current_period_end     timestamptz,
  updated_at             timestamptz not null default now()
);
create index if not exists subscription_pharmacy on subscription (pharmacy_id);

create table if not exists watchlist_item (
  pharmacy_id  uuid not null references pharmacy(id) on delete cascade,
  vnr          text not null,  -- VNR is stable across register versions; checked in the app
  added_at     timestamptz not null default now(),
  monthly_units int,                         -- optional, for R5 caps
  primary key (pharmacy_id, vnr)
);

-- Append-only credit ledger. Balance = sum(delta). idem_key makes every grant and debit idempotent.
create table if not exists credit_ledger (
  id          bigserial primary key,
  pharmacy_id uuid not null references pharmacy(id) on delete cascade,
  delta       int not null,
  reason      text not null check (reason in ('subscription_grant','renewal_grant','credit_pack','action_plan','refund_no_answer','sensor_bonus','manual')),
  idem_key    text not null unique,
  ref         text,
  created_at  timestamptz not null default now()
);
create index if not exists credit_ledger_pharmacy on credit_ledger (pharmacy_id, created_at);

create table if not exists action_plan (
  id           uuid primary key default gen_random_uuid(),
  pharmacy_id  uuid not null references pharmacy(id) on delete cascade,
  vnr          text not null,
  idem_key     text not null unique,
  ladder       jsonb not null,               -- every step checked, with candidates and rule results
  prescriber_note text,
  status       text not null default 'draft' check (status in ('draft','approved','dismissed')),
  charged      boolean not null default false,
  created_at   timestamptz not null default now(),
  approved_at  timestamptz
);
create index if not exists action_plan_pharmacy on action_plan (pharmacy_id, created_at desc);

-- Pharmacies as sensors: a pharmacy reports it could not get a pack.
create table if not exists stockout_report (
  id           bigserial primary key,
  pharmacy_id  uuid not null references pharmacy(id) on delete cascade,
  vnr          text not null,  -- VNR is stable across register versions; checked in the app
  reported_at  timestamptz not null default now(),
  note         text
);

-- Every inbound webhook, verified and deduplicated on the provider's event id.
create table if not exists webhook_event (
  provider     text not null check (provider in ('creem','keenable')),
  event_id     text not null,
  event_type   text not null,
  received_at  timestamptz not null default now(),
  processed_at timestamptz,
  error        text,
  payload      jsonb not null,
  primary key (provider, event_id)
);

-- Live event log shown in the app ("show the machine").
create table if not exists event_log (
  id          bigserial primary key,
  at          timestamptz not null default now(),
  pharmacy_id uuid references pharmacy(id) on delete cascade,
  source      text not null,                 -- keenable | creem | rules | forecast | fimea | claude
  message     text not null,
  data        jsonb
);
create index if not exists event_log_at on event_log (at desc);

-- ───────────────────────── Views ─────────────────────────

create or replace view credit_balance with (security_invoker = true) as
  select pharmacy_id, coalesce(sum(delta),0)::int as balance
  from credit_ledger group by pharmacy_id;

-- Latest Fimea state per pack, from the most recent snapshot.
create or replace view shortage_current with (security_invoker = true) as
  select s.* from shortage_snapshot s
  where s.snapshot_date = (select max(snapshot_date) from shortage_snapshot);

-- ───────────────────────── RLS ─────────────────────────
-- Reference and forecast tables: readable by signed-in users, written only with the secret key.
do $$
declare t text;
begin
  foreach t in array array['register_version','substance','composition','composition_ingredient','product','pack',
                           'shortage_snapshot','shortage_change','end_date_observation','signal','signal_product',
                           'regulator_rule','model_run','forecast'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists read_signed_in on %I', t);
    execute format('create policy read_signed_in on %I for select to authenticated using (true)', t);
  end loop;
end $$;

-- Pharmacy-owned tables: the owner reads its own rows. Writes that move money or credits go through the server.
alter table pharmacy enable row level security;
drop policy if exists own_pharmacy on pharmacy;
create policy own_pharmacy on pharmacy for select to authenticated using (owner = auth.uid());
drop policy if exists insert_own_pharmacy on pharmacy;
create policy insert_own_pharmacy on pharmacy for insert to authenticated with check (owner = auth.uid());

do $$
declare t text;
begin
  foreach t in array array['subscription','credit_ledger','action_plan'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists own_rows on %I', t);
    execute format('create policy own_rows on %I for select to authenticated using (pharmacy_id in (select id from pharmacy where owner = auth.uid()))', t);
  end loop;
  foreach t in array array['watchlist_item','stockout_report'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists own_rows on %I', t);
    execute format('create policy own_rows on %I for all to authenticated using (pharmacy_id in (select id from pharmacy where owner = auth.uid())) with check (pharmacy_id in (select id from pharmacy where owner = auth.uid()))', t);
  end loop;
end $$;

alter table event_log enable row level security;
drop policy if exists own_or_global on event_log;
create policy own_or_global on event_log for select to authenticated
  using (pharmacy_id is null or pharmacy_id in (select id from pharmacy where owner = auth.uid()));

alter table webhook_event enable row level security;  -- no policies: secret key only

-- VNRs can move between pack rows across register loads, so pharmacy tables don't hard-reference pack(vnr).
alter table watchlist_item drop constraint if exists watchlist_item_vnr_fkey;
alter table stockout_report drop constraint if exists stockout_report_vnr_fkey;
