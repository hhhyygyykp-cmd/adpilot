# AdPilot

An AI advertising agency app. Customers describe what they want to promote. AdPilot stores the business, interprets the brief, and (in later phases) generates ads.

Phase 1–2 in this tree: accounts, business profiles, conversational briefs. No Runway or paid media calls.

## iPhone app (Xcode)

Open `ios/AdPilot.xcodeproj` in Xcode and press Run. The app talks to the live AdPilot server.

Customers connect their own Instagram with Instagram Login (`www.instagram.com`). That connection reads the account and its posts for analysis. It does not use Facebook Login, does not request publishing permission, and cannot publish. The customer OAuth redirect is the existing `https://adpilot.apps.grok.bot/api/instagram/customer/callback`, and the app returns to `adpilot://instagram-customer`.

Sign in as an administrator and use the Queue tab to connect the one publishing account @adpilot.ae. That connection stays on Facebook Login for Business. Nothing is posted until the customer approves the ad and an administrator authorizes it.

Agency Instagram uses Meta Unified Login (Facebook Login for Business with a configuration id). The OAuth callback is exactly `https://adpilot.apps.grok.bot/api/admin/instagram/callback`, and the app returns to `adpilot://instagram`. Do not reuse `META_CONFIGURATION_ID` for customers.

Optional Instagram secrets (add in Cursor secrets, never paste values into chat):

- `META_APP_ID` — Facebook app id for the agency publishing login only
- `META_APP_SECRET` — Facebook app secret for the agency publishing login
- `META_CONFIGURATION_ID` — Unified Login configuration id (`config_id`) for the agency account only
- `META_PUBLIC_ORIGIN` — must be `https://adpilot.apps.grok.bot` (OAuth redirect origin and the public HTTPS origin Instagram uses to fetch creatives)
- `INSTAGRAM_APP_ID` — Instagram App ID from Instagram → API setup with Instagram login → Business login settings. Not `META_APP_ID`.
- `INSTAGRAM_APP_SECRET` — Instagram App Secret from that same screen

On that Instagram Login screen, the OAuth redirect URI must be exactly `https://adpilot.apps.grok.bot/api/instagram/customer/callback`.

## Run locally

```bash
npm install
env -u DATABASE_URL npm run dev
```

Open http://127.0.0.1:3000

When `DATABASE_URL` is unset the app uses PGlite (file-backed under `data/pglite`). Production Postgres is provisioned on publish via `cursor-app.json`.

Optional:

- `ADMIN_EMAILS` — comma-separated administrator emails (never auto-promotes the first user)
- `OPENAI_API_KEY` — optional LLM interpretation; without it a structured conversation engine is used
- `FAL_GLOBAL_BUDGET_USD` — optional ceiling for all fal spend on this server (defaults to the per-account testing budget so extra signups cannot multiply cost)

## Scripts

- `npm run dev` — development server
- `npm run build` — Next.js build, then `scripts/migrate.mjs` when `DATABASE_URL` is set
