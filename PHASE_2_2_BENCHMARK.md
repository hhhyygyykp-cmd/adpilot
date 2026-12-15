# Phase 2.2 benchmark

This branch continues PR #48. `ADPILOT_CREATIVE_ENGINE` stays off. The legacy still path is unchanged as the rollback.

No provider was called. `OPENAI_API_KEY`, `FAL_KEY`, and `ADPILOT_ALLOW_PAID_IMAGE` are unset in this process. There are no live before-and-after advertisements, and this is not a production-ready claim.

## Runner

Phase 2.3 removed the synthetic cards from this runner. See `PHASE_2_3_BENCHMARK_INTEGRITY.md`. The checks below are what 2.2 validated before that change.

`scripts/creative-benchmark.mjs` writes five synthetic reference PNGs, then `planBenchmark` checks, for every case:

- The reference file exists and sniffs as JPEG, PNG, or WebP.
- Business, product, objective, headline, CTA, and a brief concept are present.
- The format is feed, square, or story.
- Fal image estimates, plus director and visual-review ceilings, fit the budget.
- `ADPILOT_ALLOW_PAID_IMAGE=1`, `OPENAI_API_KEY`, and `FAL_KEY` are all present.

`runControlledComparison` is not entered until that plan says `liveAllowed`. A missing file, a text file, or a missing authorization returns before `produce` is called. Tests cover that.

The five cases share one reference per case across the legacy call and the engine call. Headlines and CTAs are the same for both. They are synthetic cards, not customer photographs.

| Case | Headline | Format | Reference |
| --- | --- | --- | --- |
| perfume-en | Night musk | feed | `benchmarks/creative/references/perfume-en.png` |
| restaurant | Tonight's bass | feed | `benchmarks/creative/references/restaurant.png` |
| service | Book a session | square | `benchmarks/creative/references/service.png` |
| perfume-ar | مسك الليل | feed | `benchmarks/creative/references/perfume-ar.png` |
| gym | Evening class | square | `benchmarks/creative/references/gym.png` |

## What a live run would do

Only after `liveAllowed` is true does the script call fal and the creative pipeline. Legacy uses `fal-ai/flux/schnell` with `square_hd` or `portrait_4_3`, four steps, and JPEG. The engine uses the production director, `runCreativeProduction` at the standard tier, and the scene model selected for that tier. Outputs would be written under `benchmarks/creative/output`. That branch did not run.

## Tests

Automated, with no network: `scripts/phase2-2-benchmark-tests.mjs` passed, including the budget stop and the identical-brief check. Those producers are fakes. They are not live model results.

`creative-branding-tests.mjs` and `media-security-tests.mjs` both passed after the closing CTA was moved into the sampled band. The Reel duration was not changed.
