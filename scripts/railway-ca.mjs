import { X509Certificate } from "node:crypto";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

// Railway's Postgres image includes its public CA at the end of the chain.
// Authenticate it against the independent SHA-256 fingerprint from deploy logs
// before pg opens a connection or sends any credentials.
const url = new URL(process.env.DATABASE_URL);
const expected = process.env.ADPILOT_PG_CA_SHA256?.trim().toUpperCase();
if (!/^[a-z0-9-]+\.railway\.internal$/.test(url.hostname) ||
    !/^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(expected ?? "")) {
  throw new Error("Missing private Postgres hostname or CA fingerprint");
}
const chain = execFileSync("openssl", [
  "s_client", "-starttls", "postgres", "-connect", url.hostname + ":" + (url.port || "5432"),
  "-servername", url.hostname, "-showcerts",
], { encoding: "utf8", timeout: 15000, input: "", env: { PATH: process.env.PATH } });
const pem = chain.match(/-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/g)?.at(-1);
if (!pem) throw new Error("Postgres did not present a certificate chain");
const root = new X509Certificate(pem);
if (!root.ca || root.fingerprint256 !== expected || !root.verify(root.publicKey)) {
  throw new Error("Postgres CA fingerprint mismatch");
}
writeFileSync(process.env.ADPILOT_PG_ROOT_CERT, pem + "\n", { mode: 0o600 });
