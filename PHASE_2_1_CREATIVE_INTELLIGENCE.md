# Phase 2.1 creative intelligence

This branch continues PR #46. The still engine stays behind `ADPILOT_CREATIVE_ENGINE`. The previous still path remains the default. Nothing here was merged.

No live advertisement was generated. `OPENAI_API_KEY` and `FAL_KEY` are bound to the published app and are unset in this run, so the model and fal were not called. This is not evidence that AdPilot produces professional advertisements.

## What changed

Phase 2.2 requires a passing visual review before a premium still is called finished. See `PHASE_2_2_BENCHMARK.md`.

The campaign path no longer treats `compileFromBrief()` as the creative director. `directCreative()` asks the model unless `ADPILOT_CREATIVE_DIRECTOR=brief`. That compiler is labeled `Direction source: brief compiler, not a model.` An invalid model response is rejected. It is not replaced with the compiler.

The model call uses the same Chat Completions shape already used for Instagram vision in `src/lib/instagram/customer.ts`:

- Endpoint: `https://api.openai.com/v1/chat/completions`
- Model: `OPENAI_AGENT_MODEL`, otherwise `OPENAI_MODEL`, otherwise `gpt-4o-mini`
- `temperature: 0`
- `response_format: { type: "json_object" }`
- System message: `CREATIVE_DIRECTOR_INSTRUCTIONS`
- User message: a text JSON payload plus `image_url` parts for up to four product or logo data URIs

The system prompt is unchanged from Phase 2 and lives in `src/lib/creative/director.ts`.

Product files with an existing transparent background are kept. An opaque file is separated only when the corners share one flat color and the remaining subject is large enough. Subject pixels are not recolored. A soft contact shadow is drawn behind that cutout. If the background is not flat, or the cut is not usable, the original file is kept and the status is `review_required`. No paid background-removal API was added.

After the scene exists, text boxes move to a darker band when the proposed band is bright. A logo moves to a calmer corner when its band is noisy. If neither move is possible, rendering stops. Light text is not left on a bright field. Arabic alignment stays right.

`inspectRenderedAd` reads the finished buffer and rejects light text whose box is still bright. The optional visual model uses the same Chat Completions image input. It runs only when `ADPILOT_ALLOW_VISUAL_REVIEW=1` and `OPENAI_API_KEY` is set. A score of 9 does not override a product, logo, price, or claim problem. Retries stay at one extra scene inside the quote.

## Reel frames

`compose-video.ts` applied `setpts` immediately before `tpad`. On ffmpeg 7.0.2 that dropped the cloned tail, so the file ended at about five seconds and a later seek returned an empty PNG. Removing `setpts` from that chain keeps the five-second trim and the cloned tail. The tail is 2.2 seconds so a seek at 7 seconds, which `media-security-tests.mjs` uses, lands inside the file.

`creative-branding-tests.mjs` "a Reel opens on footage" now passes. The media-security check still fails its CTA brightness assertion: the frame exists, and the red channel in the sampled band at y=910 peaks at 204, under that test's cutoff of 210. The closing line is drawn lower on the frame. That placement was not moved.

## Files

- `src/lib/creative/director.ts`
- `src/lib/creative/openai-director.ts`
- `src/lib/creative/cutout.ts`
- `src/lib/creative/layout.ts`
- `src/lib/creative/visual-review.ts`
- `src/lib/creative/pipeline.ts`
- `src/lib/creative/quality.ts`
- `src/lib/creative/flag.ts`
- `src/lib/queries/creatives.ts`
- `src/lib/media/compose-video.ts`
- `scripts/phase2-1-creative-intelligence-tests.mjs`
- `scripts/creative-benchmark.mjs`

## Tests

`scripts/phase2-creative-engine-tests.mjs` and `scripts/phase2-1-creative-intelligence-tests.mjs`: 15 passed.

Covered here: the default director does not compile the brief, an invalid model JSON is rejected, the chat-completions body carries the product image, a flat background keeps the subject color, a noisy photo stays original, a bright scene is not finished, and a high visual score does not excuse a product complaint.

## Rollback

Leave `ADPILOT_CREATIVE_ENGINE` unset. To force the labeled compiler while the flag is on, set `ADPILOT_CREATIVE_DIRECTOR=brief`.
