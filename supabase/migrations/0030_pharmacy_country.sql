-- The country a pharmacy works in (FI or CH): it then sees only its own country's pages and gets that country's
-- time zone (web/lib/country.ts). A table of its own, not a column on pharmacy: existing tables are not changed for
-- Swiss work (ARC-55).
-- No row means not chosen: the app then shows both countries' pages as before and takes the time zone from the
-- language, so every existing account and the Swiss demo keep working.
-- Idempotent: migrate.py applies every file on every run.
create table if not exists pharmacy_country (
  pharmacy_id uuid primary key references pharmacy (id) on delete cascade,
  country     text not null check (country in ('FI', 'CH')),
  updated_at  timestamptz not null default now()
);

-- Row-level security. The app reads and writes through the server's own connection (setCountry and createPharmacy
-- in web/app/actions.ts); this policy covers the Supabase API keys: a signed-in account reads its own row only.
alter table pharmacy_country enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'pharmacy_country' and policyname = 'own_rows') then
    create policy own_rows on pharmacy_country for select to authenticated
      using (pharmacy_id in (select id from pharmacy where owner = auth.uid()));
  end if;
end $$;

-- As 0027: signed-out visitors get nothing, signed-in accounts read and write nothing; the server writes.
revoke all on pharmacy_country from anon, authenticated;
grant select on pharmacy_country to authenticated;
grant all on pharmacy_country to service_role;
