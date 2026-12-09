# Quality review report

Hard checks and the visual score stay separate. A score cannot mark an ad ready when the product, logo, price, or claim check failed.

## Hard checks

These do not call a model:

- Canvas size is 1080×1350, 1080×1080, or 1080×1920.
- Layout boxes stay on the canvas, inside the margin, and do not overlap.
- Copy does not add a price or an unsupported claim that is missing from the saved facts.
- Exact fidelity uses the original product pixels, not an image-to-image restyle, and not FLUX Schnell when the tier is premium.
- Exact fidelity also requires a usable separation. A failed cut keeps the original and stops at `review_required`.
- The finished buffer is sampled. Light text whose box averages above 170 is rejected.
- If the scene has no darker band for that text, or no calmer corner for the logo, rendering throws and the status is `review_required`.

## Visual model

`createOpenAiVisualReviewer` posts the finished JPEG to `https://api.openai.com/v1/chat/completions` with `image_url`, `temperature: 0`, and `response_format: { type: "json_object" }`. The model is `gpt-4o-mini` unless `OPENAI_AGENT_MODEL` or `OPENAI_MODEL` is set. The requested JSON has a score from 0 to 10 and notes for advertising quality, hierarchy, composition, lighting, product integration, brand, readability, logo, relevance, and professional appearance.

The call is made only when the creative engine is on, hard checks have already passed, `OPENAI_API_KEY` is set, and `ADPILOT_ALLOW_VISUAL_REVIEW=1`. Otherwise the note says the visual reviewer model was not called, and `aestheticScore` stays null.

If the reasons mention the product, logo, price, or a claim, the review is rejected even when the score is 9. One extra scene is the retry cap. A reviewer failure does not start an unbounded loop.

## What ran

Automated tests with fake scene buffers: 15 passed across the Phase 2 and Phase 2.1 files. They include a bright scene that stays `review_required` after two attempts, and a mocked score of 9 that is rejected because the reason says the product color is wrong.

No real generated advertisement was reviewed. Token usage and dollar cost for the director and the visual reviewer were not measured, because those calls were not made.
