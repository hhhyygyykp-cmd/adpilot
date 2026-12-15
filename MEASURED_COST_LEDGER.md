# Measured cost ledger

No reservation was opened against a provider. Measured spend is $0. There is no invoice.

The default plan cannot become a live run until the operator replaces the placeholder copy, supplies the two photographs, sets `ADPILOT_ALLOW_PAID_IMAGE=1`, sets both API keys, and sets `ADPILOT_BENCHMARK_DIRECTOR_USD` and `ADPILOT_BENCHMARK_REVIEW_USD` above zero. Those two amounts are ceilings. They are not a published OpenAI token price. If a call returns only token counts, `measuredUsd` stays null and the ceiling is labeled `conservative_estimate`.

Published image rates already in the repo are used only as the reservation ceiling for fal. They are not written into `measuredUsd` unless the provider returns a dollar amount. This run received no dollar amount because it made no call.

| Field | This run |
| --- | --- |
| Calls | 0 |
| Retries | 0 |
| Director tokens | none |
| Reviewer tokens | none |
| Measured USD | 0 |
| Conservative hold | 0 |
| Abandoned runs | 0 |
