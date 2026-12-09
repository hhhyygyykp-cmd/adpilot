import assert from "node:assert/strict";
import { test } from "node:test";
import {
  asRecord,
  assertProductionDatabase,
  databaseRequiredError,
  embeddedDatabaseAllowed,
  isCertificateError,
  isoTimestamp,
  isSchemaError,
  publicDatabaseError,
  recoverDatabaseQuery,
} from "../src/lib/db-recovery.ts";

test("schema error migrates once and retries the same database", async () => {
  const seen = [];
  const migrated = [];
  const missing = Object.assign(new Error("relation rate_limit_buckets does not exist"), { code: "42P01" });
  const result = await recoverDatabaseQuery({
    urls: { primary: "postgres://db.internal/app", direct: "" },
    async run(url) {
      seen.push(url);
      if (seen.length === 1) throw missing;
      return "ok";
    },
    async migrate(url) {
      migrated.push(url);
    },
  });
  assert.equal(result, "ok");
  assert.deepEqual(migrated, ["postgres://db.internal/app"]);
  assert.equal(seen.length, 2);
  assert.equal(isSchemaError(missing), true);
});

test("a certificate error is not retried without verification", async () => {
  const seen = [];
  const cert = Object.assign(new Error("self signed certificate in certificate chain"), {
    code: "SELF_SIGNED_CERT_IN_CHAIN",
  });
  assert.equal(isCertificateError(cert), true);
  await assert.rejects(
    () =>
      recoverDatabaseQuery({
        urls: { primary: "postgres://db.internal/app?sslmode=verify-full", direct: "" },
        async run(url) {
          seen.push(url);
          throw cert;
        },
        async migrate() {
          throw new Error("migrate should not run");
        },
      }),
    (error) => error === cert,
  );
  assert.deepEqual(seen, ["postgres://db.internal/app?sslmode=verify-full"]);
});

test("refused pooled connection tries the direct database url", async () => {
  const seen = [];
  const refused = Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });
  const result = await recoverDatabaseQuery({
    urls: { primary: "postgres://pooler.internal/app", direct: "postgres://db.internal/app" },
    async run(url) {
      seen.push(url);
      if (url.startsWith("postgres://pooler.internal")) throw refused;
      return "ok";
    },
    async migrate() {
      throw new Error("migrate should not run");
    },
  });
  assert.equal(result, "ok");
  assert.deepEqual(seen, ["postgres://pooler.internal/app", "postgres://db.internal/app"]);
});

test("the public app refuses a shared embedded database", () => {
  assert.equal(embeddedDatabaseAllowed({ NODE_ENV: "production" }), false);
  assert.equal(embeddedDatabaseAllowed({ NODE_ENV: "development" }), true);
  assert.equal(embeddedDatabaseAllowed({ NODE_ENV: "test" }), true);
  assert.equal(embeddedDatabaseAllowed({}), false);
  assert.throws(
    () => assertProductionDatabase({ NODE_ENV: "production" }),
    (error) => error.code === "DATABASE_REQUIRED",
  );
  assert.doesNotThrow(() =>
    assertProductionDatabase({ NODE_ENV: "production", DATABASE_URL: "postgres://db.internal/app" }),
  );
  assert.doesNotThrow(() => assertProductionDatabase({ NODE_ENV: "development" }));
  assert.equal(databaseRequiredError().message.includes("postgres://"), false);
});

test("an unreadable database time does not throw", () => {
  assert.equal(isoTimestamp(null), null);
  assert.equal(isoTimestamp(new Date(Number.NaN)), null);
  assert.equal(isoTimestamp("not-a-date"), null);
  assert.equal(isoTimestamp("2026-12-05T00:00:00.000Z"), "2026-12-05T00:00:00.000Z");
  assert.equal(asRecord(null), null);
  assert.equal(asRecord([1]), null);
  assert.equal(asRecord(4), null);
  assert.deepEqual(asRecord({ views: 1 }), { views: 1 });
});

test("a database failure becomes JSON the phone can read, without the driver text", () => {
  const refused = Object.assign(new Error("connect ECONNREFUSED 10.0.0.1:5432"), { code: "ECONNREFUSED" });
  const failure = publicDatabaseError(refused);
  assert.equal(failure.status, 503);
  assert.equal(failure.message, "AdPilot could not open its database.");
  assert.equal(failure.message.includes("10.0.0.1"), false);
  assert.equal(publicDatabaseError(Object.assign(new Error("duplicate"), { code: "23505" })).status, 409);
});
