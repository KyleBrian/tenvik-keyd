#!/usr/bin/env bash
# Scheduled worker.
#
# The job queue is a table in the database, and the dispatcher is an HTTP
# endpoint. Something has to call it. This is that something.
#
# It POSTs to /api/jobs/run on a loop, authenticated with CRON_SECRET as a
# bearer token. That is the same credential Vercel Schedules uses, so the endpoint
# has one machine-to-machine path and no staff password lives on the server.
#
# Environment:
#   APP_URL      base URL of the running server
#   CRON_SECRET  the shared secret the endpoint checks
#
# Usage:
#   APP_URL=http://localhost:3000 CRON_SECRET=... ./scripts/worker.sh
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

if [ -z "${CRON_SECRET:-}" ]; then
  echo "worker: CRON_SECRET must be set" >&2
  exit 1
fi

tick() {
  curl -sS -X POST "$APP_URL/api/jobs/run" \
    -H "Accept: application/json" \
    -H "Authorization: Bearer $CRON_SECRET"
}

if [ "${WORKER_ONCE:-0}" = "1" ]; then
  tick
  echo
  exit 0
fi

echo "worker: ticking $APP_URL every ${INTERVAL}s"

while true; do
  if RESULT=$(tick); then
    echo "$(date -Is) $RESULT"
  else
    echo "$(date -Is) worker: tick failed, retrying next interval" >&2
  fi
  sleep "$INTERVAL"
done
