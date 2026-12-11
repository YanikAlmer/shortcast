# billing/: CREEM products as code

The money flow lives in the app: checkout (`web/app/actions.ts` → `web/lib/creem.ts`), the signed webhook
(`web/app/api/creem/webhook`, with what each event grants in `web/lib/creem-events.ts`) and the append-only credit
ledger (`web/lib/credits.ts`, `web/lib/settle.ts`). This folder defines the CREEM products in code and syncs them
to test mode (Python standard library only).

| Command | What it does |
|---|---|
| `make creem-products` | Prints the catalog and asks CREEM what a sync would change (`?dry_run=true`; offline it prints the request bodies) |
| `make creem-products-sync` | Upserts the products by `external_id` to `https://test-api.creem.io` and prints product IDs for the app's env |

| Product | Price | Credits (granted by the app's webhook) |
|---|---|---|
| Shortcast Pharmacy (`shortcast-pharmacy-monthly`) | €49 / month per location, VAT on top | 100 per location on every `subscription.paid` |
| Shortcast shortage signals API pack (`shortcast-marketplace-signals-50`) | €19 one-time | 50 API requests per order on `marketplace.grant.requested` |
| Shortcast credit pack (`shortcast-credit-pack-50`) | €19 one-time | 50 per pack on `checkout.completed` |

The products carry no CREEM `customerCredits` feature, so CREEM never grants a second time; `billing/tests` checks
that the amounts match `web/lib/creem-events.ts`. Local webhooks during development: the official `creem listen`
CLI forwarding to `/api/creem/webhook` (see `docs/DECISIONS.md`).

Run through this code against CREEM test mode on 3 Dec 2026: the product sync (both products, ids returned).
A real checkout paid with a test card and its signed `subscription.paid` / `checkout.completed` webhooks were
also run that day, but through the Python prototype, not through the app's route. Cloudflare in front of
`test-api.creem.io` rejects Python's default user agent (error 1010), so `creem.py` sends its own. The live host
`api.creem.io` is refused in code.

## Running the purchase locally

Checked through the app on 5 Dec 2026 (branch `ui/arcy-pollen`): the €19 credit pack bought with the test card
`4111 1111 1111 1111`, `checkout.completed` forwarded by the CLI and answered 200, 50 credits in the ledger.

1. In `web/.env.local`: `CREEM_API_KEY` (a `creem_test_…` key), `CREEM_PRODUCT_PHARMACY` and `CREEM_PRODUCT_CREDITS`
   (the ids `make creem-products-sync` prints), `CREEM_WEBHOOK_SECRET` and `APP_URL`. Without the two product ids the
   buttons on Plan & credits are disabled.
2. Webhooks, no tunnel needed: `CREEM_API_KEY=… npx @creem_io/cli listen --forward-to http://localhost:3000/api/creem/webhook`.
   It prints the signing secret to put in `CREEM_WEBHOOK_SECRET`. To keep one secret across runs, reuse the store's
   CLI endpoint with `--webhook <its id>` (`npx @creem_io/cli webhooks list`). Only one listener receives each event, so
   two teammates listening on the same endpoint take each other's webhooks.
3. `APP_URL` is where CREEM sends the browser back. Its test API accepts `http://localhost:3000` and port-less names
   such as `https://your.domain`, and refuses bare IP addresses and any other host with a port (400 "URL must be
   valid"). The app then shows "checkout could not be started". Opening a local run from another device by IP:
   see `web/scripts/creem-return.mjs`.

## Checkout options and auto-refill

- **Affiliates.** Set up a CREEM Affiliate Hub program for the Shortcast products and invite a partner. Use `/ref?code=AFF...` on the Shortcast site with the partner's CREEM affiliate code. The referral stays available across sign-in, and a buyer can clear it on the billing page. CREEM handles attribution and commissions.
- **Discounts.** Create an eligible code in the CREEM test store. Enter it on either Shortcast checkout form or in CREEM's hosted checkout. CREEM validates product eligibility and applies the discount.
- **Free trials.** Set `CREEM_TRIAL_DAYS=7` to offer a 7-day trial to pharmacies without a prior subscription. Leave the CREEM product's default trial off to keep a regular subscribe option. The card is verified during checkout, watchlist access starts when CREEM reports the trial, and action credits start with the first paid period.
- **Locations.** New subscriptions accept 1–50 locations. Active subscribers can change their count under Plan & credits. CREEM applies the new quantity without a mid-cycle charge. The next bill and paid credit grant use the new quantity.
- **Auto-refill.** Apply migration `0019_billing_auto_refill.sql`. Enable CREEM Card-on-file Charges for the store and **Auto top-ups** on the €19 credit pack in CREEM. Add the permission for saved-card charges to the API key and set `CREEM_AUTO_REFILL=1` plus `CRON_SECRET`. A pharmacy must buy a credit pack with a card through CREEM and authorize refills under Plan & credits. The daily `/api/cron/billing-refill` job checks for balances from 0 through 5 and requests at most one €19 plus tax charge per pharmacy every 32 days. A failed or uncertain attempt consumes that window. Only the signed `checkout.completed` webhook grants the 50 credits. Customers can disable future requests in the app.

## Agentic Marketplace

1. Apply migrations with `make migrate`. Deploy with the API pack product ID in `CREEM_PRODUCT_MARKETPLACE`, a stable random `MARKETPLACE_KEY_SECRET` of at least 32 bytes, and the matching `CREEM_WEBHOOK_SECRET`. Use distinct secrets for test and live deployments. Retain the marketplace secret so provisioning retries can return the same key.
2. Use `make creem-products-sync` to create the test-mode catalog. For a live listing, create the equivalent one-time product in the approved live store with no delivery add-ons. Configure `/api/creem/webhook` to receive `marketplace.grant.requested`.
3. Choose APIs and seller-issued keys in the CREEM listing. Submit for review with these key instructions, replacing the example base URL.

    ```json
    {
      "envNames": ["SHORTCAST_API_KEY"],
      "baseUrl": "https://shortcast.example/",
      "auth": { "header": "Authorization", "template": "Bearer {{SHORTCAST_API_KEY}}" },
      "check": { "method": "GET", "path": "/api/marketplace/shortage" },
      "balance": { "method": "GET", "path": "/api/marketplace/shortage" }
    }
    ```

Call `GET /api/marketplace/shortage?vnr=123456` with the bearer key. A known VNR uses one request and returns the Fimea shortage flag and recent Keenable-backed source metadata. Checking the key and balance is free. Review keys can check their balance.

A lookup returns up to 10 signals, newest first:

```json
{
  "vnr": "123456",
  "in_shortage": true,
  "signals": [
    {
      "kind": "foreign_shortage",
      "country": "FR",
      "published_at": "2026-12-01T08:00:00.000Z",
      "expected_end": "2027-03-31T00:00:00.000Z",
      "expected_end_precision": "month",
      "source_url": "https://ansm.sante.fr/disponibilites-des-produits-de-sante/medicaments",
      "official": true
    }
  ],
  "requests_remaining": 49
}
```

`expected_end` is the announced return date, or null. A source that names only a month or a quarter is stored as the last day of that period, so the date is never earlier than announced. `expected_end_precision` says how much of the date the source stated: `day`, `month` or `quarter`. It is null when there is no `expected_end`, and for older signals that were stored without it. Read a date with a null precision as approximate.

`in_shortage` says whether the pack is on Fimea's shortage list in the newest daily copy of it.

CREEM adds another allowance to the same grant on a top-up. A top-up refund removes the unused requests from that order. A full refund or chargeback of the original purchase disables the key.

[CREEM seller-access and review instructions](https://docs.creem.io/features/agentic-marketplace)
