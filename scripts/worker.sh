#!/usr/bin/env bash
# Scheduled worker.
#
# The job queue is a table in the database, and the dispatcher is an HTTP
# endpoint. Something has to call it. This is that something.
#
# It signs in as a staff user, then POSTs to /api/jobs/run on a loop. The
# sign-in is real rather than a shared secret because the endpoint is
# staff-only, and every request it makes is a billing action.
#
# The credentials come from the environment, so they are not in this file
# and not in the repository:
#
#   WORKER_EMAIL     a staff account, normally the admin
#   WORKER_PASSWORD  that account's password
#   APP_URL          the base URL of the running server
#
# Usage:
#   APP_URL=http://localhost:3000 WORKER_EMAIL=... WORKER_PASSWORD=... \
#     ./scripts/worker.sh
#
# Options:
#   WORKER_INTERVAL  seconds between ticks. Default 30.
#   WORKER_ONCE      set to 1 to run a single tick and exit.
#
# For a production deployment, run this under systemd or a process
# supervisor, not in a terminal. See scripts/worker.service.example and
# docs/RUNBOOK.md.

set -uo pipefail

APP_URL="${APP_URL:-http://localhost:3000}"
INTERVAL="${WORKER_INTERVAL:-30}"
COOKIE_JAR="$(mktemp -t isp-worker-cookies.XXXXXX)"

cleanup() { rm -f "$COOKIE_JAR"; }
trap cleanup EXIT

if [ -z "${WORKER_EMAIL:-}" ] || [ -z "${WORKER_PASSWORD:-}" ]; then
  echo "worker: WORKER_EMAIL and WORKER_PASSWORD must be set" >&2
  exit 1
fi

# Sign in. The endpoint answers with a redirect to the dashboard and sets the
# session cookie, so the cookie jar is what we actually want.
login() {
  rm -f "$COOKIE_JAR"
  curl -sS -o /dev/null \
    -c "$COOKIE_JAR" \
    -X POST "$APP_URL/api/auth/login" \
    -H "Content-Type: application/x-www-form-urlencoded" \
    --data-urlencode "email=$WORKER_EMAIL" \
    --data-urlencode "password=$WORKER_PASSWORD"
}

tick() {
  curl -sS -b "$COOKIE_JAR" -X POST "$APP_URL/api/jobs/run" \
    -H "Accept: application/json"
}

# Log in and confirm it worked. An expired or revoked session is the most
# likely reason a worker goes quiet, so it is worth saying out loud.
if ! login; then
  echo "worker: could not reach $APP_URL" >&2
  exit 1
fi

if ! grep -q "isp_session" "$COOKIE_JAR"; then
  echo "worker: sign-in failed — check WORKER_EMAIL and WORKER_PASSWORD" >&2
  exit 1
fi

echo "worker: signed in to $APP_URL, ticking every ${INTERVAL}s"

if [ "${WORKER_ONCE:-0}" = "1" ]; then
  tick
  echo
  exit 0
fi

while true; do
  RESULT=$(tick)
  if [ -z "$RESULT" ]; then
    # No session, or the server is down. Re-authenticate and try again
    # rather than ticking forever with a dead cookie.
    if login && grep -q "isp_session" "$COOKIE_JAR"; then
      RESULT=$(tick)
    fi
  fi
  echo "$(date -Is) $RESULT"
  sleep "$INTERVAL"
done
