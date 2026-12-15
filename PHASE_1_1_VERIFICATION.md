# Phase 1.1 verification

This continues PR #45 on `cursor/phase1-marketing-agent-4d3a`. Phase 1.1 did not change the image, video, or composition pipeline. A later branch, `cursor/phase2-creative-engine-4d3a`, adds a flagged still path. With the flag off, generation stays on the path this report describes.

## Changes made

Conversation is no longer behind `paid_generation_approved`.

| Control | What gates it |
| --- | --- |
| Marketing conversation | `OPENAI_API_KEY`, 20 turns an hour, and 40 model turns a day (`OPENAI_CONVERSATION_DAILY_LIMIT`, capped at 200) |
| Paid image and paid video | Administrator approval, then the customer confirms the displayed quote. Chat still cannot start either |
| Subscription entitlement | None stored. The tool returns `purchasedEntitlement: null` |
| Publishing | Customer approval, then admin authorization, then the publish button |

A proposed calendar can hold up to 31 entries, including a 30-day daily plan, even when the paid-generation cap is already used. Creating it does not increment `paid_image_count` or `paid_video_count`.

The model instructions no longer require exactly three strategies. The model is told to name an intent (`casual`, `onboarding`, `profile_update`, `consultation`, `single_ad`, `launch`, `campaign`, `subscription_series`, `revision`) and to skip strategy tools when the customer is only asking a question. One strategy is valid. Two or three are valid when they differ. A campaign becomes `brief_ready` when at least one validated strategy is stored.

Draft creation uses one SQL statement and a transaction advisory lock so two identical prompts do not open two drafts. The SQL lives in `src/lib/agent/draft-store.ts` and is what the server calls.

`ADPILOT_PGLITE_DIR` can point the embedded database at an isolated directory. The default path is unchanged.

## Runtime verification

`OPENAI_API_KEY` is not set in this environment. `FAL_KEY` is not set. No live OpenAI or fal call was made.

`scripts/openai-responses-smoke.mjs` is the bounded smoke test. It exits without a network call unless `ADPILOT_ALLOW_LIVE_OPENAI=1` and a key are both present. Running it here printed `ran: false`, `reason: missing_api_key`. That is the blocker for live request, tool-id, timeout, and token measurement.

What was checked in code, not against OpenAI:

- Model selection: `OPENAI_AGENT_MODEL`, else `OPENAI_MODEL`, else `gpt-4o-mini`. `gpt-5.4-mini` is not the default.
- Request shape: `POST https://api.openai.com/v1/responses` with `instructions`, `input`, and function tools. Timeout is 20 seconds.
- `parseResponsesBody` keeps a tool call only when it has a name and `call_id`. Invalid argument JSON becomes `{}`. Message text is read from `output_text` or message content. Usage token counts are read when present and logged as counts only.
- A final reply that is not JSON is kept as text. Strategies stay empty. The server does not invent a plan.
- A thrown provider error becomes `provider_error` or `timeout` and does not store strategies.

Live compatibility of that request with the configured model is not verified.

## Tests executed

| Run | Result |
| --- | --- |
| `scripts/phase1-marketing-agent-tests.mjs` | 14 passed. Mocked model |
| `scripts/phase1-1-evaluation.mjs` | 3 passed. No model call |
| `scripts/phase1-1-persistence-tests.mjs` | 1 passed. PGlite on disk, then reopened |
| `scripts/openai-responses-smoke.mjs` | Skipped. No key |
| `scripts/business-agent-tests.mjs` | 9 passed |
| `scripts/business-edit-tests.mjs` | Passed in the earlier combined run |
| `scripts/video-format-tests.mjs` | 6 passed |
| `scripts/ads-dashboard-tests.mjs` | Passed in the earlier combined run |
| `scripts/admin-publish-flow-tests.mjs` | Passed in the earlier combined run |
| `scripts/creative-branding-tests.mjs` | 13 passed, 1 failed |
| `scripts/media-security-tests.mjs` | Failed while reading a frame back. The module loaded after the test resolver accepted `.ts` imports. `composeVideoAd` ran. Sharp then reported an empty frame buffer |
| `scripts/marketing-agent-tests.mjs` against `http://127.0.0.1:3456` | 1 passed. Isolated PGlite directory. No OpenAI key |
| `npx tsc --noEmit` after `npx next typegen` | Passed |
| `npx tsc --noEmit` before type generation | Failed only on `LayoutProps` in `src/app/layout.tsx` |

The HTTP check on the isolated server, with a new unapproved account:

- Arabic question `شو بتنصحني أعمل لزيادة المبيعات؟` returned HTTP 200. The reply said the model is not configured. It did not contain "Show the work" or "hot off the press".
- Two campaigns stayed distinct. Follow-up on the first kept product `Evening class`. The second stayed `Day pass`.
- `paidGenerationApproved` on the new account was false, and the chat still answered.

## Mocked versus live

Mocked tests prove the server accepts one strategy, rejects an unverified `50%`, allows a 30-image proposal when the generation cap is already spent, drops a tool call with no id, and does not replace a broken reply with a template.

They do not prove the model understands Arabic, picks the right product, or writes a good ad. No live transcript exists.

## Anonymized examples

From the isolated HTTP run, not a production customer:

- Account was not approved for paid generation.
- Chat reply stated the marketing model is not configured.
- Campaign products stored: `Evening class` and `Day pass`.

From the mocked single-ad test, the stored strategy count was 1. From the mocked 30-day calendar, `proposedImageCount` was 30, `purchasedEntitlement` was null, and `paidMediaPurchased` was false.

## Marketing evaluation

The six businesses and seven Arabic requests are listed in `scripts/phase1-1-evaluation.mjs`. They were not sent to a model.

| Check | Result |
| --- | --- |
| Intent understanding | Not measured. The instructions name the intents. No model output was scored |
| Context retrieval | Mocked and HTTP persistence tests passed for stored products and separate campaigns |
| Product selection | Not measured on a model |
| Question relevance | Server drops a question about a fact already stored. Tested with a mock |
| Repeated questions | Same |
| Strategy quality | Not measured |
| Creative originality | Not measured |
| Unsupported claims | A mock `50%` was rejected. An Arabic claim string with `خصم 50%` fails `unsupportedClaims` |
| Arabic language quality | Not measured |
| Brand consistency | Not measured |

## LayoutProps

`LayoutProps<'/'>` is a global Next.js helper. The docs say it exists after `next dev`, `next build`, or `next typegen`. `next-env.d.ts` is gitignored and imports `.next/types`, which is also gitignored. `tsc` without that generated file reports `Cannot find name 'LayoutProps'`. `npx next typegen` then `tsc --noEmit` passed. `src/app/layout.tsx` was not edited.

## Remaining blockers

- No OpenAI credential, so Responses tool calling, timeouts, and token usage were not observed live.
- Marketing quality for the Arabic requests is unknown.
- No subscription billing system. Entitlements stay null on purpose.
- `ffmpeg` frame reads in two existing tests returned an empty buffer in this environment after the binary was rebuilt. The composition code was not changed.
- `planStrategies` is still in the tree for older tests. The chat turns do not call it.

## LLM cost

No usage was measured. Do not treat a price-list estimate as a measured cost. The smoke script prints `input_tokens` and `output_tokens` when it is explicitly authorized.

## Production readiness

Not ready to treat the agent as a marketing brain in production. The controls, persistence, and refusal paths are in better shape, and an unapproved customer can talk without buying media. The model itself has not been run. Ship the conversation path only after one authorized smoke test records a real tool round-trip and a short Arabic reply.
