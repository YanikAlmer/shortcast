-- R12: an opt-in on a pack Fimea never listed expires when it is more than 90 days old (ARC-134).
-- 0024 deletes an opt-in once its pack has been off Fimea's list for 7 days, but keeps
-- opt-ins on packs that were never on the list, so such a number stayed for good unless
-- the pharmacy removed it by hand.
-- Needs 0024_optin_purge.sql (it replaces purge_ended_optins from there; comms_purge
-- already calls it). Adds no table or column. Safe to rerun.
--
-- Unchanged from 0024: nothing is deleted when the newest snapshot is more than 3 days
-- old, and an opt-in on a pack that was short at some point follows the 7-day rule.
-- New: an opt-in whose pack has no active snapshot up to the newest one is deleted once it
-- is more than 90 days old (the same "older than" count as the 7 days in 0024). A pack that
-- goes short within the 90 days falls under the 7-day rule instead, so a patient waiting
-- for it keeps the contact. When such opt-ins are among those removed, the event_log line
-- says so and its data gains never_listed (their count); otherwise the line is 0024's.
create or replace function purge_ended_optins(p_today date default current_date)
returns integer
language plpgsql
set search_path = public
as $$
declare
  newest date;
  removed integer;
begin
  select max(snapshot_date) into newest from shortage_snapshot where snapshot_date <= p_today;
  if newest is null or newest < p_today - 3 then
    return 0;
  end if;

  with gone as (
    delete from patient_optin o
     using (
       select o2.id, l.last_short is null as never_listed
         from patient_optin o2
         cross join lateral (
           select max(s.snapshot_date) as last_short
             from shortage_snapshot s
            where s.vnr = o2.vnr and s.active and s.snapshot_date <= newest
         ) l
        where (o2.opted_in_at < p_today - 7
               and l.last_short is not null
               and exists (
                 select 1 from shortage_snapshot n
                  where n.snapshot_date > l.last_short
                    and n.snapshot_date <= newest - 7))
           or (l.last_short is null
               and o2.opted_in_at < p_today - 90)
     ) d
     where o.id = d.id
    returning o.pharmacy_id, o.vnr, d.never_listed
  ), logged as (
    insert into event_log (pharmacy_id, source, message, data)
    select pharmacy_id, 'comms',
           case when bool_and(never_listed)
                then format('%s opted-in patient(s) removed: the medicine was not on Fimea''s shortage list in the 90 days since the opt-in', count(*))
                when bool_or(never_listed)
                then format('%s opted-in patient(s) removed: the medicine has been off Fimea''s shortage list for 7 days, or was not on it in the 90 days since the opt-in', count(*))
                else format('%s opted-in patient(s) removed: the medicine has been off Fimea''s shortage list for 7 days', count(*))
           end,
           jsonb_build_object('vnrs', jsonb_agg(distinct vnr), 'removed', count(*))
             || case when bool_or(never_listed)
                     then jsonb_build_object('never_listed', count(*) filter (where never_listed))
                     else '{}'::jsonb end
      from gone
     group by pharmacy_id
    returning 1
  )
  select count(*) into removed from gone;
  return removed;
end
$$;

revoke execute on function purge_ended_optins(date) from public, anon, authenticated;
grant execute on function purge_ended_optins(date) to service_role;
