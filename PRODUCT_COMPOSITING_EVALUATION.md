# Product compositing evaluation

No paid background-removal service was added. The local step is in `src/lib/creative/cutout.ts`.

## What it does

| Input | Result |
| --- | --- |
| PNG or WebP that is already partly transparent | Used as-is. Method `existing_alpha`. |
| Opaque file whose four corners are one flat color, and the remaining subject is between 8% and 85% of the frame and at least 15% of each side | Those background pixels become transparent. Their RGB is not rewritten. Method `uniform_background`. A blurred contact shadow is placed behind the cutout. |
| Anything else | The original buffer is kept. Method `original`. The run is `review_required` when exact product pixels were required. |

A test builds a white card with a `#884422` rectangle. After removal, the center pixel is still `136, 68, 34`, and the corner alpha is 0. After the shadow, that center pixel is unchanged. A card whose corners disagree stays the original file and is marked unusable.

## What it does not do

It does not handle a room, a table, a model, or a gradient. It does not protect a glass edge, a bottle cap, or a garment against a similar color. Those photos fail the corner check or the size check and stay original for review.

That is a limit of this phase, not a claim that segmentation works on real product photography. No customer photograph was processed.
