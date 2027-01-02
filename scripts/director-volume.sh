#!/bin/sh
# One deployment only, with no application code running before the UID drop.
set -eu
umask 077
export PATH=/usr/local/bin:/usr/bin:/bin
if [ "${ADPILOT_DIRECTOR_STAGING:-}" = 1 ] &&
   [ "${RAILWAY_ENVIRONMENT_NAME:-}" = staging ] &&
   [ "${RAILWAY_VOLUME_MOUNT_PATH:-}" = /data ] &&
   [ "${DIRECTOR_STAGE_ROOT:-}" = /data/director ] &&
   [ -n "${RAILWAY_SERVICE_ID:-}" ] && [ -n "${RAILWAY_PROJECT_ID:-}" ] &&
   [ ! -L /data ] && /usr/bin/mountpoint -q /data &&
   [ ! -L /data/director ] && [ ! -e /data/director ]; then
  # No -p, recursive operation, or ownership change for an existing path.
  /usr/bin/mkdir -m 0700 -- /data/director
  /usr/bin/chown -h node:node -- /data/director
fi
export HOME=/home/node
exec /usr/bin/setpriv --reuid=node --regid=node --clear-groups --no-new-privs \
  /usr/local/bin/node --experimental-strip-types /app/scripts/director-boot.mjs
