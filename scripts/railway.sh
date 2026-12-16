#!/bin/sh
set -eu
: "${DATABASE_URL:?Missing private Postgres URL}"
: "${ADPILOT_PG_CA:?Missing verified Postgres CA certificate}"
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
printf '%s\n' "$ADPILOT_PG_CA" > "$ADPILOT_PG_ROOT_CERT"
unset ADPILOT_PG_CA
case "$1" in
  migrate) exec node scripts/migrate.mjs --restored ;;
  serve) exec ./node_modules/.bin/next start --hostname 0.0.0.0 --port "${PORT:-3000}" ;;
  *) exit 2 ;;
esac
