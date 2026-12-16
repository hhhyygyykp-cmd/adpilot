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
  if (env.ADPILOT_PG_ROOT_CERT) url.searchParams.set("sslrootcert", env.ADPILOT_PG_ROOT_CERT);
  if (env.ADPILOT_TRIAL_PREVIEW === "1") url.searchParams.set("options", "-c search_path=adpilot_trial");
  return url.toString();
}
