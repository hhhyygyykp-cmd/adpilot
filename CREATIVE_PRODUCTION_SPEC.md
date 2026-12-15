# Creative production spec

`CreativeProductionSpec` in `src/lib/creative/spec.ts` is the contract between the director and the renderer. The renderer accepts only these fields. It does not accept SVG, HTML, or JavaScript from the model.

## Fields

| Field | Role |
| --- | --- |
| concept, objective, emotionalResponse, visualStory | What the ad is for |
| heroSubject, productPlacement, environment | What is shown |
| cameraAngle, cameraDistance, lighting, materials, palette | How it is photographed |
| composition, negativeSpace, visualHierarchy | How the frame is organized |
| typographyDirection, logoPlacement, headlinePlacement, ctaPlacement | Where type and the logo go |
| format | `feed` 1080×1350, `square` 1080×1080, or `story` 1080×1920 |
| productPreservation | `exact`, `flexible`, or `none` |
| prohibitedChanges, negativeConstraints | What the image must not do |
| generationPrompt | Scene prompt. For `exact`, it asks for an empty set |
| layout | Pixel boxes with a role and an alignment |
| acceptance | Checks the reviewer can name |
| approach | One of the capabilities below |
| headline, supportingCopy, cta, caption | Copy taken from the brief |
| productAssetIds, logoAssetId | Authorized files |

Approaches are capabilities, not industry templates: `premium_product`, `luxury_editorial`, `lifestyle`, `minimal`, `bold_promotional`, `conceptual`, `launch`, `collection`, `service`, `seasonal`.

Layout roles are `scene`, `product`, `logo`, `headline`, `support`, `offer`, and `cta`. Text, logo, and product boxes must sit inside a 48 pixel margin, stay on the canvas, and must not overlap each other. The scene may be full bleed.

A price or percent in the headline, support, CTA, or caption must appear in the saved evidence. A high aesthetic score cannot override that check. The aesthetic score is left null.

## Director prompt

This is the prompt stored in `CREATIVE_DIRECTOR_INSTRUCTIONS`:

> You are the creative director for one advertisement. Use only the validated brief, the named products, the brand facts, and the reference assets in the payload. Do not invent a product shape, a price, a discount, a testimonial, or a logo. Do not apply a fixed scene for an industry. Choose one approach and one layout that fit this brief. Return one JSON object with the CreativeProductionSpec fields: concept, objective, emotionalResponse, visualStory, heroSubject, productPlacement, environment, cameraAngle, cameraDistance, lighting, materials, palette, composition, negativeSpace, visualHierarchy, typographyDirection, logoPlacement, headlinePlacement, ctaPlacement, format, productPreservation, prohibitedChanges, generationPrompt, negativeConstraints, layout, acceptance, approach, headline, supportingCopy, cta, caption, productAssetIds, logoAssetId. The generation prompt describes an empty scene when product preservation is exact. It must not ask for Arabic text, a price, a phone number, or a redrawn logo. Layout regions are pixel boxes on the named canvas.

The campaign path does not send this prompt to a model unless a caller passes one. It compiles the spec from the validated brief. Camera angle and distance stay "Not specified in the brief" when the brief has no separate camera fields.

## Example

Compiled from a perfume brief whose composition says "full bleed" and whose product file id is present. This is a structured spec, not a generated advertisement.

```json
{
  "concept": "The bottle stands alone",
  "heroSubject": "مسك الليل",
  "environment": "Dark quiet set",
  "lighting": "Soft side light",
  "cameraAngle": "Not specified in the brief",
  "format": "feed",
  "approach": "premium_product",
  "productPreservation": "exact",
  "generationPrompt": "Empty commercial set for مسك الليل. Dark quiet set. Soft side light. No product, no packaging, no logo, no letters, no numbers.",
  "headline": "مسك الليل",
  "layout": [
    { "role": "scene", "x": 0, "y": 0, "width": 1080, "height": 1350 },
    { "role": "product", "x": 120, "y": 200, "width": 840, "height": 648 },
    { "role": "logo", "x": 868, "y": 72, "width": 140, "height": 96, "align": "right" },
    { "role": "headline", "x": 72, "y": 1070, "width": 936, "height": 100, "align": "right" }
  ]
}
```

The same compiler, given a restaurant brief that says "split", a gym brief that says "minimal", a fashion brief that says "collection", or a service brief that says "service", produces a different scene prompt. It does not look up a fixed room for the category.

## Generation request

Exact product, standard tier, feed:

```json
{
  "modelId": "fal-ai/flux/dev",
  "prompt": "Empty commercial set. No product, no packaging, no logo, no letters, no numbers.",
  "image_size": { "width": 1080, "height": 1350 },
  "num_images": 1,
  "output_format": "jpeg",
  "enable_safety_checker": true,
  "referenceImagesSentToModel": false
}
```

Premium, flexible preservation, two references:

```json
{
  "modelId": "fal-ai/gemini-3.1-flash-image-preview/edit",
  "image_urls": ["data:image/png;base64,..."],
  "num_images": 1,
  "aspect_ratio": "4:5",
  "resolution": "1K",
  "output_format": "png",
  "limit_generations": true
}
```

The data URI is built from the authorized file in memory. It is not written into the fal job settings. Those settings store the model id, the size, and the reference count.

Draft, only when the tier is explicitly draft and preservation is not exact:

```json
{
  "modelId": "fal-ai/flux/schnell",
  "image_size": "portrait_4_3",
  "num_inference_steps": 4,
  "labeled": "draft"
}
```

`portrait_4_3` is the named Schnell portrait preset. It is not 4:5. The renderer then fits that image inside 1080×1350 with `contain`, so the frame is not a center crop of a square.
