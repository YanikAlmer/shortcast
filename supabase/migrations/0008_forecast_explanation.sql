-- ARC-33: why a forecast says what it says, written by the model that made it (predict.publish).
-- { drivers: [plain-language top drivers], evidence: [{text, sources}], rationale, official_end,
--   end_if_slips, expected_slip_days } -- shown on the pack page; null for runs that don't write it.
alter table forecast add column if not exists explanation jsonb;
