export const maxSunburstReferences = 4;

/** Conservative reservation for one output, plus each additional bounded photo. */
export function sunburstEditReservationMicros(referenceCount = 1) {
  return 250_000 + 50_000 * (referenceCount - 1);
}

export const sunburstTextReservationMicros = 250_000;
