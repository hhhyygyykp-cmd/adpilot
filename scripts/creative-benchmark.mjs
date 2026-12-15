// Compares the legacy still path with the creative engine on the same briefs.
// It does not call fal or OpenAI. Set ADPILOT_ALLOW_PAID_IMAGE=1 only after a person authorizes the spend.

const authorized = process.env.ADPILOT_ALLOW_PAID_IMAGE === "1";
const cases = [
  { business: "perfume", product: "Night musk bottle", format: "feed" },
  { business: "restaurant", product: "Grilled sea bass plate", format: "feed" },
  { business: "gym", product: "Evening class card", format: "square" },
  { business: "real estate", product: "Listed apartment", format: "story" },
  { business: "fashion", product: "Two garments", format: "feed" },
  { business: "service", product: "Consultation", format: "square" },
];

console.log(JSON.stringify({
  authorized,
  compared: cases,
  legacy: "fal-ai/flux/schnell text-to-image, then the fixed Sharp layout",
  creativeEngine: "CreativeProductionSpec, native canvas, original product pixels, original logo",
  measuredImages: 0,
}, null, 2));

if (!authorized) {
  console.error("Blocked: no paid image was generated. Set ADPILOT_ALLOW_PAID_IMAGE=1 only with an authorized spend.");
  process.exit(2);
}
