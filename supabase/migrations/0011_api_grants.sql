-- Let the Supabase API roles use the tables that already exist in the project.
-- Until this runs, supabase-js gets "permission denied" on every table with either
-- key; only the direct Postgres connection (DATABASE_URL) works.
-- Row-level security is already on for every table, so these grants only open
-- what the existing policies allow.

grant usage on schema public to authenticated, service_role;

-- Signed-in pharmacists: read through RLS; write only where a policy exists.
grant select on all tables in schema public to authenticated;
grant insert on pharmacy to authenticated;
grant insert, update, delete on watchlist_item, stockout_report to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- Server routes and the pipeline when they use the secret key.
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant usage, select on sequences to service_role;

-- Signed-out visitors (anon) get nothing.
