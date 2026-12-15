# Visual quality report

The optional reviewer is still attached in `runFlaggedCreative` when `ADPILOT_ALLOW_VISUAL_REVIEW=1` and `OPENAI_API_KEY` is set. It posts the finished JPEG to `https://api.openai.com/v1/chat/completions` with `temperature: 0` and a JSON object response.

The requested scores are art direction, composition, lighting, typography, brand, product presentation, effectiveness, and overall. `flaws` has to be a list of specific problems. A flaw that mentions the product, logo, price, or a claim rejects the image even if the overall score is high.

Premium needs an overall score of at least 7 and a number in every category. Standard needs 6. If the reviewer did not run, a premium still is `review_required` and the note says it is not aesthetically approved. A standard still can pass the hard checks, and the note says it is not aesthetically approved.

Hard checks are unchanged: dimensions, layout, unsupported claims, original pixels when fidelity is claimed, and light text on a bright box.

No live review ran. The unit test that rejects a score of 9 because the flaw says the product color is wrong is a mocked response, not a judgment of a real ad.
