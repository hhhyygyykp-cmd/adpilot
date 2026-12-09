# Grok handover report

Read-only check on 9 December 2026 (Asia/Dubai). No application code was edited. No paid generation, publish, or secret was used. Phase 1 was not started.

`PHASE_1_AGENT_IMPLEMENTATION.md` is not in this checkout, and it is not on `origin/main`, `origin/feature/agent-improvements`, or the three `origin/codex/*` branches.

## Current repository status

| Item | State |
| --- | --- |
| Checked-out branch | `cursor/ai-technical-audit-4d3a` |
| HEAD | `4c9028e` (9 Dec 2026, 17:41 Asia/Dubai), “Document the AI architecture, prompts, pipeline, and root causes.” |
| `origin/main` | `d71caf7` (9 Dec 2026, 14:11 Asia/Dubai), “Merge AdPilot security fixes from main.” |
| Relation | The audit branch is `origin/main` plus one commit. That commit adds only the four audit files. |
| Working tree | Clean. No uncommitted application changes. |
| Pull request | https://github.com/hhhyygyykp-cmd/adpilot/pull/44 |

`git diff origin/main...HEAD` before this report was four files: `AI_TECHNICAL_AUDIT.md`, `CURRENT_AI_PROMPTS.md`, `AI_PIPELINE_FLOW.md`, `AI_ISSUES_AND_ROOT_CAUSES.md`. This report is the fifth file, on the same branch.

`AGENTS.md` is the Next.js agent note only. It does not describe AdPilot behavior. `README.md` still says this tree is “Phase 1–2” and has “No Runway or paid media calls.” Runway is absent. fal.ai calls are in `src/lib/media/fal.ts`. The README is behind the code.

## Existing architecture

iPhone SwiftUI client (`ios/AdPilot/`) talks to a Next.js 16.4.5 API (`src/app/api`). Data is Postgres when a database URL is set, otherwise PGlite (`src/lib/db.ts`). Files sit in `media_objects`, with a best-effort disk copy (`src/lib/storage.ts`). Still layout is Sharp. Reel layout is ffmpeg.

There are two chats:

- Business thread: `POST /api/businesses/{id}/conversation` → `continueBusinessOnboarding` → `replyAsBusinessAgent` (`src/lib/queries/businesses.ts`).
- Ad brief: `POST /api/campaigns` → `startCampaign` → `runMarketingAgent` (`src/lib/queries/campaigns.ts`, `src/lib/agent/orchestrator.ts`).

Paid stills and video go through fal.ai after the customer confirms the brief and authorizes generation (`src/app/api/campaigns/[id]/generate/route.ts`). Instagram goes out only after customer approval and an admin publish (`src/lib/instagram/publish.ts`). Customer Instagram is a separate OAuth path and refuses publish scopes (`src/lib/instagram/customer-oauth.ts`).

OpenAI is optional and, in code, also requires `paid_generation_approved` (`migrations/019_paid_generation_approval.sql` defaults that column to false). Models named in source: `gpt-4o-mini` for brief extract, business chat, and Instagram JSON; `gpt-5.4-mini` for the marketing Responses API; `fal-ai/flux/schnell`, `recraft/v4.1/flash/text-to-image` (studio logos only), and `fal-ai/kling-video/v2.5-turbo/pro/text-to-video`.

## Completed functionality

These exist in code on `origin/main`. This handover did not exercise them in production.

- Accounts, business profile, and a free-text business thread that stores explicit facts through regex and substring-checked model updates.
- A campaign draft with concept cards, confirm, and a fal quote before generate.
- Generation of a still (FLUX, or the selected product photo, or a 32×32 local preview) and a video (Kling, or Ken Burns of a photo).
- Sharp/ffmpeg finishing: logo overlay, type, one accent rule.
- Catalog CRUD and a public advertiser list. The catalog is not an input to the agent or to fal.
- Customer Instagram analysis, and agency publish only after both approvals.
- Per-campaign caps of 3 paid stills and 2 paid videos, plus a default $1 test budget.

## Unfinished Codex changes

No Codex fix for the known problems is in progress.

- This branch and `origin/main` have no Phase 1 file and no commit after `d71caf7` that changes agent, prompt, or media code.
- `origin/codex/macbook-ad-generation-fixes` (`2bd1e19`, 29 Nov 2026, 13:25 Asia/Dubai) is an ancestor of main: 0 commits ahead, 43 behind.
- `origin/codex/customer-account-analysis` (`aeedb24`, 4 Dec 2026, 22:45 Asia/Dubai) is an ancestor: 0 ahead, 26 behind.
- `origin/codex/reels-release` (`ae1d8e6`, 7 Dec 2026, 00:48 Asia/Dubai) is an ancestor: 0 ahead, 12 behind.
- `origin/feature/agent-improvements` (`caf29a6`, 15 Nov 2026, 16:59 Asia/Dubai) is not a current fix. It is 2 commits ahead of an old base and 44 behind main. Those commits add quote-matching consent and stop chat from calling fal. Main already refuses chat-authorized paid media (`src/lib/agent/chat-agent.ts` lines 199–207). That old branch does not add `provider.plan`, reference images, a quality check, or non-template strategies. It is not checked out here.

Nothing on those branches should be merged forward as the next step. They are old history, not an unfinished implementation of the known problems.

## Verified technical problems

Re-read on this checkout, which has the same application code as `origin/main` at `d71caf7`. The audit’s line citations still match.

| Known problem | Verified | Where |
| --- | --- | --- |
| Deterministic templates | Yes | `planStrategies` in `src/lib/agent/strategies.ts` lines 42–80 always builds “Show the work”, “The customer's moment”, and “The verified offer” / “The next step”. `replyFromTools` in `chat-agent.ts` lines 250–268 is a fixed paragraph. |
| Business chat and campaign chat are disconnected | Yes | Marketing chat does not call `startCampaign`. `create_campaign_draft` exists (`chat-agent.ts` lines 183–198) but is absent from the fixed tool order (lines 289–296) and from the Responses tool list (lines 319–328). A successful `askBusinessAgent` skips `runMarketingChat` (`businesses.ts` lines 413–435). |
| Runtime and authorization gates are not verified live | Yes, as a limit | Code gates are present: paid generation defaults off; generate requires `authorizePaid` and, except for a photo ad, `paidGenerationApproved` (`generate/route.ts` lines 24–27); chat cannot spend (lines 199–207); publish needs both approvals. This handover did not call OpenAI, fal, or Meta, and did not see which keys or which Instagram account production uses. `selectAgencyAccount` still falls back to the first account if `@adpilot.ae` is missing (`src/lib/instagram/oauth.ts` lines 88–94). |
| Catalog and brand assets are not fully available to the agent | Yes | `retrieveBusinessProfile` (`src/lib/agent/tools.ts` lines 59–76) copies text fields and asset counts. It does not load `business_products`, brand-color values, or file bytes. No file under `src/lib/agent` or `src/lib/media` imports `catalog.ts`. |
| Hardcoded strategy and copy | Yes | `hooksFor` in `tools.ts` lines 237–288, including food lines for non-fragrance products. Framework score is stored and is not what the three cards or the image use (`src/lib/agent/concepts.ts` lines 26–46). |
| Missing `provider.plan` | Yes | `orchestrator.ts` lines 93–114 call `provider.plan` only if the method exists. `OpenAiLlmProvider` in `src/lib/conversation/llm.ts` defines `interpret` only. |
| FLUX schnell text-to-image | Yes | `FAL_IMAGE_MODEL` default `fal-ai/flux/schnell` (`src/lib/media/fal-models.ts` line 3). `falGenerateStill` uses 4 steps, `square_hd` or a 640×816 panel, no reference image (`fal.ts` lines 33–40). |
| Product reference images are not passed to models | Yes | The fal input objects have no image URL (`fal.ts` lines 33–40 and 77–82). A selected photo skips fal and is composited (`creatives.ts` `generateReferenceAd`, lines 372–413). Other photos are not loaded (`brand-assets.ts` lines 16–21). |
| Rigid Sharp layout | Yes | `composeStillAd`, `composeProductPhotoAd`, and `composePanelAd` in `src/lib/media/compose-still.ts`. Canvas 1080×1350, fixed ink colors, logo in a fixed box, accent only if it is a `#rrggbb` (`adAccent`, lines 165–167). |
| Video is disconnected from the product and the approved still | Yes | Kling input is prompt, 5 seconds, and `9:16` (`fal.ts` lines 77–82). The still is not an input frame. A photo campaign’s video is ffmpeg zoom of that photo (`compose-video.ts`), not Kling. |
| No ad quality validation | Yes | After fal returns, the code checks MIME type and composites. There is no judge, score, or automatic retry for likeness or brand. `regenerateStill` buys the same prompt again, up to 3 stills (`src/lib/media/quote.ts` lines 18–19). |

## Differences between the audit and the current implementation

None in application behavior. The four audit files describe `origin/main` at `d71caf7`, and that is still the application tree on this branch. `origin/main` has not moved since the audit commit was written. No later commit changes prompts, the agent, fal input, Sharp, or publish.

The audit’s own limits still hold: it did not call paid APIs, and it did not claim production verification. This handover agrees with those findings and does not add a production result.

## Recommended next implementation step

Do not change models or the layout first. The next step is one agent change: when a business-thread message is an advertising request, run the marketing planner and, only after the customer confirms, create the campaign draft. Keep chat unable to call fal or Instagram.

That step is the one that makes the later quality work meaningful. Until the brief is a real plan from the saved profile, offer, audience, and history, a better image model will still illustrate a template. Do not start that step in this handover.

## Test results and limitations

`node_modules` is not installed in this checkout. No `npm install` was run. Paid APIs were not called. The HTTP scripts were not run, because they target `127.0.0.1` or require `ADPILOT_TEST_URL` plus admin credentials: `scripts/marketing-agent-tests.mjs`, `scripts/customer-instagram-tests.mjs`, `scripts/instagram-security-tests.mjs`, `scripts/paid-generation-approval-integration.mjs`, `scripts/account-mode-tests.mjs`, `scripts/business-agent-integration.mjs`, `scripts/campaign-media-selection-tests.mjs`.

Local command, no secrets:

```text
node --experimental-strip-types --test \
  scripts/db-recovery-tests.mjs \
  scripts/ads-dashboard-tests.mjs \
  scripts/business-edit-tests.mjs \
  scripts/business-agent-tests.mjs \
  scripts/creative-branding-tests.mjs \
  scripts/video-format-tests.mjs \
  scripts/admin-publish-flow-tests.mjs \
  scripts/media-security-tests.mjs \
  scripts/reels-visibility-tests.mjs
```

Result: 28 passed, 5 failed, about 0.3 seconds. The failures are missing packages, not assertion failures:

- `scripts/business-agent-tests.mjs` and `scripts/creative-branding-tests.mjs` — `typescript` is not installed.
- `scripts/media-security-tests.mjs` — `ffmpeg-static` is not installed.
- `scripts/reels-visibility-tests.mjs` and one case in `scripts/ads-dashboard-tests.mjs` — `@electric-sql/pglite` is not installed.

What did pass here: database-recovery helpers, most ads-dashboard presentation checks, business-edit parsing, video-format and quote rules (a video brief stays a Kling quote and does not buy a still), and the mocked admin publish flow (a successful post is stored, an uncertain Meta response is not retried blindly, and a missing claim returns 409). Those passes do not prove fal output, OpenAI behavior, or the live Instagram account.

`npm test` was not run as a whole, because it includes the localhost scripts above.
