# Benchmark cost report

Measured spend is $0. No fal job and no director call was made. `measuredUsd` on the plan is null. `measuredImages` is 0.

## Published image estimates

These use the prices already in the repo. They are not invoices. Retries in the default plan are 1, so each image line is two attempts. Director and review ceilings were unset, so those lines are $0 and the plan is invalid until someone sets `ADPILOT_BENCHMARK_DIRECTOR_USD` and `ADPILOT_BENCHMARK_REVIEW_USD`. Those two variables are caps the operator authorizes. They are not a published token price.

| Case | Legacy Schnell estimate | Engine scene estimate |
| --- | --- | --- |
| perfume-en, feed | $0.0087 | $0.1000 |
| restaurant, feed | $0.0087 | $0.1000 |
| service, square | $0.0070 | $0.1000 |
| perfume-ar, feed | $0.0087 | $0.1000 |
| gym, square | $0.0070 | $0.1000 |

Image estimates alone total $0.5401. The default `ADPILOT_BENCHMARK_MAX_USD` is $0.50, so this plan also exceeds the cap before a call. Raising the cap without setting the director and review ceilings still does not start a run.

The comparison stops before the next generation when the running measured total, or the estimate when the provider did not return a dollar amount, would pass the cap.
