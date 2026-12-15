# Phase 2.3 benchmark integrity

This branch continues PR #49. `ADPILOT_CREATIVE_ENGINE` stays off. The legacy still path is the rollback.

No live advertisement was generated. `OPENAI_API_KEY`, `FAL_KEY`, and `ADPILOT_ALLOW_PAID_IMAGE` are unset. The shipped config still contains `REPLACE_WITH_` placeholders and points at files that are not in the repo. The runner stopped before any provider call.

## What changed

`scripts/creative-benchmark.mjs` no longer paints synthetic cards. It reads `benchmarks/creative/benchmark.config.json`, or the file named by `ADPILOT_BENCHMARK_CONFIG`. Each case needs a business name, product name, audience, objective, verified facts, headline, CTA, language, format, quality tier, brand colors, a product photograph, and an optional logo. JPEG, PNG, and WebP are accepted. A missing file, a non-image, placeholder copy, or a third case fails validation.

A first live run is limited to two cases: one perfume product and one product from another category. The same reference, facts, headline, CTA, and format are handed to both pipelines.

The legacy model cannot take a reference image. Schnell is still called as text-to-image at `square_hd` or `portrait_4_3`. The engine receives the same file and, when fidelity is exact, composites those pixels. That difference is the pipeline, not a different brief.

## Ledger

`SpendingLedger` reserves the published ceiling before each image, director, and review line. After the call:

- A dollar amount returned by the provider is stored as `measured` and the unused reservation is released.
- No dollar amount, including an OpenAI response that only has token counts, stays `measuredUsd: null`. The ceiling remains a `conservative_estimate`. It is not recorded as $0 and it is not called an invoice.
- A failed call releases the reservation.

The next reservation is refused when the held total would pass the budget.

## Outputs

`inspectBenchmarkImage` reads width, height, and MIME with Sharp and a SHA-256 of the bytes. An empty buffer is rejected. Dimensions are not written from the requested canvas.

Live files would be written only under `benchmarks/creative/output`. They are not campaign creatives and they are not published. Remove them with:

```bash
rm -rf benchmarks/creative/output
```

## Tests

`scripts/phase2-2-benchmark-tests.mjs` and `scripts/phase2-3-benchmark-integrity-tests.mjs` passed. The image bytes in those tests are in-memory fixtures. They are not product photographs and they are not evidence of advertising quality.
