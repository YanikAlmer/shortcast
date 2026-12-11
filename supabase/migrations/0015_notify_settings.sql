-- How a pharmacy's regular patients hear about a shortage (settings page, ARC-12).
--   manual     the pharmacist presses "Notify patients" on a medicine's page
--   auto_call  a new shortage or its end triggers a Heads-up call automatically
--   auto_text  the same, as a WhatsApp message
-- Safe to rerun (`make migrate` runs every file each time).

alter table pharmacy
  add column if not exists notify_mode   text not null default 'manual',
  add column if not exists notify_cursor bigint;  -- last shortage_change.id the automatic run has looked at

alter table pharmacy drop constraint if exists pharmacy_notify_mode_check;
alter table pharmacy add constraint pharmacy_notify_mode_check
  check (notify_mode in ('manual', 'auto_call', 'auto_text'));
