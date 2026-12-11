-- What the assistant may tell callers about the pharmacy itself (address, services, payment, deliveries).
-- Idempotent: migrate.py applies every file on every run.
alter table pharmacy add column if not exists info text;
