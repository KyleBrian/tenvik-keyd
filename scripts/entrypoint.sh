#!/usr/bin/env bash
#
# The container entrypoint.
#
# WHY THE MIGRATIONS RUN HERE
#
# Because nothing else ran them.
#
# The image ships the Prisma schema, the .sql files and the Prisma CLI, and
# the deployment sets POSTGRES_PRISMA_URL — but the command the container
# started with was `next start`. So the schema in the image and the schema in
# the database were allowed to drift apart, and nothing noticed until a page
# that touched the difference threw.
#
# The symptom is the one this platform is worst at explaining. A signup that
# needs the `identities` table, on a database whose migrations stopped at
# 0014, does not say "the database is behind the code". It says
#
#     The service is temporarily unavailable. Please try again.
#
# because that is what a P2021 — "the underlying table for model
# `identities` does not exist" — is classified as. The operator fills in the
# form again, and gets the same answer.
#
# So the container applies the migrations before it serves a single request.
#
# WHY IT IS SAFE TO RUN ON EVERY START
#
#   * The runner records what it has applied, so a second start is a no-op.
#   * It takes a PostgreSQL advisory lock, so three replicas starting at the
#     same time take turns instead of racing.
#   * Every migration is written to be safe to re-run.
#
# AND WHY IT FAILS LOUDLY
#
# If a migration cannot be applied, the container does not start. A container
# whose schema does not match its code serves 500s on half its pages, and a
# 500 is much harder to diagnose than a container that will not come up. The
# database is not the problem — the schema is — and the failure is in the
# log with the reason.
#
# Environment:
#
#   SKIP_MIGRATIONS=1   do not migrate. For an operator who manages the
#                       schema themselves. The application still starts.
#   MIGRATION_ATTEMPTS  how many times to try. Default 5.
#
set -euo pipefail

cd /app

if [[ "${SKIP_MIGRATIONS:-0}" == "1" ]]; then
  echo "Skipping the migrations: SKIP_MIGRATIONS=1."
else
  attempts="${MIGRATION_ATTEMPTS:-5}"
  delay="${MIGRATION_RETRY_DELAY:-10}"

  for attempt in $(seq 1 "${attempts}"); do
    if node scripts/apply-migrations.mjs; then
      echo "The database is up to date."
      break
    fi

    if [[ "${attempt}" -ge "${attempts}" ]]; then
      echo "The migrations did not apply after ${attempts} attempts." >&2
      echo "The application is not starting, because a schema that does not" >&2
      echo "match the code serves errors on every page that touches it." >&2
      echo "" >&2
      echo "To start anyway — and accept that the affected pages will fail —" >&2
      echo "set SKIP_MIGRATIONS=1 on the deployment." >&2
      exit 1
    fi

    echo "The migrations failed. Retrying in ${delay}s (${attempt}/${attempts})." >&2
    sleep "${delay}"
  done
fi

exec "$@"
