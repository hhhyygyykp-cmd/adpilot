# Image provider comparison

Checked against fal.ai pages on 9 Dec 2026 (Asia/Dubai). Prices below are the published figures from those pages. None of them were measured by a call from this branch. A higher price was not treated as higher advertising quality.

| Model id | What the page supports | Aspect relevant to ads | Published price | Used for |
| --- | --- | --- | --- | --- |
| `fal-ai/flux/schnell` | Text to image. This integration sends no `image_url`. | Named sizes include `portrait_4_3` and `portrait_16_9`. No 4:5 preset in the existing client. | $0.003 per megapixel, already in `fal-models.ts` | Explicit draft only |
| `fal-ai/flux/dev` | Text to image. Schema shows `image_size` as an enum or `{ width, height }`. | Custom 1080×1350, 1080×1080, 1080×1920 | $0.025 per megapixel, rounded up | Standard empty scene, including the protected-product path |
| `fal-ai/flux/dev/image-to-image` | One `image_url`. `strength` defaults toward a large change. | Named sizes, not a 4:5 preset | $0.03 per megapixel, rounded up | Listed, not selected. It restyles the product. |
| `fal-ai/flux-pro/kontext` | One required `image_url`. | `1:1`, `3:4`, `9:16`. No `4:5`. | Not on the page we checked | Listed, not billed |
| `fal-ai/flux-pro/kontext/max` | Same single-image edit shape | Same aspect list | Not verified | Not billed |
| `fal-ai/flux-kontext/dev` | `image_url` required, default 28 steps | Not used for 4:5 | Not verified | Not billed |
| `fal-ai/gemini-3.1-flash-image-preview/edit` | `image_urls`, up to 14 | Enum includes `4:5`, `1:1`, and `9:16` | $0.08 per image at 1K. 2K is 1.5× and 4K is 2×. Web search adds $0.015 and is not enabled. | Premium flexible edit only |
| OpenAI image generation | Not wired | Schema was not verified in this change | Not used | Not called |

Third-party pages quoted different Gemini prices. Those numbers are not used.

## Why these defaults

- Draft stays on Schnell because the product already prices it and the request can be labeled draft. It has no reference-image input in this client, so it cannot carry a real bottle, plate, or garment.
- Standard uses FLUX dev for the set only. The product file is composited afterwards from the original bytes. Image-to-image would change packaging, so it is the wrong tool when preservation is `exact`.
- Premium uses the Gemini edit endpoint because the fal page documents both a list of reference images and a native 4:5 aspect, and it publishes a per-image price. The output is still not accepted as exact packaging. Exact ads keep the FLUX dev empty-set path even on the premium tier.
- Kontext is a real edit model. It is one image, it has no 4:5, and we did not find a price, so the engine will not start a paid Kontext call.
- No background-removal endpoint was confirmed. The compositor does not invent a cutout. A JPEG product photo keeps the pixels inside its box, including its original background.

## Request rules

- Customer files are read with the customer id and business id. The MIME must be JPEG, PNG, or WebP.
- The bytes are passed as a `data:` URI only on a provider that documents `image_url` or `image_urls`.
- Job settings stored in the database do not include those bytes.
- If the selected model has no published price, the choice is `blocked` and no subscribe call is built.
- A premium request with no reference returns "FLUX Schnell was not substituted."

## Estimates, not invoices

| Run | Estimate | Measured |
| --- | --- | --- |
| Feed, FLUX dev, one generation | 2 MP × $0.025 = $0.05 | None |
| Same, with the authorized retry | $0.10 | None |
| Feed, Gemini edit, one 1K image | $0.08 | None |
| Same, with the authorized retry | $0.16 | None |
| Draft Schnell feed portrait preset | Existing $0.003/MP path | None |
| Director, removal, aesthetic review | $0, because they are not called | None |

`scripts/creative-benchmark.mjs` prints the six comparison cases and exits 2. `measuredImages` is 0.
