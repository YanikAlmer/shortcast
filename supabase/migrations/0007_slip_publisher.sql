-- ARC-24: only predict/ publishes slip forecasts while pipeline/forecast_slip.py is parked.
-- The app shows the newest slip model_run, so any other slip run would replace the live forecast.
-- Runs from `make slip-publish` / `make forecast` carry params.publisher = 'predict'.
-- To lift this (team decision first): drop trigger model_run_slip_publisher on model_run;
create or replace function model_run_slip_publisher() returns trigger language plpgsql as $$
begin
  if new.kind = 'slip' and coalesce(new.params->>'publisher', '') <> 'predict' then
    raise exception using
      message = 'Slip forecast is parked (ARC-24): do not publish slip runs from pipeline/forecast_slip.py.',
      hint = 'The live slip forecast comes from `make slip-publish` (predict/). Ask Benni before changing or dropping this trigger.';
  end if;
  return new;
end $$;

drop trigger if exists model_run_slip_publisher on model_run;
create trigger model_run_slip_publisher before insert on model_run
  for each row execute function model_run_slip_publisher();
