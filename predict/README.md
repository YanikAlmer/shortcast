# Predict: how long will a shortage last?

Will the end date the company announced hold, and what is the realistic end? Python standard library only, so judges can rerun it without installing anything.

```
Keenable search (site:pharmacafennica.fi, acquired_before)   → pages with an old stored copy
Keenable fetch max_age_hours=-1 (stored)  +  0 (live)          → data/snapshots.jsonl (shortage excerpts)
Keenable search index (old text)                               → data/alternatives_t0.jsonl
labels.py: same pack, end date before vs now                   → data/labels.jsonl
model.py: logistic slip model on notice features               → slip probability + its drivers
estimator.py: empirical-Bayes slip size, evidence, rule R8     → Forecast JSON
backtest.py: 10-fold CV grouped by substance vs baselines       → the measured numbers
register.py + publish.py: same features from Supabase pack_index → model_run + forecast rows the app shows
```

## Run

```bash
make slip-backtest                                # offline, from committed labels (~15 s)
make slip-publish-dry                             # score today's active shortages from Supabase, write nothing
make slip-publish                                 # publish one slip model_run + forecasts (SUPABASE_URL, SUPABASE_ACCESS_TOKEN)
python3 -m predict.forecast https://pharmacafennica.fi/spc/2955617   # live, one product
python3 -m predict.collect && python3 -m predict.backfill_alternatives && python3 -m predict.labels   # refresh data
make test-predict
```

`KEENABLE_API_KEY` from `.env` is used when set. Without a key, the client uses Keenable's keyless endpoints (1,000 requests an hour).

**Warning for anyone fetching Pharmaca Fennica live:** a live fetch replaces Keenable's stored copy. The old May 2026 versions now live only in our `data/` files and in Keenable's search index, so collect before fetching live.

## Measured result (3 Dec 2026, `make slip-backtest`)

- **106 of 431 announced end dates slipped** (25%), by a median of **7.1 months**, measured over a 124–214 day gap between captures (so slip sizes are bounded by that window). Data: 296 Finnish products (Fimea data shown on Pharmaca Fennica); Keenable's stored copy (May 2026) vs live.
- **90 of 384** packs whose official end date had already passed were **still short**.
- **What predicts a slip:** slow-release/depot forms (61% slipped vs 11% for plain tablets), shortages that have already lasted long, the company's track record, several packs short at once, and no alternative product available.
- **Backtest** (10-fold cross-validation grouped by active substance: brands that list each other as alternatives, such as Ketipinor, Biquetan and Seroquel Prolong, share a fold, so a forecast never learns from the same upstream shortage):

| | Brier (lower is better) | AUC (0.5 = coin flip) |
|---|---|---|
| **Logistic model (used in the product)** | **0.157** | **0.74** |
| Age × company estimator (first version) | 0.173 | 0.68 |
| Constant base rate (25%) | 0.188 | 0.50 |
| Trust the official date | 0.246 | 0.50 |

- **Calibrated:** predicted 10% → 11% observed; 21% → 21%; 37% → 37%; 59% → 69%. Only 7 forecasts were above 70%, and 3 of them came true, so don't quote numbers above 70%.
- **"Likely to slip" flags (≥ 50%):** 52 packs flagged, 65% of them slipped; they cover a third of all slips. Use it to rank risk, not as a yes/no call.
- **End date:** on the 127 packs still short today, the realistic end is off by **140 days vs 194** for the official date. The cost: 23 of 280 packs that had resolved were pushed past today.
- **The pitch anecdote is in the data:** Ketipinor depot 50 mg (Orion, old page `spc/40278956`) read 29.06.2026 in May and 19.04.2027 today. In the app now: 61% and 69% that its February and April 2027 dates slip again, realistically back around October and December 2027 (slow-release form, several packs short, already long-running).

## The method

**Labels.** For every pack that was short in Keenable's stored copy (captured May 2026), we compare its end date with the live page today. A pack **slipped** if the same notice is still listed with an end date more than 14 days later. If it is no longer listed it **resolved**; if a new notice started after the old end date it **recurred**. Neither counts as a slip.

**Slip probability** (`model.py`). A small logistic regression on facts known when the forecast is made:
- shortage age;
- dosage form;
- how many packs of the product are short;
- whether interchangeable or same-substance products are listed as available;
- parallel import;
- a month-end end date;
- the company's shrunk slip rate, learned only from training labels.

Features are standardised; L2 = 30 was chosen by an earlier brand-grouped cross-validation (1, 3, 10, 30, 100 tried), so the result is slightly optimistic. Days left and announced length are left out on purpose: "slipped" is observed as "still listed today with a later date", so they partly encode how the label is measured. Dropping them cost almost nothing. Each forecast lists its three biggest drivers in plain words.

**Slip size and evidence** (`estimator.py`). The expected slip is the median slip, shrunk by company and brand. If the probability is 50% or more, the realistic end is the official end plus that slip. Between 35% and 50% the date is shown as uncertain, with `end_if_slips`. The evidence lists past slips by age band, brand and company, with source URLs. Rule R8: a slip call with no age, company or brand evidence abstains and shows the official date.

## In the app (Supabase)

`python -m predict.publish` trains on the committed labels and scores **every active human-medicine shortage in the Fimea register** (`pack_index`, 666 packs on 3 Dec 2026), not just the pages we labelled. The page features are rebuilt from the register (`register.py`):

| Page feature | Register equivalent |
|---|---|
| product name and form | `name` + `form` |
| parallel import | `parallel_import` |
| packs short on the page | short packs with the same name and form |
| interchangeable products available | on-market packs in the same substitution group that are not short |
| same-substance products available | other products with the same substances, outside that group, not short |
| company | marketing-authorisation holder, matched by its first distinctive word (`ratiopharm` → Teva) |

Checked against the page path: start and end dates agree exactly; differences come from pages with no company line or no alternatives block. It writes one `model_run` (kind `slip`; `metrics` holds `measured`, `backtest` and `calibration`) and its `forecast` rows in one SQL statement, so the app never sees a run without forecasts. `predicted_end` is the official end unless the slip probability is at least 50%. Abstained (R8) packs get no row. The app shows the newest slip run; rollback is deleting that run.

Each forecast row also carries an `explanation` (migration 0008): the top drivers in plain words, the evidence behind them (slips by age band, brand and company, with Pharmaca Fennica sources) and the rationale. Only what the model and its labels say; nothing is generated. The pack page shows it as **Why we expect this**, next to **What to do**: a rule in `web/lib/duration.ts` that maps the realistic return date to short (≤ 30 days: bridge the gap), medium (≤ 90: switch within the rules) or long (> 90: start the prescriber note now), plus who to contact (patients whose next refill falls before that date, filtered in the pharmacy's own system; Shortcast stores no patient data). The shelf cards show the same bucket, and `/track-record` shows the measured slips, backtest and calibration.

Register attributes (EU-critical, mandatory reserve, substitution group, ATC group, biologic, years on market) were tried as extra features: none changed the grouped backtest by more than noise (best: Brier 0.1564 → 0.1545, same AUC), so they are left out.

## Forecast contract

```json
{
  "product": "KETIPINOR depottabletti", "package": "50 mg 100 fol", "company": "ORION OYJ ORION PHARMA",
  "country": "FI", "official_end": "2027-04-19", "realistic_end": "2027-07-30", "end_if_slips": "2027-07-30",
  "slip_probability": 0.62, "expected_slip_days": 102,
  "days_until_realistic_end": 239, "duration_bucket": "long", "abstained": false,
  "rationale": "Official end 2027-04-19; realistically 2027-07-30 (62% chance it slips, ...)",
  "evidence": [{"text": "ORION OYJ ORION PHARMA: 5 of 8 earlier end dates moved later", "sources": ["https://pharmacafennica.fi/..."]}],
  "n": {"age_band": 47, "brand": 4, "company": 33, "global": 359},
  "source_url": "https://pharmacafennica.fi/spc/2955617", "start": "2025-12-08", "quote": "- 50 mg 100 fol 08.12.2025 - 19.04.2027"
}
```
(The numbers above show the shape only. Run the forecast for real values.)

`duration_bucket` drives the action and the Heads-up call script: **short** ≤ 30 days (set a pack aside), **medium** ≤ 90 days (another pack or strength), **long** > 90 days (new prescription via the doctor).

## Limits (say these out loud)

- One before/after capture pair per page, so the "track record" in the backtest is concurrent with the forecast, not strictly earlier.
- A shortage that slipped and then ended before today counts as "resolved", so the slip rate is a **lower bound**.
- The sample is the pages Keenable had stored in May, not a random sample of all Fimea notices.
- Snapshots store only the shortage excerpt of each page (`pf_parse.excerpt`), not the full monograph.
- The stored capture date comes from the search hit's `acquired_at`, because fetch does not return one.
- `fetch` with `max_age_hours: -1` returns Keenable's *newest* stored copy, which can be newer than the search hit's date. Stored copies in the newer page format are skipped (2 pages).
- The same pack can appear on two Pharmaca Fennica pages (old and new page ids). Labels are deduplicated on (pack, start, end).
