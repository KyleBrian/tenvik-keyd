#!/usr/bin/env bash
# The deployment gate. One command, one answer.
#
#   1. the deployment configuration cannot fail the build
#   2. the code passes its own checks
#   3. the schema is on the database
#   4. every tenant-scoped table really has row-level security
#   5. the public pages publish nothing they should not
#   6. the app builds
#   7. sign-in is handed to Auth0, nothing accepts a password, and a broken
#      database is reported clearly
set -uo pipefail

# The gate runs against the checkout it lives in, wherever that checkout is.
cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# Load .env the way the application does, so the gate tests the database the
# application will actually talk to. A real environment variable still wins
# over the file, because a deployment host configures the environment and the
# file is only a development convenience.
eval "$(node scripts/load-env.mjs --shell)"

# The schema reads POSTGRES_PRISMA_URL; the scripts in this folder have
# always spoken about DATABASE_URL. Both names are exported, pointing at the
# same connection string, so nothing depends on which one it looks for.
export POSTGRES_PRISMA_URL="${POSTGRES_PRISMA_URL:-${DATABASE_URL:-postgresql://postgres@localhost:5433/tenvik?host=/tmp/pgrun}}"
export DATABASE_URL="${DATABASE_URL:-$POSTGRES_PRISMA_URL}"
export APP_ENCRYPTION_KEY="${APP_ENCRYPTION_KEY:-0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0}"
export APP_URL="${APP_URL:-http://localhost:3100}"
export NEXT_PUBLIC_SITE_URL="${NEXT_PUBLIC_SITE_URL:-http://localhost:3100}"
export SUPPORT_EMAIL="${SUPPORT_EMAIL:-care@bknglabs.dev}"
export SUPPORT_PHONE="${SUPPORT_PHONE:-0758034649}"
export DIAGNOSTIC_TOKEN="${DIAGNOSTIC_TOKEN:-gate-token}"

# The local binaries, not `npx`. `npx` reaches for the network when a package
# is missing, and a gate that quietly downloads a different version of the
# tool it is meant to be testing is not a gate.
BIN="./node_modules/.bin"

fails=0
step() { printf "\n\033[1m── %s\033[0m\n" "$1"; }
ok()   { printf "  \033[32mPASS\033[0m  %s\n" "$1"; }
bad()  { printf "  \033[31mFAIL\033[0m  %s\n" "$1"; fails=$((fails+1)); }
skip() { printf "  \033[33mSKIP\033[0m  %s\n" "$1"; }

step "1. the deployment configuration is sound"
if node scripts/check-deploy-config.mjs >/tmp/gate-config.log 2>&1; then
  ok "the build cannot fail on a misconfigured root, lockfile or package manager"
else
  bad "the deployment configuration is wrong"; grep -E "FAIL" /tmp/gate-config.log | head -10
fi

step "2. typecheck"
if "$BIN/tsc" --noEmit >/tmp/gate-tsc.log 2>&1; then ok "tsc --noEmit"; else bad "tsc --noEmit"; tail -20 /tmp/gate-tsc.log; fi

step "3. unit and integration tests"
# The production package ships no test files, so the suite is optional. When
# one is present it is run; when it is absent the step is skipped rather
# than failed, because "no tests" is not the same as "tests failed".
#
# The runner is the PROJECT's runner, not vitest. This package runs its
# tests with `tsx --test`, and vitest is not a dependency of it — so a
# gate that called `node_modules/.bin/vitest` reported a failure for a
# tool that was never going to be there, and the real suite never ran.
if ! find . -name '*.test.ts' -not -path './node_modules/*' -print -quit | grep -q .; then
  skip "unit and integration tests (none in this package)"
elif npm test >/tmp/gate-tests.log 2>&1; then
  ok "the test suite passed ($(grep -coE '^ok [0-9]+' /tmp/gate-tests.log || true) assertions)"
else
  bad "the test suite"; grep -E "not ok|FAIL|×" /tmp/gate-tests.log | head -10
fi

step "4. tenant isolation is switched on in the database"
if node scripts/verify-rls.mjs >/tmp/gate-rls.log 2>&1; then
  ok "$(grep -c '  ok ' /tmp/gate-rls.log) tenant-scoped tables protected"
else
  bad "row-level security is incomplete"; grep -E "NO RLS|NO POLICY|NOT FORCED|MISSING" /tmp/gate-rls.log | head -10
fi

# 4b. PROVE the isolation, do not just report it.
#
# The RLS policies were enabled on every table and the gate reported the
# tenant isolation as complete — and it was not. PostgreSQL does not apply
# a table's policies to the role that owns the table, and the application
# role owns every table, so every policy was skipped for the only role
# that ever connected. A check that asks "is RLS enabled? is there a
# policy?" cannot see that.
#
# The only way to know the isolation is real is to try to cross it.
if "$BIN/tsx" scripts/e2e-isolation.ts >/tmp/gate-isolation.log 2>&1; then
  ok "one operator cannot read or write another operator's data"
else
  bad "the tenant isolation does not hold"; tail -20 /tmp/gate-isolation.log
fi

# 4c. THE DATABASE MATCHES THE SCHEMA.
#
# The schema is what the application expects. The migrations are what a
# deployment actually receives. A column that is in the schema but in no
# migration file exists ONLY in a database somebody ran `prisma db push`
# against — so a deployment that was migrated rather than pushed does not
# have it, and the first query that names the column fails with Prisma's
# P2022: "The column does not exist in the current database".
#
# That is not hypothetical. `vouchers.radius_username` was in the schema and
# in no migration, and the voucher page and voucher creation both answered
# 500 on a live deployment — with an empty body, because the failure path
# on those routes was never written down.
if node scripts/check-schema.mjs >/tmp/gate-schema.log 2>&1; then
  ok "$(grep -oE 'Checked [0-9]+ table\(s\) and [0-9]+ column\(s\)' /tmp/gate-schema.log | tail -1)"
else
  bad "the database does not match the schema"; grep -E "MISSING|NOT NULL" /tmp/gate-schema.log | head -10
fi

# 4d. THE MIGRATIONS HAVE ALL BEEN APPLIED.
#
# "Which migrations does this database have?" had no answer. There was no
# ledger, so the only way to find out was to run them all again and watch —
# and a second run died on a policy that had already been created, leaving
# the deployment's database half-migrated.
#
# The ledger is the answer, and this step reads it. It is a separate step
# from the schema check because the two answer different questions: the
# schema check asks whether the columns are there, and this asks whether
# everything that was supposed to be applied was.
if node scripts/apply-migrations.mjs --status >/tmp/gate-migrations.log 2>&1; then
  ok "$(grep -oE '[0-9]+ file\(s\), nothing pending' /tmp/gate-migrations.log | tail -1)"
else
  bad "the database is behind the migrations"; grep -E "pending|CHANGED" /tmp/gate-migrations.log | head -10
fi

# 4e. Runtime artifact allowlist.
if node scripts/check-deployment-artifact.mjs >/tmp/gate-artefact.log 2>&1; then
  ok "the deployment artefact carries the product, not the repository"
else
  bad "the deployment artefact carries development tooling or mock data"
  grep -E "FAIL" /tmp/gate-artefact.log | head -10
fi

step "5. cross-platform session continuity"
if node scripts/verify-session-continuity.mjs >/tmp/gate-session-continuity.log 2>&1; then
  ok "sliding expiry, revocation-safe renewal, local logout and account switching"
else
  bad "cross-platform session continuity is incomplete"; tail -20 /tmp/gate-session-continuity.log
fi

step "5. the public pages publish nothing they should not"
if [ ! -f lib/public-disclosure.test.ts ]; then
  skip "public disclosure (no test in this package)"
elif npm test -- lib/public-disclosure.test.ts >/tmp/gate-disclosure.log 2>&1; then
  ok "no secret names, table names, API paths or build-time file reads"
else
  bad "a public page publishes internals"; grep -E "not ok|FAIL|×" /tmp/gate-disclosure.log | head -10
fi

step "6. production build"
if npm run build >/tmp/gate-build.log 2>&1; then
  ok "next build ($(grep -cE '^[├└│]' /tmp/gate-build.log) routes)"
else
  bad "next build"; tail -20 /tmp/gate-build.log
fi

step "7. the live behaviour: Auth0 is the only sign-in"
GOOD=3200
BAD=3201

# The platform does not check passwords. Auth0 does, and the platform only
# trusts a verified Auth0 profile. These checks prove that sign-in is handed
# to Auth0, that nothing the platform still serves accepts a password, and
# that a broken database is reported clearly.
for variable in AUTH0_DOMAIN AUTH0_CLIENT_ID AUTH0_CLIENT_SECRET AUTH0_SECRET AUTH0_MGMT_CLIENT_ID AUTH0_MGMT_CLIENT_SECRET; do
  if [ -z "${!variable:-}" ]; then bad "$variable is not set, so the Auth0 integration is incomplete"; fi
done
AUTH0_HOST="${AUTH0_DOMAIN#https://}"
AUTH0_HOST="${AUTH0_HOST%/}"

# The broken-database server has to be broken under BOTH names. The Prisma
# schema reads POSTGRES_PRISMA_URL, and the scripts in this folder speak
# about DATABASE_URL. Injecting the wrong URL under one of them leaves the app
# reading the good one, and a negative test that cannot go negative is not a
# test. The URL is derived from the real connection string so the failure is
# about the password, not about a database that does not exist.
BAD_DATABASE_URL=$(node -e '
const u = new URL(process.env.POSTGRES_PRISMA_URL || process.env.DATABASE_URL);
u.password = "WRONG-PASSWORD";
u.protocol = "postgresql:";
u.hostname = "127.0.0.1";
if (!u.port) u.port = "5433";
u.search = "";
u.hash = "";
process.stdout.write(u.toString());
')

# A server left over from an earlier run would still be holding the port,
# and the gate would then be testing THAT server instead of this build.
for port in $GOOD $BAD; do
  fuser -k "${port}/tcp" >/dev/null 2>&1 || true
done
sleep 2

# The good server signs users in through Auth0 and builds its callback from
# APP_BASE_URL, so that is pointed at this server rather than production.
( APP_BASE_URL="http://localhost:$GOOD" "$BIN/next" start -p $GOOD >/tmp/gate-good.log 2>&1 & echo $! >/tmp/gate-good.pid )
( POSTGRES_PRISMA_URL="$BAD_DATABASE_URL" DATABASE_URL="$BAD_DATABASE_URL" APP_BASE_URL="http://localhost:$BAD" \
  "$BIN/next" start -p $BAD >/tmp/gate-bad.log 2>&1 & echo $! >/tmp/gate-bad.pid )
sleep 14

status_of() { curl -s -o /tmp/gate-probe.body -w "%{http_code}" --max-time 45 "$@"; }
location_of() { curl -s -o /dev/null -D - --max-time 45 "$@" | tr -d '\r' | awk 'tolower($1)=="location:"{print $2}'; }

# Sign-in is Auth0's. The platform's own /auth/login must hand the visitor to
# Auth0's hosted authorise endpoint, and sign-up must reach Auth0's sign-up
# screen. If either goes anywhere else, the platform is handling credentials
# again.
loc=$(location_of "http://localhost:$GOOD/auth/login")
case "$loc" in
  "https://$AUTH0_HOST/authorize"*) ok "sign-in hands the visitor to Auth0" ;;
  *) bad "sign-in went to '$loc' instead of Auth0" ;;
esac

loc=$(location_of "http://localhost:$GOOD/auth/login?screen_hint=signup")
case "$loc" in
  *"screen_hint=signup"*) ok "sign-up reaches Auth0's sign-up screen" ;;
  *) bad "sign-up went to '$loc' instead of Auth0's sign-up screen" ;;
esac

# Tenvik sign-out is local and must return to the app's own login screen.
# Exercise the POST route used by the web, Android WebView and desktop shell.
loc=$(location_of -X POST "http://localhost:$GOOD/api/auth/logout")
case "$loc" in
  "http://localhost:$GOOD/login?signed_out=1"*) ok "sign-out returns to Tenvik login without provider navigation" ;;
  *) bad "sign-out went to '$loc' instead of Tenvik login" ;;
esac

curl -s -D /tmp/gate-logout.headers -o /dev/null -X POST "http://localhost:$GOOD/api/auth/logout"
if grep -iq '^set-cookie: isp_session=;' /tmp/gate-logout.headers &&
   grep -iq '^set-cookie: tenvik_org=;' /tmp/gate-logout.headers; then
  ok "sign-out clears both the session and previous organisation preference cookies"
else
  bad "sign-out did not clear both app cookies"
fi

code=$(status_of -H "Origin: http://localhost:$GOOD" -H "Sec-Fetch-Site: same-origin" -X POST "http://localhost:$GOOD/api/auth/session/refresh")
if [ "$code" = "204" ]; then
  ok "session renewal is a quiet no-op when no Tenvik session exists"
else
  bad "unauthenticated session renewal answered $code instead of 204"
fi

code=$(curl -s -D /tmp/gate-refresh.headers -o /tmp/gate-probe.body -w "%{http_code}" --max-time 45 \
  -H "Origin: http://localhost:$GOOD" \
  -H "Sec-Fetch-Site: same-origin" \
  -H "Cookie: isp_session=invalid-session-token" \
  -X POST "http://localhost:$GOOD/api/auth/session/refresh")
if [ "$code" = "401" ] && grep -iq '^set-cookie: isp_session=;' /tmp/gate-refresh.headers; then
  ok "an invalid or revoked session is rejected and its stale cookie is cleared"
else
  bad "an invalid session renewal answered $code or did not clear its cookie"
fi

loc=$(location_of "http://localhost:$GOOD/api/auth/account-switch")
case "$loc" in
  "https://$AUTH0_HOST/authorize"*"prompt=login"*) ok "account switching requests a fresh Auth0 login" ;;
  *) bad "account switching went to '$loc' without a fresh login prompt" ;;
esac


# The password endpoints are gone. Their route files must not exist, and the
# running server must not answer a password POST with anything that signs in.
if [ ! -e app/api/auth/login/route.ts ] && [ ! -e app/api/auth/register/route.ts ]; then
  ok "the password sign-in and sign-up routes are removed from the source"
else
  bad "a password sign-in or sign-up route still exists in the source"
fi
for route in login register; do
  code=$(status_of -X POST "http://localhost:$GOOD/api/auth/$route")
  case "$code" in
    404) ok "POST /api/auth/$route no longer exists" ;;
    *) bad "POST /api/auth/$route answered $code" ;;
  esac
done

# The sign-in page offers Auth0 and no password field.
code=$(status_of "http://localhost:$GOOD/login")
if [ "$code" = "200" ] && ! grep -qi 'type="password"' /tmp/gate-probe.body; then
  ok "the sign-in page renders with no password field"
else
  bad "the sign-in page answered $code or still has a password field"
fi

# Protected pages send a signed-out visitor to sign-in.
loc=$(location_of "http://localhost:$GOOD/organisations")
case "$loc" in
  */login*) ok "a signed-out visitor is sent to sign-in" ;;
  *) bad "a signed-out visitor to /organisations was sent to '$loc'" ;;
esac

# The bridge turns a verified Auth0 sign-in into the platform session. With no
# Auth0 session it must refuse, not create one.
loc=$(location_of "http://localhost:$GOOD/api/auth/bridge")
case "$loc" in
  */login*) ok "the bridge refuses a visitor Auth0 has not signed in" ;;
  *) bad "the bridge sent a visitor with no Auth0 session to '$loc'" ;;
esac

# Signed-in pages (organisation home, dashboard, phone step) need a real Auth0
# session, which a headless gate cannot create without a user's mailbox. They
# are covered by the browser run of sign-up, email verification, sign-in and
# sign-out, not by this gate.
skip "signed-in pages: need a real Auth0 session (browser flow covers them)"

# The customer portal has to load for a subscriber. It shares the root
# layout with everything else, so anything that breaks the layout breaks
# the portal — and a portal that returns 500 is a portal nobody can pay
# their bill through.
code=$(status_of "http://localhost:$GOOD/portal/login")
if [ "$code" = "200" ]; then
  ok "the customer portal loads"
else
  bad "the customer portal answered $code"; head -c 300 /tmp/gate-probe.body; echo
fi

# A broken database answers 503 and names the failure, rather than 500 with
# an empty body. The diagnostic endpoint is the owner's view of the same
# failure.
code=$(status_of "http://localhost:$BAD/api/diagnostic")
if [ "$code" = "404" ]; then ok "the diagnostic endpoint is closed without the token"; else bad "diagnostics answered $code without a token"; fi

code=$(status_of -H "x-diagnostic-token: $DIAGNOSTIC_TOKEN" "http://localhost:$BAD/api/diagnostic")
if [ "$code" = "503" ] && grep -q "credentials_rejected" /tmp/gate-probe.body; then
  ok "the diagnostic endpoint names the failure for the owner"
else
  bad "the diagnostic endpoint answered $code"
fi

kill "$(cat /tmp/gate-good.pid)" 2>/dev/null
kill "$(cat /tmp/gate-bad.pid)" 2>/dev/null

printf "\n"
if [ "$fails" -eq 0 ]; then
  printf "\033[32mALL GATES PASSED\033[0m\n"
else
  printf "\033[31m%s GATE(S) FAILED\033[0m\n" "$fails"
fi
exit "$fails"
