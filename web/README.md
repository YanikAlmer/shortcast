# Shortcast web app

The Next.js app: the pharmacy UI (`app/app/`), billing (`lib/credits.ts`, `lib/creem*.ts`), rules (`lib/rules.ts`) and the server routes. How to run the whole project is in the [root README](../README.md).

This file covers **patient contact** (`lib/comms/`, [ARC-12](https://linear.app/arctic-hack/issue/ARC-12)): the automatic connection between a pharmacy and the people it serves, by phone call and by WhatsApp.

- **Heads-up.** The pharmacist taps "Notify regular patients". Each opted-in patient gets a call or a WhatsApp message, whichever they chose at the counter. The opening is a fixed script. If the patient asks something, an AI agent answers.
- **Stock questions.** Anyone can phone or message the pharmacy and ask whether a medicine is in stock. The agent checks the pharmacy's shelf counts and answers yes or no.

## How it fits together

| Piece | Does |
|---|---|
| `lib/comms/scripts.ts` | The four Heads-up openers and their two choices each. No model writes these |
| `lib/comms/guard.ts`, `reply-guard.ts` | Rule R12 (may this opener go out?) and rule R13 (may the agent say this?) as tested functions |
| `lib/comms/tools.ts` | What the agent can do: `check_stock`, `shortage_status`, `confirm_pickup`, `request_callback`, `remind_later`. Voice and text use the same code |
| `lib/comms/heads-up.ts` | Sends a Heads-up: rule check, one credit, call or message, refund if it could not be placed |
| `lib/comms/callbacks.ts`, `reminders.ts` | The call backs the agent promised, listed on `/app/patients` with a "done" button; the reminder a patient asked for, sent by the notify cron a week later |
| `lib/comms/whatsapp.ts`, `text-agent.ts` | One incoming WhatsApp message → one reply, written by Claude and checked against R13 before it is sent |
| `lib/comms/voice.ts` | Before an inbound call (which pharmacy, which greeting) and after any call (audit, outcome, text fallback, delete the transcript) |
| `lib/comms/providers.ts` | The only file that talks to ElevenLabs and Twilio |
| `app/api/heads-up`, `agent-tools`, `webhooks/voice`, `webhooks/whatsapp`, `voice/web-call`, `cron/purge`, `cron/notify` | The routes |
| `app/call/[pharmacyId]` | The browser call to the front desk, for callers while the pharmacy has no phone number |
| `scripts/setup-voice.ts` | Creates the two ElevenLabs agents, their tools, the phone number (if any) and the webhooks from code |
| `app/app/stockup`, `lib/stockup.ts`, `components/stockup-view.tsx` | The Swiss stock-up list (early-warning task E6): reads the weekly `ch_stockup_item` rows from `early_warning/stockup.py` and turns each into a draft quantity through rule R5. The page's words are in `lib/i18n.ts` (`stockup`, German for Switzerland); the reason sentences come from Python in English and `lib/ch-de.ts` turns the ones it recognises into German; a pharmacy without its own Swiss list sees the labelled demo pharmacy. See [`early_warning/README.md`](../early_warning/README.md) |

Credits come from the same `credit_ledger` CREEM fills: 1 per Heads-up contact, 1 per inbound conversation that checks stock.

## Run it

Keys: the same `.env` as the rest of the app (names in [`.env.example`](../.env.example)). The scripts in `scripts/` read the repo-root `.env` themselves.

```bash
npm install
npm test             # all web tests; the comms integration tests are skipped without TEST_SUPABASE_*
npm run typecheck
```

The database needs migrations 0011–0013 from [`supabase/migrations/`](../supabase/migrations/) (applied to the team project on 3 Dec).

### Full tests against a database

The comms integration tests (48 in `lib/comms/comms.integration.test.ts`; 140 database-backed tests in twelve `*.integration.test.ts` files in all, counted on 9 Dec 2026) run the whole flow with fake phone providers against a real Postgres. Point them at a **local or throwaway** Supabase that has the migrations and the register rows; they create and delete their own pharmacies.

```bash
TEST_SUPABASE_URL=… TEST_SUPABASE_SECRET_KEY=… TEST_SUPABASE_PUBLISHABLE_KEY=… npm test
```

With the local test stack running (Supabase in Docker, project `shortcast-comms-test`, every migration applied, register loaded), its settings are in the gitignored `.env.test.local` in the repo root: `set -a; . ../.env.test.local; set +a; npx vitest run` (Git Bash, from `web/`).

### Try the text agent without a phone

Needs `ANTHROPIC_API_KEY`, `COMMS_SECRET` and the Supabase keys. It uses the real agent and the real database, and prints each reply with its R13 checks instead of sending it.

```bash
npx tsx scripts/seed-demo.ts --owner <demo user email> --whatsapp-line +14155238886 --credits 20
npx tsx scripts/try-text-agent.ts <pharmacy id> "Do you have Burana 200 mg?" "Can someone call me back?"
```

### Go live with calls and WhatsApp

1. Give the app a public https address (`cloudflared tunnel --url http://localhost:3000`, or deploy to Vercel) and put it in `PUBLIC_BASE_URL`. Set `COMMS_SECRET` to a long random string.
2. Twilio: fill `TWILIO_ACCOUNT_SID` and `TWILIO_AUTH_TOKEN`. No number needs buying: verify a phone under Phone Numbers → Verified Caller IDs and put it in `TWILIO_CALLER_ID` (Heads-up calls show it), and allow the countries you call under Voice → Geo permissions. If you do have a number, put it in `TWILIO_VOICE_NUMBER` instead and ElevenLabs dials and answers on it. In the WhatsApp sandbox settings, set "When a message comes in" to `<PUBLIC_BASE_URL>/api/webhooks/whatsapp`, and send the sandbox's join code from each demo phone.
3. ElevenLabs: fill `ELEVENLABS_API_KEY`, then `npm run setup:voice`. It writes the agent, phone-number and webhook-secret values into `.env`. Run it again whenever `PUBLIC_BASE_URL` changes.
4. `npx tsx scripts/seed-demo.ts --owner <email> --voice-line <Twilio number, if any> --whatsapp-line +14155238886 --call <phone that should ring> --text <phone on WhatsApp> --credits 20`
5. Signed in as the pharmacy: `POST /api/heads-up` with `{ "vnr": "384498", "script": "set_aside" }`.
6. Without `TWILIO_VOICE_NUMBER`, callers use `<PUBLIC_BASE_URL>/call/<pharmacy id>`: a browser call to the same front-desk agent.

**Limits on the public call link (ARC-96).** Anyone with the link can start a browser call, so the server counts them in the `conversation` table: one caller (network address, kept only as a keyed hash that changes daily) may start 8 calls in 10 minutes and 20 in an hour, one pharmacy's link takes 20 in 10 minutes and 40 in an hour (`WEB_CALL_LIMITS` in `lib/comms/config.ts`). Over the limit the route answers 429 with `Retry-After` and the page shows when to try again. The stock line charges one pharmacy at most 12 credits an hour and 40 a day (`STOCK_LINE_HOURLY_CAP`, `STOCK_LINE_DAILY_CAP`); past that the agent offers the pharmacist's call back.

**Who can be contacted (ARC-96).** A real number is called or messaged only when the pharmacy holds credits it paid for (plan or credit pack) and the number starts with the dial code of `COMMS_COUNTRY` (`COMMS_DIAL_CODES` overrides, for example `+358,+41`). Bonus credits from stock-out reports reach demo patients only. Also restrict Twilio itself to the countries you serve: Twilio console, Voice, Settings, Geo permissions, and Messaging, Settings, Geo permissions.

**Calls in German.** Set `COMMS_LANG=de` (and `COMMS_COUNTRY=Switzerland` for a Swiss pharmacy) in `.env` and in the deployment, put a German voice from the ElevenLabs voice library in `ELEVENLABS_VOICE_ID`, and run `npm run setup:voice` once. The agents, their prompts and tool descriptions, the first message and the identity question are then German, and the server answers calls and checks identity in German too. Change `COMMS_LANG` only together with a new `setup:voice` run, or a German opener meets an English agent. `npm run setup:voice -- --dry-run` prints what would be sent and sends, reads and writes nothing. On the first test call, check that the agent says the identity question word for word, that a plain "Ja, das bin ich" opens the briefing and "Ja, ich bin seine Frau" does not, and whether the briefing opens on the first yes. If the caller has to say yes twice, ElevenLabs' running transcript does not yet hold the caller's last turn when the tool runs (open since ARC-72). Also check that "KI" is pronounced as letters and that medicine names are understood.

Live so far (3 Dec): agents and webhooks created, the browser call token and the stock tool checked through a tunnel against the team database. The Heads-up phone call itself is still untested: the verified caller ID can't call itself. See "Known limitations" in the [decision log](../docs/DECISIONS.md) before calling Finnish numbers.

## Credits

See the [root README](../README.md#credits).

## Hosting on Vercel

Nothing in the patient-contact code depends on a local machine; the tunnel is only for local runs.

1. Deploy `web/` (root directory `web`). `vercel.json` schedules the two cron routes.
2. Copy every variable from `.env` into the Vercel project, and set `PUBLIC_BASE_URL` to the deployment's https address. `CRON_SECRET` must be set: Vercel sends it to the cron routes.
3. On your own machine, put the same `PUBLIC_BASE_URL` in `.env` and run `npm run setup:voice`. It points the ElevenLabs tools and webhooks at the deployment. The agents answer for one address at a time, so run it again to switch back to a local tunnel.
4. For the Twilio WhatsApp sandbox, set "When a message comes in" to `<PUBLIC_BASE_URL>/api/webhooks/whatsapp`.
