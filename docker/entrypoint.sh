#!/bin/sh
set -eu

if [ -n "${SCAPE_DRIVERS:-}${SCAPE_INIT_SCRIPT:-}" ]; then
  if [ "$(id -u)" != 0 ]; then
    echo "Driver installation and the init script require container root at startup." >&2
    exit 1
  fi
  if [ -n "${SCAPE_DRIVERS:-}" ]; then
    "$(dirname "$0")/install-drivers.sh"
  fi
  if [ -n "${SCAPE_INIT_SCRIPT:-}" ]; then
    /bin/sh -- "$SCAPE_INIT_SCRIPT"
  fi
fi

if [ "$(id -u)" = 0 ]; then
  export HOME=/home/node USER=node LOGNAME=node
  exec setpriv --reuid=node --regid=node --init-groups -- "$@"
fi
exec "$@"
