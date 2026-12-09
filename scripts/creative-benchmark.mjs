// Live comparison of the legacy still path and the creative engine.
// It makes no provider call unless ADPILOT_ALLOW_PAID_IMAGE=1, both keys are present,
// and the estimated spend is within ADPILOT_BENCHMARK_MAX_USD (default 0.50).

const cases = [
  { business: "perfume", product: "Night musk bottle", language: "en", format: "feed", kind: "product" },
  { business: "restaurant", product: "Grilled sea bass plate", language: "en", format: "feed", kind: "product" },
  { business: "service", product: "Consultation", language: "en", format: "square", kind: "service" },
  { business: "perfume", product: "مسك الليل", language: "ar", format: "feed", kind: "product" },
  { business: "gym", product: "Evening class", language: "en", format: "square", kind: "service" },
];

const openai = Boolean(process.env.OPENAI_API_KEY?.trim());
const fal = Boolean(process.env.FAL_KEY?.trim());
const authorized = process.env.ADPILOT_ALLOW_PAID_IMAGE === "1";
const maxUsd = Number(process.env.ADPILOT_BENCHMARK_MAX_USD || "0.50");

console.log(JSON.stringify({
  authorized,
  openaiKeyPresent: openai,
  falKeyPresent: fal,
  maxUsd,
  compared: cases,
  legacy: "fal-ai/flux/schnell text-to-image, then the fixed Sharp layout",
  creativeEngine: "Model creative director, native canvas, original product pixels, original logo",
  measuredImages: 0,
  measuredCostUsd: null,
}, null, 2));

if (!authorized || !openai || !fal) {
  console.error("Blocked: no live image or director call was made. This process has no usable provider authorization.");
  process.exit(2);
}
if (!Number.isFinite(maxUsd) || maxUsd <= 0 || maxUsd > 2) {
  console.error("Blocked: ADPILOT_BENCHMARK_MAX_USD must be above 0 and at most 2.");
  process.exit(2);
}
console.error("Authorized keys are present, but this runner does not start a batch until reference files are passed in. No call was made.");
process.exit(2);
