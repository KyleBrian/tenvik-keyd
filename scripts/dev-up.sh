#!/usr/bin/env bash
# Bring the local verification stack back up.
#
# The sandbox is reset between sessions, which takes PostgreSQL with it —
# the data directory lives in /workspace so the seed survives, but the
# server and its user do not. This puts it back.
#
#   bash scripts/dev-up.sh
#
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PGBIN=/usr/lib/postgresql/15/bin
PGDATA=/workspace/.pgdata
PGSOCK=/workspace/.pgrun
PORT=5432

cd "$ROOT"

# --- PostgreSQL -----------------------------------------------------------
if ! id postgres >/dev/null 2>&1; then
  echo "installing postgresql-15…"
  apt-get update -qq
  apt-get install -y --no-install-recommends postgresql-15 >/dev/null
fi

mkdir -p "$PGSOCK"
chown -R postgres:postgres "$PGDATA" "$PGSOCK"

if ! "$PGBIN/pg_isready" -h 127.0.0.1 -p $PORT >/dev/null 2>&1; then
  echo "starting postgres…"
  su postgres -c "$PGBIN/pg_ctl -D $PGDATA -o '-p $PORT -k $PGSOCK -c listen_addresses=127.0.0.1' -l /workspace/pg-server.log start" >/dev/null
  sleep 4
fi
"$PGBIN/pg_isready" -h 127.0.0.1 -p $PORT

# --- environment ----------------------------------------------------------
if [ ! -f .env ]; then
  echo "writing .env…"
  KEY=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
  cat > .env <<EOF
POSTGRES_PRISMA_URL=postgresql://postgres:tenvik@127.0.0.1:5432/tenvik
DATABASE_URL=postgresql://postgres:tenvik@127.0.0.1:5432/tenvik
APP_ENCRYPTION_KEY=$KEY
APP_URL=http://127.0.0.1:3100
NEXT_PUBLIC_SITE_URL=http://127.0.0.1:3100
SKIP_MIGRATIONS=1
SUPPORT_EMAIL=ops@tenvik.test
SUPPORT_PHONE=+254700000000
PORTAL_DEV_SHOW_OTP=true
EOF
  cp .env .env.local
fi

# --- dev server -----------------------------------------------------------
if ! curl -s -o /dev/null --max-time 5 http://127.0.0.1:3100/login; then
  echo "starting next dev on 3100…"
  nohup npx next dev -p 3100 > /workspace/dev.log 2>&1 &
  sleep 20
fi

echo
echo "console:  http://127.0.0.1:3100"
echo "sign in:  operator@riverside.co.ke / Tenvik#2026"
