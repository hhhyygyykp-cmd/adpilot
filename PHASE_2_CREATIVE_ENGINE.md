# Phase 2 creative engine

This branch starts from PR #45 (`f550ef5` on `cursor/phase1-marketing-agent-4d3a`). It adds a still-image production path. The video path is unchanged. The new path is off unless `ADPILOT_CREATIVE_ENGINE=1`.

Phase 2.1 changes the director default. See `PHASE_2_1_CREATIVE_INTELLIGENCE.md`. With the flag on, the campaign path asks the model. The brief compiler runs only when `ADPILOT_CREATIVE_DIRECTOR=brief`.

This is not a production-readiness claim. No paid fal.ai or OpenAI image call was made. `scripts/creative-benchmark.mjs` exits 2 until someone sets `ADPILOT_ALLOW_PAID_IMAGE=1`.

## Architecture

```mermaid
flowchart TD
  quote["buildMediaQuote"] --> flag{"ADPILOT_CREATIVE_ENGINE=1"}
  flag -->|no| legacy["FLUX Schnell text-to-image, then the fixed Sharp layout"]
  flag -->|yes| gate["Confirm the quote. No call before that."]
  gate --> director["directCreative"]
  director --> spec["CreativeProductionSpec"]
  spec --> choose["selectImageProvider"]
  choose --> scene["Scene only. Exact products are not sent to the model."]
  scene --> pixels["Original product pixels and the uploaded logo"]
  pixels --> layout["Validated layout, then Sharp"]
  layout --> review["Hard checks. Aesthetic score stays null."]
  review -->|pass| ready["generation_status ready"]
  review -->|fail inside the envelope| retry["One paid retry at most"]
  review -->|still failing| hold["generation_status review_required"]
```

The campaign still calls `falGenerateVideo` only on the existing video branch. A video-only brief does not enter the still engine.

## What the flag changes

| Flag | Still |
| --- | --- |
| Unset | Existing FLUX Schnell still, or the existing product-photo layout. Quote labels stay "FLUX.1 schnell" or "Your photograph". |
| `ADPILOT_CREATIVE_ENGINE=1` | Standard tier uses `fal-ai/flux/dev` for an empty scene at 1080×1350, then composites the original product and logo. The quote label is "Creative engine". A missing confirmation or a missing `FAL_KEY` stores nothing and makes no call. |

`ADPILOT_CREATIVE_TIER=draft` selects FLUX Schnell and labels the request `draft`. It refuses when the spec requires exact product pixels. `ADPILOT_CREATIVE_TIER=premium` selects `fal-ai/gemini-3.1-flash-image-preview/edit` only when the spec is not exact and at least one reference exists. Premium does not fall through to Schnell.

## Files

New:

- `src/lib/creative/spec.ts`
- `src/lib/creative/director.ts`
- `src/lib/creative/providers.ts`
- `src/lib/creative/cost.ts`
- `src/lib/creative/layout.ts`
- `src/lib/creative/quality.ts`
- `src/lib/creative/pipeline.ts`
- `src/lib/creative/flag.ts`
- `src/lib/creative/assets.ts`
- `src/lib/creative/fal-scene.ts`
- `scripts/phase2-creative-engine-tests.mjs`
- `scripts/creative-benchmark.mjs`

Updated:

- `src/lib/queries/creatives.ts` branches before the old still call. The old `falGenerateStill` and `falGenerateVideo` lines stay in place.
- `src/lib/media/quote.ts` prices the new path only when the flag is on.
- `src/lib/media/brand-assets.ts` loads owned product files before use.
- `src/lib/media/sniff.ts` recognizes WebP.
- `src/lib/types.ts` adds `review_required`.
- `scripts/video-format-tests.mjs` stages the new quote dependencies and clears the flag so the legacy quote numbers stay stable.

## Director

Without `ADPILOT_ALLOW_LIVE_OPENAI=1` the campaign path does not call a model. It compiles a spec from the validated brief. If the brief has no concept, environment, or composition cue, generation stops at `review_required` and does not call fal.

The system prompt that a live director call would use is `CREATIVE_DIRECTOR_INSTRUCTIONS` in `src/lib/creative/director.ts`.

## Cost

Estimates use published fal prices and round megapixels up. They are not measured invoices. A feed scene on FLUX dev is 2 megapixels × $0.025 = $0.05. The quote includes one retry, so the authorized maximum is $0.10. Gemini edit is $0.08 per 1K image on the fal model page, so a premium quote with one retry is $0.16. Creative-direction tokens, background removal, and aesthetic review are $0 in this envelope because those calls are not made.

The pipeline refuses when the next call would exceed `mediaQuote.totalUsd`. Subscription entitlements are still null.

## Tests

`node --experimental-strip-types --test scripts/phase2-creative-engine-tests.mjs scripts/video-format-tests.mjs` — 15 passed.

Covered: spec validation, invented discounts, reference URIs withheld for exact fidelity, multiple references on the premium edit request, native 1080 canvases, ownership, Arabic rendering, collisions, overflow retries, provider failure, premium refusal of Schnell, cost refusal, and the legacy still/video source order.

## Pre-existing video checks

`scripts/creative-branding-tests.mjs` "a Reel opens on footage" and `scripts/media-security-tests.mjs` "video uses its bundled fonts" still fail with Sharp `Input Buffer is empty`. A direct `ffmpeg-static` image2pipe of a lavfi clip returns a PNG. The empty buffer appears when those tests decode a frame from `composeVideoAd`. This phase does not change `src/lib/media/compose-video.ts`.

## Rollback

Leave `ADPILOT_CREATIVE_ENGINE` unset. Quotes and stills return to FLUX Schnell and the fixed layout. No migration was added.

## Limits

- No live advertisement was generated, so visual quality is not shown to have improved.
- The compiled director copies the brief. It does not invent a camera angle. A live director call is not run.
- Exact fidelity composites the original photograph inside its box. There is no verified background-removal model in this change, and a photograph without transparency keeps its own background.
- FLUX dev's published schema includes custom `image_size` width and height. Another section of the same docs restricts the enum. The request uses the custom object. If fal rejects it, the job fails closed.
- Kontext is documented and not billed. Its price was not on the page we checked, and its aspect list has no 4:5.
- OpenAI image generation is not wired. Its current request schema was not verified here.
- Rejected renders are not stored as finished ads.
