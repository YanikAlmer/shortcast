PY := .venv/bin/python

.PHONY: setup migrate fimea signals history forecast surge surge-backtest surge-backtest-ch backtest nightly test dev slip-backtest slip-publish-dry slip-publish test-predict bfarm-copy fimea-scoreboard eval eval-smoke eval-test daily-status

setup:            ## Python venv + web dependencies
	python3 -m venv .venv && .venv/bin/pip install -q -r pipeline/requirements.txt
	cd web && npm install

migrate:          ## Apply supabase/migrations to the database in DATABASE_URL
	$(PY) pipeline/migrate.py

fimea:            ## Download today's Fimea register + shortage file, load, diff against yesterday
	$(PY) pipeline/ingest_fimea.py

signals:          ## Keenable search + Time Machine + Monitors → Claude extraction → signals linked to products
	$(PY) pipeline/keenable_signals.py --limit 300

history:          ## Keenable Time Machine versions of availability pages → return-date observations
	$(PY) pipeline/keenable_history.py --limit 400 --versions 20

forecast:         ## Train and backtest the onset and slip forecasts as dry runs; writes nothing (ARC-103)
	$(PY) pipeline/forecast_onset.py
	$(PY) -m predict.publish --dry-run
# Publishing is a separate, explicit step: onset with `pipeline/forecast_heavy.py --publish` (the live run 17 came from it),
# slip with `make slip-publish`. pipeline/forecast_slip.py is parked until ARC-24 (too few non-slip labels); not run here.

surge:            ## THL weekly cases via Keenable → illness surge forecast (flu, RSV, COVID) → sell-out dates in the app
	$(PY) pipeline/forecast_surge.py

surge-backtest:   ## Offline walk-forward backtest of the illness model from the committed THL file; writes nothing
	python3 pipeline/forecast_surge.py --thl pipeline/fixtures/thl_weekly.csv --dry-run

surge-backtest-ch: ## Switzerland: BAG download (experiments/tslm/fetch_idd.py) → backtest at 2 and 4 weeks, national + cantons; writes nothing
	python3 pipeline/forecast_surge.py --source bag --dry-run --cantons

backtest: forecast ## Same as forecast; prints the backtest metrics

nightly: fimea signals history surge ## Fimea, Keenable signals and history, illness surge; no onset or slip publish since ARC-103

test:
	python3 -m unittest pipeline/test_surge_model.py
	python3 -m unittest pipeline/test_surge_horizon.py
	python3 -m unittest pipeline/test_extract.py
	python3 -m unittest pipeline/test_keenable_signals.py
	python3 -m unittest discover -s billing/tests -t .
	python3 -m unittest discover -s evals/tests -t .
	cd web && npx vitest run

dev:
	cd web && npm run dev

# Slip forecast from Keenable page history (predict/, Python standard library only)
slip-backtest:    ## Offline backtest from the committed labels in data/
	python3 -m predict.backtest

slip-publish-dry: ## Score today's active shortages from Supabase, write nothing
	python3 -m predict.publish --dry-run

slip-publish:     ## Publish one slip model_run + forecasts (the app shows the newest slip run)
	python3 -m predict.publish

test-predict:
	python3 -m unittest discover -s predict/tests -t .

# CREEM products as code (billing/, Python standard library only). Local webhooks: `creem listen` (DECISIONS 15:40)
.PHONY: creem-products creem-products-sync

creem-products:      ## Print the products defined as code (dry run of the sync when no CREEM_API_KEY)
	python3 -m billing.catalog --sync --dry-run

creem-products-sync: ## Upsert the products to CREEM test mode; prints CREEM_PRODUCT_PHARMACY / CREEM_PRODUCT_CREDITS
	python3 -m billing.catalog --sync

ch-fetch: ch-fetch-daily ## Same as ch-fetch-daily

ch-fetch-daily:   ## Switzerland: today's BWL cube → data/ch/bwl/daily/<date>/, merged into data/ch/bwl/ without dropping anything; run daily
	.venv/Scripts/python -m predict_ch.fetch_bwl

ch-register-monthly: ## Switzerland: this month's Swissmedic register (opendata.swiss) → data/ch/early_warning/raw/monthly/swissmedic_ogd_<export date>.zip; run monthly
	.venv/Scripts/python -m early_warning.swissmedic_ogd

ch-rag-build:     ## Switzerland: rules assistant, raw copies → chunks → embeddings → ch_rag_* tables (rag/README.md)
	.venv/Scripts/python -m rag.corpus verify
	.venv/Scripts/python -m rag.build all

ch-rag-test:      ## Switzerland: rules assistant unit tests (chunker, fusion, quote check, picker, condition check, local service)
	.venv/Scripts/python -m unittest discover -s rag/tests -t .

ch-resolver-test: ## Switzerland: shortage resolver unit tests (plan, rules, workflow, agent loop, scoring); no model, no database
	.venv/Scripts/python -m unittest discover -s resolver/tests -t .

ch-resolver-mcp:  ## Switzerland: the resolver's six read-only tools as a local MCP server on stdio (started by an MCP client; resolver/README.md)
	.venv/Scripts/python -m resolver.mcp_server

ch-resolver-publish: ## Switzerland: the workflow's plan for every watched pack → ch_resolver_run, ch_resolver_plan (--dry-run: python -m resolver.publish --dry-run)
	.venv/Scripts/python -m resolver.publish

rules-serve:      ## Switzerland: rules assistant as a local service on 127.0.0.1:8787 for the app's /app/rules (set RAG_SERVICE_URL)
	.venv/Scripts/python -m rag.serve

ch-duration:      ## Switzerland: duration labels, baselines, model and backtest → data/ch/duration_backtest.json
	.venv/Scripts/python -m predict_ch.duration

# Early warning (early_warning/): dated copy of BfArM's shortage list; not scheduled (see early_warning/fetch_bfarm.py)
bfarm-copy:       ## Save today's copy of Germany's shortage list to data/ch/abroad/de/
	$(PY) -m early_warning.fetch_bfarm

# Fimea file history (fimea_history/): today's copy + scoreboard of onset run 17 / slip run 18, one log row per copy date
fimea-scoreboard: ## Fetch today's Fimea file if missing, score the pinned forecasts, append to fimea_history/scoreboard_log.csv
	$(PY) -m fimea_history.daily

# Daily jobs (Windows scheduled tasks shortcast-fi-daily, -fimea-copy, -bwl-daily; logs in data/logs/ of the main checkout)
daily-status:     ## One line per daily job: last run, failed or not, what it left; exit 1 if one failed or is a day late. Reads only (--no-db: no database)
	.venv/Scripts/python tools/daily_status.py

# Evals (evals/): language-model parts of the product, one results table in evals/RESULTS.md
eval:             ## Run every eval set (8 runs per case) and rewrite evals/RESULTS.md; calls the Anthropic API
	$(PY) -m evals

eval-stored:      ## Recompute every stored row of evals/RESULTS.md from its result file; no model call
	$(PY) -m evals --stored

eval-render:      ## Rewrite evals/RESULTS.md from evals/results.json; nothing computed
	$(PY) -m evals --render

eval-smoke:       ## First 3 cases of each set, 1 run each; leaves RESULTS.md alone
	$(PY) -m evals --limit 3

eval-test:        ## Unit tests for the runner and scorers, no API calls
	$(PY) -m unittest discover -s evals/tests -t .
	cd web && npx vitest run evals
