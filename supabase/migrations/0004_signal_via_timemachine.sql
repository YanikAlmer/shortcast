-- Signals found by Keenable Time Machine search (the web as it was at a backtest cutoff).
alter table signal drop constraint if exists signal_via_check;
alter table signal add constraint signal_via_check check (via in ('monitor','search','fetch','timemachine'));
