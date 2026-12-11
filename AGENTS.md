# AGENTS.md

Notes for people and coding agents working in this repo. The [README](README.md) explains what Shortcast is and how to run it.

## Layout

- `web/`: the Next.js app (landing page, `/app`, public pages, CREEM checkout and webhooks).
- `pipeline/`, `predict/`, `predict_ch/`, `early_warning/`: Python jobs that load shortage data, call Keenable and publish forecasts.
- `rag/`, `resolver/`: the Swiss rules assistant and shortage resolver.
- `billing/`: CREEM products defined as code.
- `supabase/migrations/`: the database schema. Apply with `make migrate`.
- `evals/`: eval sets for the model prompts (`make eval-test` runs without API calls).
- `docs/`: decisions, course notes and the README figures (`docs/readme/`).

The `Makefile` lists every job with a one-line comment.

## Rules

- **Secrets** live only in `.env` (gitignored). `.env.example` lists the names with empty values. Never commit a key.
- **Slip forecast:** publish slip runs only with `make slip-publish` (`predict/`). The app shows the newest slip `model_run`, and a database trigger (migration 0007) rejects slip runs from anywhere else. Don't drop or work around it.
- **Decisions:** when you make a non-obvious decision, add a line to [`docs/DECISIONS.md`](docs/DECISIONS.md) (decision, why, rejected alternative), and follow the ones already there.
- **README:** keep it current when you change what the product does, how Keenable or CREEM is used, or how to run it. Credit new libraries, APIs and models in its Credits section.
- Prefer the official SDKs and MCP servers where they exist.
