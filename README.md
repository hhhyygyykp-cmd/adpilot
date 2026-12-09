# AdPilot

An AI advertising agency app. Customers describe what they want to promote. AdPilot stores the business, interprets the brief, and (in later phases) generates ads.

Phase 1–2 in this tree: accounts, business profiles, conversational briefs. No Runway or paid media calls.

## iPhone app (Xcode)

Open `ios/AdPilot.xcodeproj` in Xcode and press Run. The app talks to the live AdPilot server.

Customers connect their own Instagram for analysis with a second Facebook Login for Business configuration (`META_CUSTOMER_CONFIGURATION_ID`). Required permissions are `instagram_basic` and `instagram_manage_insights`. Meta may lock `instagram_manage_messages` on; AdPilot keeps that connection and does not call messaging or submit it for App Review. Do not add `instagram_content_publish`, and do not reuse the agency configuration. The customer OAuth redirect is `https://adpilot.apps.grok.bot/api/instagram/customer/callback`, and the app returns to `adpilot://instagram-customer`.

Sign in as an administrator and use the Queue tab to connect the one publishing account @adpilot.ae. That connection stays on Facebook Login for Business. Nothing is posted until the customer approves the ad and an administrator authorizes it.

Agency Instagram uses Meta Unified Login (Facebook Login for Business with a configuration id). The OAuth callback is exactly `https://adpilot.apps.grok.bot/api/admin/instagram/callback`, and the app returns to `adpilot://instagram`. Do not reuse `META_CONFIGURATION_ID` for customers.

Optional Instagram secrets (add in Cursor secrets, never paste values into chat):

- `META_APP_ID` — Meta app ID
- `META_APP_SECRET` — Meta app secret
- `META_CONFIGURATION_ID` — agency publishing configuration id only
- `META_CUSTOMER_CONFIGURATION_ID` — second configuration id for customer analysis only (`instagram_basic` and `instagram_manage_insights`)
- `META_PUBLIC_ORIGIN` — must be `https://adpilot.apps.grok.bot` (OAuth redirect origin and the public HTTPS origin Instagram uses to fetch creatives)

## Run locally

```bash
npm install
env -u DATABASE_URL npm run dev
```

Open http://127.0.0.1:3000

When `DATABASE_URL` is unset the app uses PGlite (file-backed under `data/pglite`). Production Postgres is provisioned on publish via `cursor-app.json`.

Optional:

- `ADMIN_EMAILS` — comma-separated emails of trusted administrator accounts. Configure only existing accounts you control. Public signup cannot register a reserved address.
- Paid media generation requires account approval in **Admin → Customers**. Signup remains open and new accounts start with paid generation disabled.
- Hosted Postgres connections verify the certificate and hostname. Keep the hosting provider's trusted CA configuration available to the app and migration process.
- `OPENAI_API_KEY` — optional LLM interpretation; without it a structured conversation engine is used
- `FAL_GLOBAL_BUDGET_USD` — optional ceiling for all fal spend on this server (defaults to the per-account testing budget so extra signups cannot multiply cost)
- `FAL_TEST_BUDGET_MODE=unlimited` — turns off both the per-account and shared testing caps. Generated media is still billed to the fal account configured on the server.

## Scripts

- `npm run dev` — development server
- `npm run build` — Next.js build, then `scripts/migrate.mjs` when `DATABASE_URL` is set
