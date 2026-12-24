// Offline estimate of director-tools.mjs production reservations, in micro-USD.
// Does not load any key, contact a provider or create a grant.
import { pathToFileURL } from "node:url";
import { directorModels } from "./director-preflight.mjs";

// 64,000 input tokens at $2.50/M and 4,800 output tokens at $15/M.
const responseHold = 64_000 * 2.5 + 4_800 * 15;
const minimumImageHold = 250_000;

export function directorQuote({
  images = 5,
  calls = 5 + images,
  imageReservationMicros = minimumImageHold,
} = {}) {
  if (!Number.isSafeInteger(images) || images < 0 || images > 10)
    throw Error("Use 0 to 10 image attempts including edits.");
  // Budget one concept, one inspection per candidate, then compose and audit
  // twice. Replanning and extra art consume the same finite pool.
  if (!Number.isSafeInteger(calls) || calls < images + 5 || calls > 32)
    throw Error("Reserve at least 5 + images director calls and at most 32.");
  if (!Number.isSafeInteger(imageReservationMicros) ||
      imageReservationMicros < minimumImageHold)
    throw Error("Each image needs at least 250000 micro-USD of reservation.");
  const directorMicros = calls * responseHold;
  const imageMicros = images * imageReservationMicros;
  const totalMicros = directorMicros + imageMicros;
  if (!Number.isSafeInteger(totalMicros)) throw Error("Reservation out of range.");
  return {
    kind: "provisional-reservation",
    canSpend: false,
    fundingVerified: false,
    imageRateVerified: false,
    models: directorModels,
    calls,
    images,
    callAllowance: {
      concept: 1,
      inspect: images,
      compose: 1,
      audit: 1,
      correctionAndAudit: 2,
      extra: calls - images - 5,
    },
    responseReservationMicros: responseHold,
    imageReservationMicros,
    directorMicros,
    imageMicros,
    totalMicros,
    reservationUsd: totalMicros / 1_000_000,
    limits: [
      "Images include new generations, edits and rejected candidates.",
      "Extra planning may use the correction allowance. The worker stops at its limits.",
      "Verify current rates and the maximum cost per image before authorizing.",
      "Excludes hosting, external video, voice and any separate version.",
    ],
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const options = {};
  try {
    for (const arg of process.argv.slice(2)) {
      const match = /^--(images|calls|image-micros)=(\d+)$/.exec(arg);
      if (!match)
        throw Error("Options: --images=N --calls=N --image-micros=N");
      const key = match[1] === "image-micros" ? "imageReservationMicros" : match[1];
      if (Object.hasOwn(options, key)) throw Error("Duplicate option");
      options[key] = Number(match[2]);
    }
    console.log(JSON.stringify(directorQuote(options), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
