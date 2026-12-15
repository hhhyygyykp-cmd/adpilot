import { installFullLiveTransport } from "./ios-full-live-transport.mjs";
import { isLoopback, lunaEndpoint } from "./ios-provider-requests.mjs";

// Text-only provider evaluation. This server uses an isolated database and a separate spending ledger.
const fetchTransport = globalThis.fetch;
installFullLiveTransport({
  ledger: process.env.ADPILOT_LOCAL_FULL_LIVE_LEDGER,
  ceilingMicros: 100_000,
  fetchImpl(input, options) {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (!isLoopback(url) && url.href !== lunaEndpoint) throw new Error("Only Luna text calls are permitted in this evaluation.");
    return fetchTransport(input, options);
  },
});
