# Live visual benchmark

No samples were generated. Do not read this file as a quality comparison.

## What was checked

This process environment, on 9 Dec 2026 (Asia/Dubai):

| Name | In this process |
| --- | --- |
| `OPENAI_API_KEY` | Unset |
| `FAL_KEY` | Unset |
| `OPENAI_MODEL` | Unset |
| `ADPILOT_ALLOW_PAID_IMAGE` | Unset |
| `ADPILOT_ALLOW_LIVE_OPENAI` | Unset |

The published app has personal secrets named `OPENAI_API_KEY` and `FAL_KEY` bound to it. Those values are not loaded here, and they were not read.

## Runner

`scripts/creative-benchmark.mjs` prints the comparison cases and exits 2 unless all of the following are true:

- `ADPILOT_ALLOW_PAID_IMAGE=1`
- `OPENAI_API_KEY` is set
- `FAL_KEY` is set
- `ADPILOT_BENCHMARK_MAX_USD` is above 0 and at most 2 (default 0.50)

Even then it does not start a batch until reference files are supplied. A run in this session exited 2. `measuredImages` is 0. `measuredCostUsd` is null.

## Cases prepared, not rendered

The same brief and reference would be used for the legacy FLUX Schnell path and the flagged engine:

| Case | Language | Format |
| --- | --- | --- |
| Perfume bottle | English | 1080×1350 |
| Restaurant plate | English | 1080×1350 |
| Consultation, no packaged product | English | 1080×1080 |
| Perfume bottle | Arabic | 1080×1350 |
| Gym class | English | 1080×1080 |

There are no before-and-after images.
