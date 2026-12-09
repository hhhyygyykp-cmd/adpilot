# Ad quality evaluation

Quality is split in `reviewCreative`. Hard failures reject the ad. The aesthetic score is always null in this phase, so it cannot hide a wrong product, logo, price, or offer.

## Hard checks

- Width and height equal 1080×1350, 1080×1080, or 1080×1920 for the requested format.
- Layout boxes stay inside the canvas and the 48 pixel margin. Text, logo, and product boxes do not overlap.
- A price, percent, or unsupported claim in the copy is missing from the saved evidence.
- `productPreservation: exact` requires the original product buffer to be the pixels that were composited.
- A required logo id requires the uploaded logo, fitted inside its box. The image model is not asked to draw it.
- Premium output is rejected if the provider id is `fal-ai/flux/schnell`.
- Exact output is rejected if the provider id is an image-to-image model.

Arabic and mixed Arabic-English copy go through the existing Noto Sans Arabic renderer. Right-to-left briefs place the text boxes on the right. A headline that does not fit its box throws, the attempt is counted, and the status becomes `review_required` with the sentence "This is not a finished professional advertisement."

## Retries and money

The quote authorizes one retry. The loop stops when the next attempt would pass `authorizedUsd`. A provider exception is `failed` and does not keep retrying. A quote that is too small is `not_started` and the scene function is not called.

`generation_status` may be `review_required`. That file is not stored as a finished creative.

## What was run

Automated, with a fake scene buffer:

| Check | Result |
| --- | --- |
| Spec rejects "50% off" when the evidence has no discount | Pass |
| Spec allows "AED 40" when the evidence contains it | Pass |
| Off-canvas headline | Pass, rejected |
| Perfume, restaurant, gym, real estate, fashion, and service briefs | Six different scene prompts |
| Exact product | `imageUrls` is empty and the model is `fal-ai/flux/dev` |
| Two product data URIs on a flexible premium spec | Both URIs are on the Gemini edit request |
| Native sizes | 1080×1350, 1080×1080, 1080×1920 |
| Other customer's logo | Rejected |
| Arabic headline renders to a 1080×1350 JPEG | Pass |
| Overlapping text regions | Rejected |
| Cramped headline | Two attempts, then `review_required` |
| Authorized budget $0.01 | Zero scene calls |
| Thrown provider error | `failed`, zero completed attempts |
| Premium with no reference | Schnell is not selected |
| Legacy `falGenerateStill` still precedes `falGenerateVideo` | Pass |

`scripts/phase2-creative-engine-tests.mjs` and `scripts/video-format-tests.mjs`: 15 passed.

## What was not run

No fal.ai image was requested. No OpenAI image or director call was requested. The benchmark script refuses without `ADPILOT_ALLOW_PAID_IMAGE=1`. There are no before-and-after photographs in this change. Mocked scene buffers do not show that the advertisements look better.

The two existing video frame tests still fail while decoding `composeVideoAd` output (`Input Buffer is empty`). A standalone ffmpeg image2pipe of a lavfi clip works. The video composer was not edited.

## Reading a result

`ready` means the hard checks passed on the composited file. It does not mean a person has approved the photograph. `review_required` means the engine stopped rather than label a failed render as a finished ad. `not_started` means the quote or the key did not allow a call.
