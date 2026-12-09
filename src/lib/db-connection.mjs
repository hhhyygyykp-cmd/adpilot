/**
 * @param {string} connectionString
 * @param {NodeJS.ProcessEnv} [env]
 */
export function postgresConnectionString(connectionString, env = process.env) {
  if (env.NODE_ENV === "development" || env.NODE_ENV === "test") return connectionString;
  const url = new URL(connectionString);
  // Keep the host and supplied trust roots. The driver must verify both the
  // certificate chain and the hostname for every production connection.
  url.searchParams.delete("ssl");
  url.searchParams.set("sslmode", "verify-full");
  return url.toString();
}
