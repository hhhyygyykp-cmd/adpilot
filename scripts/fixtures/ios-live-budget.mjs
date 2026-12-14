import { mkdir, open } from "node:fs/promises";
import path from "node:path";

import { isLoopback, localBudgetExhausted, lunaEndpoint, lunaRequest, lunaReservationFor, lunaReservationMicros } from "./ios-provider-requests.mjs";

const slots = Math.floor(100_000 / lunaReservationMicros);

export function createLocalLiveFetch({ directory, fetchImpl }) {
  return async (input, options) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (isLoopback(url)) return fetchImpl(input, { ...options, redirect: "error" });
    if (url.href !== lunaEndpoint) throw new Error("External request blocked by the local live AI test.");
    const standardRequest = lunaRequest(options);
    // The legacy text-only mode uses fixed-size slots, unlike Full Live's variable reservations.
    if (lunaReservationFor(standardRequest) > lunaReservationMicros) {
      throw new Error("External request blocked by the fixed reservation for the local live AI test.");
    }
    await mkdir(directory, { recursive: true, mode: 0o700 });
    for (let slot = 1; slot <= slots; slot += 1) {
      let reservation;
      try {
        reservation = await open(path.join(directory, `turn-${slot}`), "wx", 0o600);
      } catch (error) {
        if (error.code === "EEXIST") continue;
        throw error;
      }
      try {
        await reservation.writeFile(JSON.stringify({ reservedMicroUsd: lunaReservationMicros, at: new Date().toISOString() }));
        await reservation.sync();
      } finally {
        await reservation.close();
      }
      // Keep the reservation even after errors or timeouts. It also survives backend restarts.
      return fetchImpl(url, standardRequest);
    }
    return localBudgetExhausted();
  };
}
