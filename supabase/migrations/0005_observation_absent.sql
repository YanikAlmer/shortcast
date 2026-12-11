-- "Page checked, pack not listed as unavailable" observations have no dates; make them dedupe like the others.
alter table end_date_observation drop constraint if exists end_date_observation_vnr_observed_at_source_end_date_key;
create unique index if not exists edo_unique on end_date_observation (vnr, observed_at, source, end_date) nulls not distinct;
