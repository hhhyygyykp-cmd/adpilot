# Real product benchmark results

The two fixture photographs are saved. They are AI-generated fictional products, not customer assets. No advertisements were produced. Paid calls were not authorized.

| Check | Result |
| --- | --- |
| Operator photographs | Not supplied. `benchmarks/creative/operator/perfume-bottle.jpg` and `second-product.jpg` are absent. |
| Logos | Not supplied. |
| Verified headlines and CTAs | The config still says `REPLACE_WITH_`. |
| Authorization | `ADPILOT_ALLOW_PAID_IMAGE` is unset. |
| Provider keys | `OPENAI_API_KEY` and `FAL_KEY` are unset in this process. |
| Provider calls | None. |
| Output files | None. No width, height, hash, or file size was measured from a generated image. |

Automated tests used tiny in-memory PNGs to check validation, the ledger, and Sharp metadata. Those files are not commercial products.

A live pair can be run later by replacing the two config cases with real paths and copy, setting the budget and the director and review ceilings, and exporting the keys into the process. The runner still refuses a third case.
