# Product fidelity report

Segmentation is still local. No new image model was added.

## Methods

| Method | What happens | Fidelity claim |
| --- | --- | --- |
| `existing_alpha` | A file that is already partly transparent is kept. | Kept pixels. Only the existing alpha is used. |
| `uniform_background` | Corners agree, and pixels near that color become transparent. RGB of the subject is not rewritten. | Kept pixels. |
| `edge_stopped` | Corners disagree, so a flood from the border stops at a strong color edge. | Unverified. The note says exact fidelity is not claimed. |
| `original` | The mask was speckled, too large, too small, or the boundary did not follow edges. | Unverified. The original file is kept and exact mode returns `review_required`. |

An automated test builds a rectangle on a left-to-right shade. The center stays `50, 40, 30`, the method is `edge_stopped`, and `fidelityClaim` is `unverified`. A smooth blend with no edge stays unusable. A flat white card with a brown block still uses the uniform path and keeps that brown.

Glass, reflections, thin caps, and garment edges are not solved. If the edge is weak, the flood is rejected and a person has to review. Exact mode does not store an unverified mask as a finished ad.

No customer photograph and no live composite were assessed.
