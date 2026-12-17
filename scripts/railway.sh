#!/bin/sh
set -eu
: "${DATABASE_URL:?Missing private Postgres URL}"
if [ "${NODE_ENV:-}" != production ] || [ -n "${ADPILOT_LOCAL_TEST_MODE:-}" ] ||
   [ -n "${DATABASE_URL_UNPOOLED:-}" ]; then
  echo "Expected production mode and a single direct Railway database URL" >&2
  exit 1
fi
node -e '
  const value = (process.env.META_PUBLIC_ORIGIN || "").trim().replace(/\/$/, "");
  let url;
  try { url = new URL(value); } catch {}
  if (!url || url.protocol !== "https:" || url.origin !== value ||
      ["localhost","127.0.0.1","[::1]"].includes(url.hostname) || url.hostname.endsWith(".local")) {
    console.error("Set META_PUBLIC_ORIGIN to the public HTTPS origin");
    process.exit(1);
  }
'
umask 077
ADPILOT_PG_ROOT_CERT=$(mktemp)
export ADPILOT_PG_ROOT_CERT
if [ -n "${ADPILOT_PG_CA_SHA256:-}" ]; then
  node scripts/railway-ca.mjs
else
  : "${ADPILOT_PG_CA:?Missing verified Postgres CA certificate}"
  printf '%s\n' "$ADPILOT_PG_CA" > "$ADPILOT_PG_ROOT_CERT"
fi
unset ADPILOT_PG_CA
if [ "${ADPILOT_TRIAL_PREVIEW:-}" = 1 ] || [ "${ADPILOT_RESTORE_VERIFY:-}" = 1 ]; then
  if [ -n "${OPENAI_API_KEY:-}${FAL_KEY:-}${META_APP_SECRET:-}" ] ||
     [ "${ADPILOT_WORKERS_ENABLED:-0}" != 0 ] || [ "${ADPILOT_META_PUBLISH_APPROVAL:-0}" != 0 ]; then
    echo "Preview requires inactive providers and workers" >&2
    exit 1
  fi
fi
case "$1" in
  migrate) exec node scripts/migrate.mjs --restored ;;
  serve) exec ./node_modules/.bin/next start --hostname 0.0.0.0 --port "${PORT:-3000}" ;;
  *) exit 2 ;;
esac
