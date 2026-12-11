-- R12: an opt-in's phone number goes when the shortage ends (ARC-102).
-- Until now comms_purge deleted an opt-in only after its "back in stock" message
-- had gone out, so a number stayed for good when no such message was sent.
-- Applies on top of 0013_comms.sql. Safe to rerun.
--
-- An opt-in is deleted when its pack has been off Fimea's list for 7 days:
--   * the newest snapshot is at most 3 days old, so a missed ingest deletes nothing;
--   * the pack was short in some snapshot (a pack Fimea never listed is kept: the
--     pharmacy removes those by hand);
--   * the first snapshot after the pack was last short is at least 7 days older
--     than the newest snapshot. A pack that drops off and comes back within the
--     week is not touched, and a gap in the ingest does not count as days off;
--   * the opt-in itself is older than 7 days, so a patient added after the
--     shortage ended still gets a week.
-- heads_up rows hold no number and point at the opt-in with "on delete set null",
-- so the contact history stays. One event_log line per pharmacy, without numbers.
-- p_today exists so the tests can run the rule on dates of their own.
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
       select o2.id
         from patient_optin o2
         cross join lateral (
           select max(s.snapshot_date) as last_short
             from shortage_snapshot s
            where s.vnr = o2.vnr and s.active and s.snapshot_date <= newest
         ) l
        where o2.opted_in_at < p_today - 7
          and l.last_short is not null
          and exists (
            select 1 from shortage_snapshot n
             where n.snapshot_date > l.last_short
               and n.snapshot_date <= newest - 7)
     ) d
     where o.id = d.id
    returning o.pharmacy_id, o.vnr
  ), logged as (
    insert into event_log (pharmacy_id, source, message, data)
    select pharmacy_id, 'comms',
           format('%s opted-in patient(s) removed: the medicine has been off Fimea''s shortage list for 7 days', count(*)),
           jsonb_build_object('vnrs', jsonb_agg(distinct vnr), 'removed', count(*))
      from gone
     group by pharmacy_id
    returning 1
  )
  select count(*) into removed from gone;
  return removed;
end
$$;

-- Daily clean-up. Everything 0013 did, plus the rule above.
create or replace function comms_purge()
returns void
language sql
set search_path = public
as $$
  update conversation
     set status = 'closed', turns = null, closed_at = coalesce(closed_at, now())
   where status = 'open' and started_at < now() - interval '24 hours';
  update conversation set turns = null
   where status = 'closed' and turns is not null;
  update conversation set callback_phone = null
   where callback_phone is not null and started_at < now() - interval '7 days';
  delete from patient_optin o
   where exists (
     select 1 from heads_up h
      where h.optin_id = o.id and h.script = 'back_in_stock'
        and h.status in ('placed', 'answered', 'no_answer')
        and h.created_at < now() - interval '24 hours');
  select purge_ended_optins(current_date);
$$;

revoke execute on function purge_ended_optins(date) from public, anon, authenticated;
grant execute on function purge_ended_optins(date) to service_role;
revoke execute on function comms_purge() from public, anon, authenticated;
grant execute on function comms_purge() to service_role;
