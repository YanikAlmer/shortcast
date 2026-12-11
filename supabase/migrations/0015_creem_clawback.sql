-- CREEM refunds and disputes take credits back (ARC-15): two new ledger reasons.
-- The list is the union of every branch's reasons: 0013_comms.sql (ARC-12, Heads-up) adds heads_up and stock_inquiry,
-- and pipeline/migrate.py replays all files in order, so the last file to rebuild this check decides the list.
-- Any later migration that rebuilds it must keep every value below.
alter table credit_ledger drop constraint if exists credit_ledger_reason_check;
alter table credit_ledger add constraint credit_ledger_reason_check
  check (reason in ('subscription_grant', 'renewal_grant', 'credit_pack', 'action_plan', 'refund_no_answer',
                    'sensor_bonus', 'manual', 'heads_up', 'stock_inquiry', 'creem_refund', 'creem_dispute'));

-- Clawbacks point at the grant they reverse (ref = the grant's idem_key); summed per grant to cap the total.
create index if not exists credit_ledger_ref on credit_ledger (ref) where reason in ('creem_refund', 'creem_dispute');
