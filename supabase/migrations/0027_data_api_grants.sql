-- What a signed-in account can do through the Supabase Data API with the publishable key (Linear ARC-18).
--
-- The app never reads or writes a table with the user's own client: web/lib/supabase/server.ts is used for
-- Auth only (sign in, sign up, sign out, getUser). Every table goes through lib/sql.ts (the postgres role) or
-- adminDb() (the secret key), after the app's own checks. So everything below takes away something only a
-- hand-written request could use:
--   * a pharmacy row of one's own with any unclaimed CREEM customer id or phone line, which billing and the
--     inbound WhatsApp and voice routes then trust;
--   * opt-ins, watch rows and stock-out reports written past consent, the number check, the watch limit and
--     the clean-up in web/lib/comms/optin-remove.ts;
--   * the forecasts and signals behind the paywall and the Marketplace API, read whole.
--
-- The app works the same before and after this file. Safe to rerun (pipeline/migrate.py applies every file each
-- time): 0001, 0011 and 0012 put the old policies and grants back when they run again, and this file, which
-- sorts after them, takes them away again in the same transaction.
--
-- Not touched: the slip trigger (0007), the policies of the ch_ tables, service_role, default privileges.

-- Signed-out visitors get nothing (0011 says so; a local stack's default privileges gave them every table).
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;

-- Signed-in accounts read; they write nothing. Truncate, references and trigger came with the project's
-- default privileges. The sequences were only of use for the inserts that are gone.
revoke insert, update, delete, truncate, references, trigger on all tables in schema public from authenticated;
revoke all on all sequences in schema public from authenticated;

-- The app creates the pharmacy on the server (createPharmacy in web/app/actions.ts). The own row stays readable.
drop policy if exists insert_own_pharmacy on pharmacy;

-- Own rows stay readable; the "for all" policies of 0001 and 0012 become read-only.
do $$
declare t text;
begin
  foreach t in array array['patient_optin', 'watchlist_item', 'stockout_report'] loop
    execute format('drop policy if exists own_rows on %I', t);
    execute format('create policy own_rows on %I for select to authenticated using (pharmacy_id in (select id from pharmacy where owner = auth.uid()))', t);
  end loop;
end $$;

-- What Shortcast makes or buys is served by the app only, shaped by the plan (web/lib/access.ts) or sold per
-- request (web/lib/marketplace.ts): no direct read. The grant and the read_signed_in policy both go, so a later
-- "grant select on all tables" alone does not open them again. The last five exist on the team database only
-- (in no migration) and are skipped where they are missing. webhook_event never had a policy; its grant goes
-- too. The Marketplace and auto-refill tables were closed by 0018 and 0019; 0011 grants select on them again
-- when it reruns, so they are closed here as well, and with them the open-checkout table of 0026, which the
-- server alone uses.
-- Still readable when signed in: Fimea's open register and shortage list, and the account's own rows.
do $$
declare t text;
begin
  foreach t in array array['forecast', 'illness_forecast', 'model_run', 'signal', 'signal_product', 'regulator_rule',
                           'end_date_observation', 'source_page', 'webhook_event',
                           'marketplace_grant', 'marketplace_order', 'billing_auto_refill', 'subscription_checkout',
                           'keenable_monitor', 'keenable_monitor_result', 'manufacturer_search',
                           'product_manufacturer', 'site_event'] loop
    if to_regclass('public.' || quote_ident(t)) is null then
      continue;
    end if;
    execute format('revoke all on %I from anon, authenticated', t);
    execute format('drop policy if exists read_signed_in on %I', t);
  end loop;
end $$;

-- The credit ledger is append-only for every role, the server's included: a correction is a new row.
-- Two things stay possible. Deleting a pharmacy (or its owner's account) still takes its ledger along
-- (0001: on delete cascade); by then the pharmacy row is gone, which is how the trigger tells. And created_at
-- may be changed, because the stock-line test ages a row with it; nothing that moves a balance or an owner.
-- web/lib/credits.ts and debit_credit (0013) only insert, also for clawbacks and refunds.
create or replace function credit_ledger_append_only() returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from pharmacy where id = old.pharmacy_id) then
      raise exception using
        errcode = 'integrity_constraint_violation',
        message = 'credit_ledger is append-only (ARC-18): a row cannot be deleted while its pharmacy exists.',
        hint = 'Correct a balance with a new row, for example reason ''manual''.';
    end if;
    return old;
  end if;
  if (new.id, new.pharmacy_id, new.delta, new.reason, new.idem_key, new.ref)
     is distinct from (old.id, old.pharmacy_id, old.delta, old.reason, old.idem_key, old.ref) then
    raise exception using
      errcode = 'integrity_constraint_violation',
      message = 'credit_ledger is append-only (ARC-18): only created_at of a row may change.',
      hint = 'Correct a balance with a new row, for example reason ''manual''.';
  end if;
  return new;
end $$;

revoke execute on function credit_ledger_append_only() from public, anon, authenticated;

drop trigger if exists credit_ledger_append_only on credit_ledger;
create trigger credit_ledger_append_only before update or delete on credit_ledger
  for each row execute function credit_ledger_append_only();

-- Check the result, so a grant made by another role (which the revokes above cannot take away) stops the
-- migration instead of passing unnoticed.
do $$
declare open_tables text;
begin
  select string_agg(c.relname, ', ' order by c.relname) into open_tables
    from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm')
     and (has_table_privilege('anon', c.oid, 'select, insert, update, delete, truncate')
          or has_table_privilege('authenticated', c.oid, 'insert, update, delete, truncate')
          or (has_table_privilege('authenticated', c.oid, 'select')
              and c.relname in ('forecast', 'illness_forecast', 'model_run', 'signal', 'signal_product', 'regulator_rule',
                                'end_date_observation', 'source_page', 'webhook_event', 'keenable_monitor',
                                'keenable_monitor_result', 'manufacturer_search', 'product_manufacturer', 'site_event',
                                'marketplace_grant', 'marketplace_order', 'billing_auto_refill', 'subscription_checkout')));
  if open_tables is not null then
    raise exception '0027: still open to the Data API after the revokes: %', open_tables;
  end if;
end $$;
