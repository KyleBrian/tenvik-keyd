#!/usr/bin/env bash
# Bring a local PostgreSQL up for the sandbox.
#
# Postgres lives on the container disk, not on the workspace mount, so it is
# gone after every sandbox reset while the code survives. This puts it back.
#
# The details matter:
#
#   * Port 5433, not 5432. The platform's DATABASE_URL points there, and a
#     different port keeps this from colliding with a Postgres that is
#     already running in the image.
#   * The socket directory is /tmp/pgrun. A socket in the workspace mount
#     fails, because Postgres refuses to create a Unix socket on a network
#     filesystem.
#   * TCP uses scram-sha-256, NOT trust. Under trust every password is
#     accepted, so the "a wrong password is rejected" test in the deployment
#     gate silently passes and proves nothing.
#   * It runs as the postgres system user. Postgres refuses to start as root.
#
# Usage: bash scripts/pg-bootstrap.sh
set -euo pipefail

PG_VERSION="${PG_VERSION:-15}"
PG_BIN="/usr/lib/postgresql/${PG_VERSION}/bin"
PGDATA="${PGDATA:-/tmp/pgdata}"
PGSOCKET="${PGSOCKET:-/tmp/pgrun}"
PGPORT="${PGPORT:-5433}"
DB_NAME="${DB_NAME:-tenvik}"
APP_USER="${APP_USER:-app_user}"
APP_PASSWORD="${APP_PASSWORD:-tenvik}"
SUPERUSER_PASSWORD="${SUPERUSER_PASSWORD:-postgres}"

if [[ ! -x "${PG_BIN}/initdb" ]]; then
  echo "PostgreSQL ${PG_VERSION} is not installed." >&2
  echo "  apt-get update && apt-get install -y postgresql-${PG_VERSION}" >&2
  exit 1
fi

if ! id postgres >/dev/null 2>&1; then
  echo "The postgres system user does not exist. Install postgresql-${PG_VERSION}." >&2
  exit 1
fi

# Already running?
if "${PG_BIN}/pg_isready" -h 127.0.0.1 -p "${PGPORT}" >/dev/null 2>&1; then
  echo "PostgreSQL is already up on ${PGPORT}."
else
  if [[ ! -s "${PGDATA}/PG_VERSION" ]]; then
    echo "Initialising a new cluster in ${PGDATA}..."
    rm -rf "${PGDATA}"
    mkdir -p "${PGDATA}" "${PGSOCKET}"
    chown -R postgres:postgres "${PGDATA}" "${PGSOCKET}"
    chmod 700 "${PGDATA}"

    # initdb refuses to initialise a cluster with scram host auth unless the
    # superuser has a password, so it is set here, out of band.
    printf '%s' "${SUPERUSER_PASSWORD}" > /tmp/.pgpass-init
    chown postgres:postgres /tmp/.pgpass-init
    chmod 600 /tmp/.pgpass-init

    su postgres -c "${PG_BIN}/initdb \
      --pgdata=${PGDATA} \
      --auth-local=trust \
      --auth-host=scram-sha-256 \
      --username=postgres \
      --pwfile=/tmp/.pgpass-init" > /tmp/initdb.log 2>&1

    rm -f /tmp/.pgpass-init

    cat >> "${PGDATA}/postgresql.conf" <<CONF

# --- tenvik sandbox ---
port = ${PGPORT}
unix_socket_directories = '${PGSOCKET}'
listen_addresses = '127.0.0.1'
password_encryption = 'scram-sha-256'
CONF
  fi

  mkdir -p "${PGSOCKET}"
  chown postgres:postgres "${PGSOCKET}"

  echo "Starting PostgreSQL on ${PGPORT}..."
  su postgres -c "${PG_BIN}/pg_ctl -D ${PGDATA} -l /tmp/postgres.log -o '-p ${PGPORT}' -w start"
fi

# The application role. Migrations need it to exist, because they create
# policies and grants for it.
export PGPASSWORD="${SUPERUSER_PASSWORD}"
if ! "${PG_BIN}/psql" -h 127.0.0.1 -p "${PGPORT}" -U postgres -tAc \
     "SELECT 1 FROM pg_roles WHERE rolname='${APP_USER}'" | grep -q 1; then
  "${PG_BIN}/psql" -h 127.0.0.1 -p "${PGPORT}" -U postgres -c \
    "CREATE ROLE ${APP_USER} LOGIN PASSWORD '${APP_PASSWORD}'"
fi

if ! "${PG_BIN}/psql" -h 127.0.0.1 -p "${PGPORT}" -U postgres -tAc \
     "SELECT 1 FROM pg_database WHERE datname='${DB_NAME}'" | grep -q 1; then
  "${PG_BIN}/createdb" -h 127.0.0.1 -p "${PGPORT}" -U postgres "${DB_NAME}"
fi

# The application role owns the database and the public schema.
#
# In PostgreSQL 15 the public schema is owned by pg_database_owner, so a role
# that is merely granted CONNECT on the database cannot CREATE in it. That
# failure looks like this:
#
#   ERROR: permission denied for schema public
#
# and it hits `prisma db push` on the very first table. Owning the database
# makes the schema writable, and the migrations that create policies and
# grants need it anyway.
"${PG_BIN}/psql" -h 127.0.0.1 -p "${PGPORT}" -U postgres -c \
  "ALTER DATABASE ${DB_NAME} OWNER TO ${APP_USER}" > /dev/null
"${PG_BIN}/psql" -h 127.0.0.1 -p "${PGPORT}" -U postgres -d "${DB_NAME}" -c \
  "ALTER SCHEMA public OWNER TO ${APP_USER}" > /dev/null
"${PG_BIN}/psql" -h 127.0.0.1 -p "${PGPORT}" -U postgres -d "${DB_NAME}" -c \
  "GRANT ALL ON SCHEMA public TO ${APP_USER}" > /dev/null
"${PG_BIN}/psql" -h 127.0.0.1 -p "${PGPORT}" -U postgres -d "${DB_NAME}" -c \
  "GRANT ALL ON DATABASE ${DB_NAME} TO ${APP_USER}" > /dev/null

# A FreeRADIUS database, with the stock schema.
#
# The platform does not embed FreeRADIUS — an ISP runs its own — but the
# provisioner still has to be exercised against the real tables. A writer
# that puts the reply attributes in radcheck instead of radreply passes
# against a fake and fails against FreeRADIUS, and that is exactly the
# class of bug a fake cannot catch.
#
# So the sandbox gets a FreeRADIUS database with the unmodified schema, and
# RADIUS_DB_URL points at it.
RADIUS_DB_NAME="${RADIUS_DB_NAME:-freeradius}"
if ! "${PG_BIN}/psql" -h 127.0.0.1 -p "${PGPORT}" -U postgres -tAc \
     "SELECT 1 FROM pg_database WHERE datname='${RADIUS_DB_NAME}'" | grep -q 1; then
  "${PG_BIN}/createdb" -h 127.0.0.1 -p "${PGPORT}" -U postgres "${RADIUS_DB_NAME}"
fi

"${PG_BIN}/psql" -h 127.0.0.1 -p "${PGPORT}" -U postgres -c \
  "ALTER DATABASE ${RADIUS_DB_NAME} OWNER TO ${APP_USER}" > /dev/null
"${PG_BIN}/psql" -h 127.0.0.1 -p "${PGPORT}" -U postgres -d "${RADIUS_DB_NAME}" -c \
  "ALTER SCHEMA public OWNER TO ${APP_USER}" > /dev/null
"${PG_BIN}/psql" -h 127.0.0.1 -p "${PGPORT}" -U postgres -d "${RADIUS_DB_NAME}" -c \
  "GRANT ALL ON SCHEMA public TO ${APP_USER}" > /dev/null

# The stock FreeRADIUS schema. Applying it again is harmless.
#
# It is applied AS the application role, over TCP, so the tables belong to
# the role that writes to them. Applying it as the superuser leaves tables
# the writer cannot touch, and the first provision then fails with
# "permission denied for table radcheck" — a confusing way to discover that
# the schema was applied by the wrong user.
PGPASSWORD="${APP_PASSWORD}" "${PG_BIN}/psql" \
  -h 127.0.0.1 -p "${PGPORT}" -U "${APP_USER}" -d "${RADIUS_DB_NAME}" -q \
  -f "$(dirname "${BASH_SOURCE[0]}")/../prisma/freeradius-schema.sql" > /dev/null

echo "PostgreSQL is up."
echo "  DATABASE_URL=postgresql://${APP_USER}:${APP_PASSWORD}@127.0.0.1:${PGPORT}/${DB_NAME}"
echo "  RADIUS_DB_URL=postgresql://${APP_USER}:${APP_PASSWORD}@127.0.0.1:${PGPORT}/${RADIUS_DB_NAME}"
echo "  socket: ${PGSOCKET}"
