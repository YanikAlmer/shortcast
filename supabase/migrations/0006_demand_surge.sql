-- Demand surge: an illness wave empties the pharmacy's own shelf before the next delivery, even when the
-- wholesaler has stock. pipeline/forecast_surge.py publishes one illness forecast per pathogen and region
-- from THL's weekly lab-confirmed cases (read through Keenable); the app turns it into a sell-out date per
-- watched pack using the pharmacist's own stock and usage.

alter table model_run drop constraint if exists model_run_kind_check;
alter table model_run add constraint model_run_kind_check check (kind in ('onset','slip','surge'));

create table if not exists illness_forecast (
  run_id            bigint not null references model_run(id) on delete cascade,
  region            text not null,            -- 'FI' = whole country, else a THL wellbeing services county
  pathogen          text not null check (pathogen in ('flu','rsv','covid','rhino','mycoplasma')),
  validated         boolean not null,         -- false: the model did not beat "no change" in the backtest
  last_complete_week date not null,           -- Monday of the newest complete THL week
  forecast_start    date not null,            -- the two weeks the ratio covers
  forecast_end      date not null,
  cases_last_2w     int not null,
  cases_prev_2w     int,
  predicted_ratio   real not null check (predicted_ratio > 0),   -- cases next 2 weeks / last 2 weeks
  ratio_used        real not null check (ratio_used > 0),        -- what moves orders: 1 if unvalidated or < 50 predicted cases
  surge_alert       boolean not null,
  summary           text not null,
  source_url        text not null,
  quote             text not null,            -- R1: the THL rows behind the ratio, verbatim
  fetched_at        timestamptz not null,
  primary key (run_id, region, pathogen)
);

alter table illness_forecast enable row level security;
drop policy if exists read_signed_in on illness_forecast;
create policy read_signed_in on illness_forecast for select to authenticated using (true);

-- The pharmacist's own stock count for a watched pack. With monthly_units it gives days of cover.
alter table watchlist_item add column if not exists on_hand int check (on_hand >= 0);
alter table watchlist_item add column if not exists stock_updated_at timestamptz;
