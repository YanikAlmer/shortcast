# Refreshing the Swiss pages before a demo

The Swiss stock-up list (`/app/stockup`) and the plan pages (`/app/stockup/<gtin>`) are not renewed on their own. Only the BWL download is scheduled (`shortcast-bwl-daily`, 07:30). The list and the plans are written by two commands that a person runs. Both pages show a notice when the BWL snapshot behind them is more than 3 days old (ARC-136).

`python tools/daily_status.py` prints the age of the newest list and plans on its `swiss` line.

## Order

Run from the repository root of the main checkout, with its `.venv` and `.env`. Steps 2 and 3 write to the database in `DATABASE_URL`. On the team database they need the team's OK first (see `AGENTS.md` and ARC-127).

1. **Fetch BWL.** `make ch-fetch-daily` (`python -m predict_ch.fetch_bwl`). Skip it when today's 07:30 job ran: `data/ch/bwl/daily/<today>/COMPLETE` exists.
2. **Stock-up list.** First `python -m early_warning.stockup --dry-run` and read the printout. Then `python -m early_warning.stockup`, which writes one new run to the `ch_stockup_` tables.
3. **Plans.** First `python -m resolver.publish --dry-run`. Then `make ch-resolver-publish` (`python -m resolver.publish`), which writes one new run with a plan per watched pack. A decision on the previous plan of a pack is carried over when the new plan has the same steps, patient message and BWL status. The command prints how many were carried over.
4. **Approve.** Open the plan pages of the packs the demo uses. A plan whose decision was carried over says "Decided on the plan of <date>; the plan has not changed since.". Every other plan is undecided: read it and approve or reject it. A patient message can be sent only for an approved plan.
5. **Check.** `python tools/daily_status.py`: the `swiss` line shows today's dates. Open `/app/stockup`: no "Old data" notice, and the header week is the current one.

## What goes wrong when a step is skipped

- Step 2 skipped: order-by dates lie in the past and the header names an old week.
- Step 3 skipped: plans speak of BWL reports that may have closed since; the patient message follows the old status.
- Step 4 skipped: the patient panel says "approve first" and no message can be sent during the demo.
