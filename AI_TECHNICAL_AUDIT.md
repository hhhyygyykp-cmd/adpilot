# AI technical audit

Read-only audit of `hhhyygyykp-cmd/adpilot` at `origin/main`. The live app is https://adpilot.apps.grok.bot. This audit read the Next.js API, the SwiftUI client, migrations, and tests. It did not edit application code, call fal.ai or OpenAI, post to Instagram, or read environment values.

A feature described from code and tests is not a production verification. Classification is in section 9.

Prompt text is in `CURRENT_AI_PROMPTS.md`. Step-by-step traces and the two mermaid diagrams are in `AI_PIPELINE_FLOW.md`. Findings and recommendations are in `AI_ISSUES_AND_ROOT_CAUSES.md`.

---

## 1. Architecture

### Stack

| Layer | What the repo uses |
| --- | --- |
| Web | Next.js `16.4.5`, React `19.3.0`, Tailwind CSS 4 (`package.json`) |
| iPhone | SwiftUI in `ios/AdPilot/`. `APIClient.swift` calls this API. There is no on-device model. |
| API | Route handlers under `src/app/api/**/route.ts`. `src/proxy.ts` `proxy` redirects unsigned page requests for `/create`, `/ads`, `/business`, `/account`, and `/admin` to `/login`. |
| Database | Postgres via `pg` when a database URL is set. Otherwise PGlite under `data/pglite` (`src/lib/db.ts` lines 27–44). `cursor-app.json` asks for hosted Postgres. Schema is SQL files in `migrations/`, applied by `scripts/migrate.mjs` and by `ensureSchema` on boot. |
| Files | `media_objects.bytes` in Postgres, with a best-effort copy under `data/uploads` (`src/lib/storage.ts` lines 58–77). Uploads are jpeg, png, webp, gif, max 8 MB. Generated files may be mp4 or webm, max 80 MB. |
| Image/video CPU | `sharp` for still layout. `ffmpeg-static` for Reel layout (`compose-video.ts`). |
| Paid media | `@fal-ai/client` only. |
| Language models | `fetch` to `https://api.openai.com`. No SDK. |

`README.md` lines 3–5 still say phase 1–2 has no paid media calls. The code does call fal.ai. Runway is not imported anywhere. The only Runway string is that README sentence.

### Folder structure

- `src/app/` — pages (`/`, `/create`, `/business`, `/ads`, `/account`, `/admin/*`, `/reels`) and API routes.
- `src/lib/agent/` — campaign planner: knowledge, strategies, tools, orchestrator, chat tools.
- `src/lib/conversation/` — business chat, brief field extraction, OpenAI brief extractor.
- `src/lib/media/` — fal client, prompts, Sharp, ffmpeg.
- `src/lib/instagram/` — customer analysis OAuth and agency publish OAuth.
- `src/lib/queries/` — businesses, campaigns, creatives, catalog, memory.
- `ios/AdPilot/` — the phone UI that builds the structured brief.
- `migrations/` — schema. There is no `016` or `017` file. Numbers jump from `015` to `018`.
- `scripts/` — node:test files. They are not production logs.

### Frontend

The phone app is the product surface: business thread (`AppModel.swift` posts `/api/businesses/{id}/conversation`), new-ad form (`Views.swift` `requestPrompt`), concept review, generate, and approve. The website repeats a subset: home start form, create page, business page, ads list, admin queue, and a fal studio (`src/components/fal-studio.tsx`). Admin → Jobs renders only `admin.jobsStub`: “Generation jobs will appear here in a later phase. Nothing is queued.” (`src/app/admin/jobs/page.tsx`, `src/lib/messages/en.ts` line 210).

### Main API routes

Auth: `POST /api/auth/register`, `/api/auth/login`, `/api/auth/logout`, `GET /api/auth/me`.

Business: `POST /api/businesses`, `POST /api/businesses/{id}/conversation`, assets, catalog, customer Instagram connect/complete.

Campaigns: `POST /api/campaigns`, `POST /api/campaigns/{id}/message`, `/concept`, `/confirm`, `/generate`, `/approve`, `/artwork`, `/publication`.

Media studio: `POST /api/generate-image`, `/api/generate-logo`, `/api/generate-video`.

Publishing: admin Instagram connect and `POST /api/admin/instagram/publications/{id}`. Public creative fetch for Meta is `GET /api/instagram/media/{token}`.

Reels: published posts only, for an in-app feed (`src/lib/queries/showcase.ts`).

### Background work and scheduling

`src/instrumentation.ts` only checks that production has a database. There is no cron, queue worker, or `setInterval` publisher. Generation runs inside the HTTP request that called it (`maxDuration` 800 on campaign generate, 60 on image and logo, 30 on the video studio route). Kling uses fal queue polling inside that request (`fal.ts` lines 95–101). Rate limits are rows in `rate_limit_buckets` (`src/lib/rate-limit.ts`).

A requested publish date is a timestamp column. Nothing reads it to post later. See section 6.

### Third parties

| Service | Role | Code |
| --- | --- | --- |
| OpenAI Chat Completions | Business reply, brief JSON, Instagram JSON | `businesses.ts`, `llm.ts`, `instagram/customer.ts` |
| OpenAI Responses API | Marketing chat tools | `chat-agent.ts` `runWithResponsesApi` |
| fal.ai FLUX schnell | Campaign stills and studio stills | `fal.ts`, `fal-service.ts` |
| fal.ai Recraft v4.1 flash | Studio logos only | `fal-models.ts` line 4, `generate-logo` |
| fal.ai Kling v2.5 Turbo Pro | Text-to-video | `fal.ts` `falGenerateVideo` |
| Meta Graph | Customer read/insights, agency publish | `instagram/` |
| Postgres | System of record | `db.ts` |

Runway is not integrated.

---

## 2. AI providers

All four model families are optional at runtime. Missing keys skip the call. This audit did not check which keys the live app has.

### OpenAI — reasoning and chat

| Call | Default model | Env override | Use | Parameters | Gate |
| --- | --- | --- | --- | --- | --- |
| `runWithResponsesApi` | `gpt-5.4-mini` | `OPENAI_AGENT_MODEL` | Marketing chat with tools | `reasoning.effort: "low"`, max 6 turns | API key and `paid_generation_approved` |
| `OpenAiLlmProvider.interpret` | `gpt-4o-mini` | `OPENAI_MODEL` | Extract brief JSON | `temperature: 0`, JSON mode | Same gate via `campaignLlmProvider` |
| `askBusinessAgent` | `gpt-4o-mini` | `OPENAI_MODEL` | Business reply plus profile updates | `temperature: 0.2`, JSON mode, 15s timeout | Same gate, and only if the turn is not already decisive |
| `inferBusiness` | `gpt-4o-mini` | `OPENAI_VISION_MODEL` then `OPENAI_MODEL` | Instagram profile JSON, optional image URLs | `temperature: 0`, JSON mode | Same gate |

There is no fallback model. A failed HTTP response returns null and the deterministic path runs (`chat-agent.ts` lines 363 and 287–309, `llm.ts` lines 84 and 98–101, `customer.ts` lines 845 and 863–865).

`gpt-5.4-mini` is the string in source (`chat-agent.ts` line 14). This audit did not call the API, so it cannot say the live endpoint accepts that id. If it does not, `runWithResponsesApi` returns null and the template reply is used. That outcome is suspected, not observed.

The Responses path is the only tool-calling loop. Tools are listed in `CURRENT_AI_PROMPTS.md` section 3. `OpenAiLlmProvider` cannot plan copy: `runMarketingAgent` calls `provider.plan` only if that function exists (`orchestrator.ts` lines 93–94), and the class never defines it (`llm.ts` lines 47–96).

### fal.ai — image, logo, video

| Kind | Default model id | Env override | Used for | Campaign pipeline | Studio route |
| --- | --- | --- | --- | --- | --- |
| Image | `fal-ai/flux/schnell` | `FAL_IMAGE_MODEL` | Text-to-image stills | Yes, `falGenerateStill` | Yes, `/api/generate-image` |
| Logo | `recraft/v4.1/flash/text-to-image` | `FAL_LOGO_MODEL` | Text-to-logo | No | Yes, `/api/generate-logo` |
| Video | `fal-ai/kling-video/v2.5-turbo/pro/text-to-video` | `FAL_VIDEO_MODEL` | Text-to-video | Yes, `falGenerateVideo` | Yes, `/api/generate-video` |

Campaign still parameters (`fal.ts` lines 33–40): prompt, `square_hd` or 640×816, one image, 4 steps, jpeg, safety checker on. No guidance scale, seed, or reference image.

Campaign video parameters (`fal.ts` lines 77–82): prompt, duration `"5"`, aspect `"9:16"`, safety checker on. No negative prompt and no image.

Studio parameters are wider (`fal-input.ts`): image steps 1–12 default 4, up to 4 images, seed, guidance 0–20, logo colors, video 5 or 10 seconds, aspects `16:9` (default), `9:16`, `1:1`, negative prompt, cfg 0–1.

Prices coded in `fal-models.ts`: FLUX `$0.003` per megapixel, Recraft flash `$0.007`, Kling `$0.07` per second. A campaign still is priced as one `square_hd` (about `$0.0031`). A 5 second video is `$0.35`. Panel jobs use a flat `$0.003` (`quote.ts` line 15) even though two calls can run.

Budgets (`fal-models.ts` lines 47–54): default `$1` per customer and `$1` global unless `FAL_TEST_BUDGET_USD` / `FAL_GLOBAL_BUDGET_USD` are set. `FAL_TEST_BUDGET_MODE=unlimited` removes both caps. Caps are test spend limits, not a customer subscription.

Hourly route caps (`fal-models.ts` lines 35–39): 12 images, 8 logos, 2 videos. Campaign generate uses the dollar budget and the per-campaign counters (3 stills, 2 videos), not those hourly caps.

### Functional, incomplete, mocked, unused

| Integration | Status |
| --- | --- |
| FLUX campaign still | Implemented. Functional only with a key, approval, and `authorizePaid`. Not called when a product photo is selected. |
| Kling campaign video | Implemented the same way. Text-to-video only. |
| Recraft logos | Implemented on the studio route. Unused by campaign generation. Campaign logos are uploaded files. |
| OpenAI marketing tools | Implemented, and skipped unless the account is approved. Even then, business chat prefers the other OpenAI call. |
| OpenAI brief extract | Implemented, same approval gate. Regex still wins on conflicts for product name. |
| OpenAI business assistant | Implemented, same gate. |
| OpenAI Instagram vision | Implemented, same gate. Heuristic text is the fallback. |
| `provider.plan` copy rewrite | Not implemented. The call site is dead. |
| Runway | Not in code. |
| Local 32×32 still | Implemented fallback when no fal key and the customer did not authorize. It is a placeholder, not an ad. |
| Admin jobs UI | Stub copy only. |

---

## 3. Agent

Entry points:

| Entry | Function | Persists |
| --- | --- | --- |
| `POST /api/businesses/{id}/conversation` | `continueBusinessOnboarding` → often `replyAsBusinessAgent` | `businesses.onboarding_state` |
| `POST /api/campaigns` | `startCampaign` → `runMarketingAgent` when product and objective exist | `campaigns.conversation`, `marketing_plan`, `concept_set` |
| `POST /api/campaigns/{id}/message` | `continueCampaign` | Same campaign row. Ignored unless status is `drafting` (`campaigns.ts` line 468) |

The full system prompts are in `CURRENT_AI_PROMPTS.md` sections 1, 3, and 5. The marketing instructions are 58 words. They do not include the profile. The model is told to load profile, history, and Instagram by tool.

### State, memory, tools

Business chat state is the message array plus `awaiting` on the business row. After the name is saved, `onboardingComplete` is set true and `awaiting` is null (`businesses.ts` lines 617–628). Later messages stay on that thread.

Campaign state is `drafting` → `brief_ready` → `confirmed`. There is no later campaign status. Generation status is separate: `not_started`, `generating`, `ready`, `failed`.

`business_memory` kinds (`migrations/002` and `011`): `verified_fact`, `preference`, `campaign_history`, `measured_insight`, `hypothesis`, `instagram_observation`. Writes happen when a brief is confirmed (`rememberConfirmedBrief`, `memory.ts` lines 93–174) and when the marketing tool `save_customer_feedback` runs. The campaign planner loads the last 80 rows (`retrieveMemoryTool`). `planStrategies` receives only `performanceOnFile`, a boolean (`concepts.ts` lines 26–32). It does not receive memory text.

Tool calling exists in two shapes:

- **Live model tools:** `runWithResponsesApi`, and only for an approved customer. The model chooses tools. Results go back as `function_call_output`.
- **Fixed tools:** `runMarketingChat` without a model, and `runMarketingAgent` for every brief. These are ordinary function calls. The model does not choose them.

`generate_image` and `generate_video` in `tools.ts` (lines 189–205) are refusal strings. Nothing in the orchestrator calls them. Paid media starts only at `POST /api/campaigns/{id}/generate`.

### How profile, brand, catalog, and history are loaded

`retrieveBusinessProfile` (`tools.ts` lines 59–76) copies name, category, description, products/services text, target customers, location, personality, goals, and logo/photo counts. It does not load brand colors, the logo file, or catalog rows.

`get_business_profile` in the chat agent (`chat-agent.ts` lines 71–85) is a smaller copy and sets `verified: true` on the whole profile, including empty strings.

History is `listCampaignHistory`: 12 campaigns, product, offer, objective, status, prompt (`campaigns.ts` lines 231–266). Reuse is limited to similar product names (`context.ts` `sameProductContext`).

Catalog `business_products` is read by `readCatalog` and by the public advertiser page (`showcase.ts`). No agent or prompt function imports `catalog.ts`. Product choice is `extractProduct` against the prompt and the free-text `products_services` column (`extract.ts` lines 55–98), then `subjectOf` which falls through to the first comma-separated product (`strategies.ts` lines 154–165).

### Follow-up questions

Campaign questions are the hardcoded `CAMPAIGN_FIELDS` / fragrance list. They are dynamic only in the sense that fragrance detection swaps the list. The wording does not change with the customer’s sentence. They are skipped when product and objective are already filled, which `completeFactsFromProfile` does from the profile (`engine.ts` lines 383–397).

Business chat’s free-text path asks at most one question from the model prompt, or a hardcoded “Should I add …?” / “What products or services do you offer?”. That is not a marketing interview.

### From chat to brief

A business-chat reply is not a brief. `runMarketingChat` does not call `startCampaign`. The iPhone new-ad button builds a structured prompt and posts `/api/campaigns`, which is the brief path. The test `scripts/marketing-agent-tests.mjs` lines 72–74 expects at least one campaign after “I want more orders for my burger restaurant.” The current `runMarketingChat` tool order cannot create that row. This audit did not run the test.

### Why this is not behaving as a marketing agent

The code paths that sound like an agent do not plan media:

1. Unapproved customers, the default, never reach a language model (`paid-generation.ts`, migration 019).
2. Approved customers on the business thread get `askBusinessAgent`, a general assistant. If that call succeeds, `runMarketingChat` is skipped (`businesses.ts` lines 413–435).
3. The marketing model, when it runs, is told not to create a campaign, and it is not given the tool that would create one.
4. The brief planner picks one scored framework and then ignores it for the three concepts. Concepts are three fixed visual lanes.
5. Copy on the finished ad comes from those lanes and from `selectedCopy`, not from a writer with the profile, offer, audience, and history in the prompt.
6. The planner cannot buy or publish, which matches the product rule. The failure is that it also does not produce a strategy grounded in the saved business. It produces templates with the product name interpolated.

A single message is traced in `AI_PIPELINE_FLOW.md`.

---

## 4. Ad pipeline

Detail, the mermaid diagram, and the “one model versus a render” answer are in `AI_PIPELINE_FLOW.md`.

Short version. After confirm, `generateCampaignMedia` (`creatives.ts` lines 251–344):

- Selected product photo: Sharp layout of that file. Logo overlaid. No fal call. The real product survives because it is the photograph. The real logo survives if a logo file loads.
- No photo, customer authorized, key present: one FLUX schnell text image (or two panel images), then Sharp type and logo. Kling is a second text-to-video call, not a render of the still. The real product does not survive, because its pixels are never sent. The logo survives only as a corner overlay on top of an invented picture.
- No key: a 32×32 generated PNG is stretched to 1080×1350. Not an advertisement.

There is no quality model and no automatic regeneration. The customer can press regenerate, which buys another FLUX image with the same prompt builder, up to 3 images and 2 videos per campaign.

Brand colors do not enter the photograph. Typography is Sharp, which is why the prompt says to leave copy to the layout. The model can still draw letters inside the photo. Nothing strips them.

---

## 5. Catalog and brand

### Schemas

`businesses` (`migrations/001_init.sql` lines 36–57): name, category, description, `products_services`, `target_customers`, location, website, public contact, `brand_personality`, `marketing_goals`, `brand_colors` jsonb, language, onboarding JSON. Later columns: `storefront_url` (`015`), `personal_workspace` (`014`).

`business_assets` (lines 61–72): `kind` is `logo` or `product_photo`. Bytes live in `media_objects` by `storage_key`. No product id, no color palette extracted from the file, no embedding.

`business_products` (`015` lines 3–9): id, business id, name (1–100), description (≤500). Unique on lower(name). Cap 50 in `addProduct` (`catalog.ts` lines 18–25). No image column. A catalog row cannot point at a photo.

`campaigns.product_photo_asset_id` (`013`) is how a new ad selects a photo. Older prompts that contained the “uploaded product photo” sentence were marked `creative_source = 'photo'` without an asset id, and generation then fails closed (`creatives.ts` lines 281–283).

### How a new product is identified

Not by the catalog. `extractProduct` uses title, offer grammar, and a substring match against `products_services`. `isNewProductIntent` is a short regex (`context.ts` lines 12–16). The iPhone line “This is a new ad request” is not in that regex. A new catalog insert does not open a brief.

### Whether the real product and logo survive

- Photo selected: yes for the product, as the composited file. Logo yes if the latest logo file reads.
- Photo not selected: the model invents a product from text. Other photos on the business are ignored (`loadBrandMedia` third argument null). Logo is painted on afterwards and can sit on a picture that is not the product.
- Catalog name and description never reach the prompt unless they were also typed into `products_services` or the brief.

`directionFor` tells the plan “Use the uploaded product photographs” (`tools.ts` lines 312–317). Generation does not do that unless this campaign stored `productPhotoAssetId`.

---

## 6. Subscriptions and campaigns

There is no subscription table, plan duration, billing period, or content calendar.

What exists instead:

| Idea in the product language | What the code does |
| --- | --- |
| Duration | One Kling clip is 5 seconds. Studio video may be 5 or 10. Nothing runs for a week or a month. |
| Frequency | Instagram analysis estimates how often the customer already posts (`customer.ts` `postingSummary`, lines 747–768). AdPilot does not post on that rhythm. |
| Image quota | 3 paid FLUX stills per campaign (`PAID_IMAGE_LIMIT`). Studio: 12 image requests per hour. Dollar test budget default `$1`. |
| Video quota | 2 paid Kling videos per campaign. Studio: 2 video requests per hour. |
| Calendar | Not implemented. Admin jobs page is a stub. |
| Planning | One brief, one framework score, three visual lanes. The next ad plans again. History adds an “avoid” sentence when the product name overlaps. It does not keep a strategy id. |
| Automatic generation | Not implemented. Generate is a button (`generate/route.ts`). |
| Approval | Customer confirm (brief) is separate from customer approve (a finished file). Approve sets `pending_admin` (`publications.ts` `approveCreative`, lines 137–200). |
| Scheduling | `requestedAt` is parsed and stored (`publications.ts` lines 96–100 and 163). No query selects `requested_at <= now()` to publish. |
| Publishing | Admin authorize, then admin publish, then `publishAuthorizedAd`. The website button is that POST. A date does not publish. |
| Retries | fal studio retries 3 times on 429, 5xx, or network errors (`fal-service.ts` lines 154–171). Campaign video tries to recover a finished fal URL (`fal.ts` `videoFromRequest`, `importMissingFalVideo`). Publish failure sets `failed` or `uncertain`. It does not retry on a timer. |
| One strategy across ads | Not implemented. Each campaign has its own `marketing_plan` and `concept_set`. |

Customer Instagram is analysis. Publish permissions are in `CUSTOMER_FORBIDDEN_PERMISSIONS` (`customer-oauth.ts` lines 28–33). Agency publish uses a different OAuth configuration and `TARGET_INSTAGRAM_USERNAME = "adpilot.ae"` (`oauth.ts` line 7). `selectAgencyAccount` (lines 88–94) prefers that username and otherwise stores `accounts[0]`. Settings UI warns when the username differs (`src/app/admin/settings/page.tsx`). Publish itself does not refuse a different username.

The in-app Reels feed shows posts already published by the agency (`showcase.ts`). It is not a scheduler.

---

## 7. Product rules checked against code

| Rule | Result |
| --- | --- |
| Strategies come from saved profile, offer, audience, and history, not a category-to-scene template. Three different strategies. | The three cards are fixed scenes in `planStrategies` (`strategies.ts` lines 42–80): show the work, the customer’s moment, the offer. Profile, offer, audience, and one history sentence are interpolated. Category templates also exist: food lines in `hooksFor`, fragrance branch, service regex, and `TRADES` in `business-sense.ts`. One framework is scored and then not used as the three strategies. |
| Business chat plans and does not buy media or publish until the customer confirms. | It does not buy or publish. `generate_image_ad` / `generate_video_ad` return an error (`chat-agent.ts` lines 199–207). It also does not turn the chat into a confirmed plan. The three-idea reply is a template, and it does not create a campaign. |
| Adding a business saves only facts the customer states. | True on the free-text path: regex plus substring-checked model updates (`businesses.ts` lines 358–362, `extractBusinessDetails`). False on the structured field path: `applySense` writes trade category, services, description, and customers (`businesses.ts` lines 454–479). That path is skipped once the name is saved, because the next message goes to the agent. It still runs if a field answer is processed before that handoff (lines 631–637). |
| A new product or category is a new brief. | Partial. A different product name blocks history reuse (`sameProductContext`). The iPhone sentence “This is a new ad request” does not. A new catalog row does not. Category change is not a trigger. `completeFactsFromProfile` still copies audience and can copy `marketingGoals` into the new brief’s objective. |
| Customer Instagram is analysis only. | Implemented. Forbidden publish scopes, separate callback, and no publish call. Agency account `@adpilot.ae` is rejected on the customer connect path (`customer.ts` lines 369–372). |
| Agency posting is `@adpilot.ae` only, after both approvals. | Both approvals are required (`markPublishing` needs `customer_approved_at` and an authorized status). The username is preferred, not enforced at publish time (`selectAgencyAccount` fallback). |

---

## 8. Anonymized examples

No production logs, saved customer transcripts, or generated media files are in the repository. Nothing below is a live customer.

Synthetic strings in tests, quoted so an architect can see what the code is exercised with:

- `scripts/marketing-agent-tests.mjs` lines 45–59: business name `Burger Joint`, message `products are burgers`, then `I want more orders for my burger restaurant.` The test expects a numbered reply and a campaign row.
- `scripts/campaign-media-selection-tests.mjs` and `scripts/creative-branding-tests.mjs`: briefs such as `Ad title: Macbook offer` / `Ad brief: A silver MacBook on a wooden desk`, and `Ad title: Alain water` / `Product details: 500 ml bottle with a deep blue cap`.
- `scripts/paid-generation-approval-integration.mjs` line 49: `Ad title: Summer Blend` / `Ad brief: Promote Summer Blend coffee at the shop`.

This audit did not execute those tests and did not call paid generation.

---

## 9. Feature classification

“Tests exist” means a script in `scripts/` asserts the behavior. This audit did not run those scripts and did not verify production.

| Feature | Class | Basis |
| --- | --- | --- |
| Accounts, sessions, business profile | Implemented in code. Tests exist for pieces (account mode, business edit). Not verified in production. | `auth.ts`, `businesses.ts` |
| Business chat that only stores stated facts | Partial. Free-text path is strict. `applySense` invents trade facts. | Section 7 |
| Marketing chat with tools | Implemented but not the default path. Skipped without approval. Does not create the brief. | `chat-agent.ts` |
| Three strategies from profile, offer, audience, history | Partial, and not what the rule describes. Three fixed lanes with interpolation. | `strategies.ts` |
| Brief → concept → confirm before media | Implemented in code. | `campaigns.ts` |
| OpenAI copy planning via `provider.plan` | Not implemented. Call site only. | `orchestrator.ts`, `llm.ts` |
| FLUX stills | Implemented. Not used for photo ads. Not verified here. | `fal.ts` |
| Recraft logos in an ad | Not implemented for campaigns. Studio route only. | `fal-models.ts` |
| Kling text-to-video | Implemented. Separate from the still. | `fal.ts`, `compose-video.ts` |
| Product-photo preservation | Implemented when a photo is selected for that ad. Otherwise not. | `generateReferenceAd` |
| Logo overlay | Implemented when a logo file exists. | `compose-still.ts` |
| Brand-colored art direction | Not implemented. One accent rule. | `adAccent` |
| Typography in the layout | Implemented with Sharp fonts. | `renderText` |
| Quality judge / auto regenerate | Not implemented. Manual regenerate only. | `creatives.ts` |
| Catalog used by the model | Not implemented. CRUD and public profile only. | `catalog.ts` |
| Customer Instagram analysis | Implemented, with a heuristic fallback. Publish is refused in code. Tests exist. Not verified in production. | `customer.ts`, `customer-oauth.ts` |
| Agency publish after two approvals | Implemented in code. Tests exist for the auth boundary. Username fallback remains. Not verified in production. | `publish.ts`, `publications.ts` |
| Scheduling from a requested date | Not implemented. The date is stored and labeled in the UI. | `publications.ts` `parseRequestedAt`; `en.ts` `requestedDate` |
| Subscriptions, calendar, automatic campaigns | Not implemented. | No schema, jobs page stub |
| Runway | Not implemented. | README only |
| Local preview still | Implemented placeholder. | `local-still.ts` |
| Admin knowledge page | Implemented as a list of the hardcoded frameworks. | `admin/knowledge/page.tsx` |
| Admin jobs | Mocked. Static sentence. | `admin/jobs/page.tsx` |

---

## 10. Recommendations

Prioritized recommendations, and the split the brief asked for, are in `AI_ISSUES_AND_ROOT_CAUSES.md`. This audit does not implement them.
