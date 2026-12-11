-- ARC-17: the time of the CREEM event that last wrote each subscription row. The webhook only overwrites a row
-- with an event that is not older, so a late retry (CREEM retries for hours) or a hand resend can't flip a
-- canceled subscription back to active. Null for rows written before this migration: the next event sets it.
-- Idempotent, like every file here (pipeline/migrate.py replays them all).
alter table subscription add column if not exists event_at timestamptz;
