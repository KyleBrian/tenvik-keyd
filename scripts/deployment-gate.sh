#!/usr/bin/env bash
# The deployment gate. One command, one answer.
#
#   1. the deployment configuration cannot fail the build
#   2. the code passes its own checks
#   3. the schema is on the database
#   4. every tenant-scoped table really has row-level security
#   5. the public pages publish nothing they should not
#   6. a signup works, and a broken database is reported clearly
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
if ! ls lib/**/*.test.ts >/dev/null 2>&1 && [ -z "$(find . -name '*.test.ts' -not -path './node_modules/*' -print -quit)" ]; then
  skip "unit and integration tests (none in this package)"
elif "$BIN/vitest" run >/tmp/gate-vitest.log 2>&1; then
  ok "$(grep -oE 'Tests +[0-9]+ passed \([0-9]+\)' /tmp/gate-vitest.log | tail -1)"
else
  bad "vitest"; grep -E "FAIL|×" /tmp/gate-vitest.log | head -10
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

step "5. the public pages publish nothing they should not"
if [ ! -f lib/public-disclosure.test.ts ]; then
  skip "public disclosure (no test in this package)"
elif "$BIN/vitest" run lib/public-disclosure.test.ts >/tmp/gate-disclosure.log 2>&1; then
  ok "no secret names, table names, API paths or build-time file reads"
else
  bad "a public page publishes internals"; grep -E "FAIL|×" /tmp/gate-disclosure.log | head -10
fi

step "6. production build"
if npm run build >/tmp/gate-build.log 2>&1; then
  ok "next build ($(grep -cE '^[├└│]' /tmp/gate-build.log) routes)"
else
  bad "next build"; tail -20 /tmp/gate-build.log
fi

step "7. the live behaviour"
GOOD=3200
BAD=3201

# The sign-up creates a real tenant, so the email has to be different on
# every run. A fixed address means the second run of the gate against the
# same database fails with "that email is already registered" — and a gate
# that only passes the first time it is run is a gate nobody trusts.
RUN_ID=$(date +%s)

# The wrong-password URL is derived from the real connection string rather
# than written out by hand. A hardcoded one tests a different database than
# the one the build just used, and if that database does not exist the test
# fails for the wrong reason — which is the worst kind of gate failure,
# because it looks like a real failure.
#
# The broken server has to be broken under BOTH names. The Prisma schema
# reads POSTGRES_PRISMA_URL, and the scripts in this folder speak about
# DATABASE_URL. Injecting the wrong URL under one of them leaves the app
# reading the good one — so the "broken database" server was talking to a
# perfectly healthy database, and the two checks below passed for the wrong
# reason. A negative test that cannot go negative is not a test.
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
# The gate has to be the thing it says it is.
#
# `fuser` is used because `ss` is not installed everywhere, and a cleanup
# step that silently does nothing is a cleanup step that is not there.
for port in $GOOD $BAD; do
  fuser -k "${port}/tcp" >/dev/null 2>&1 || true
done
sleep 2

( "$BIN/next" start -p $GOOD >/tmp/gate-good.log 2>&1 & echo $! >/tmp/gate-good.pid )
( POSTGRES_PRISMA_URL="$BAD_DATABASE_URL" DATABASE_URL="$BAD_DATABASE_URL" \
  "$BIN/next" start -p $BAD >/tmp/gate-bad.log 2>&1 & echo $! >/tmp/gate-bad.pid )
sleep 14

code=$(curl -s -o /tmp/gate-reg.txt -w "%{http_code}" -D /tmp/gate-reg.hdr \
  -c /tmp/gate-good.cookies \
  -X POST "http://localhost:$GOOD/api/auth/register" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  --data-urlencode "organisation=Gate Check ISP" --data-urlencode "yourName=Gate Admin" \
  --data-urlencode "email=gate+$RUN_ID@example.com" --data-urlencode "password=Str0ng!Passw0rd#2026" \
  --data-urlencode "phone=+254700000001" --max-time 45)
regloc=$(grep -i "^location:" /tmp/gate-reg.hdr | tr -d '\r' | awk '{print $2}')

# 303, NOT 307.
#
# The two differ in one way and it is the one that matters: 307 tells the
# browser to repeat the POST at the new address, so the page the operator
# lands on is a form submission. Reloading it raises "Confirm form
# resubmission", and Forward after Back re-submits the form — which on this
# endpoint means a second registration attempt.
#
# This gate checked for 307, so it was asserting the bug. The assertion is
# also checked for the absence of 307 by name, because "the signup worked"
# and "the signup left the operator on a page they can reload" are different
# claims and the second one is the one users notice.
if [ "$code" = "303" ] && case "$regloc" in */dashboard*) true ;; *) false ;; esac; then
  ok "signup creates an operator and signs them in (303, so the landing page is a GET)"
elif [ "$code" = "303" ]; then
  bad "signup answered 303 but landed on '$regloc' instead of the console"
elif [ "$code" = "307" ]; then
  bad "signup answered 307 — the browser will re-POST and Back/Forward will misbehave"
else
  bad "signup returned $code"
fi

# The dashboard has to actually render.
#
# The gate checked that a signup SUCCEEDED and redirected. It never loaded
# the page the redirect lands on — and every operator page was returning a
# 500, because getSession() called Clerk's auth() unconditionally and Clerk
# throws when clerkMiddleware() is not installed. The gate was green the
# whole time.
SESSION_COOKIE=$(awk '$6=="isp_session"{print $7}' /tmp/gate-good.cookies | tail -1)
code=$(curl -s -o /tmp/gate-dash.txt -w "%{http_code}" \
  -H "Cookie: isp_session=$SESSION_COOKIE" \
  --max-time 45 "http://localhost:$GOOD/dashboard")
if [ "$code" = "200" ]; then
  ok "the dashboard renders for a new operator"
else
  bad "the dashboard answered $code for a signed-in operator"; head -c 300 /tmp/gate-dash.txt; echo
fi

# A new operator has no router yet. The signup has to land on the step that
# connects one, because an empty dashboard tells a new operator nothing
# about what to do next.
loc=$(curl -s -o /dev/null -D - -c /tmp/gate-flow.cookies \
  -X POST "http://localhost:$GOOD/api/auth/register" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  --data-urlencode "organisation=Flow Check ISP" --data-urlencode "yourName=Flow Admin" \
  --data-urlencode "email=flow+$RUN_ID@example.com" --data-urlencode "password=Str0ng!Passw0rd#2026" \
  --data-urlencode "phone=+254700000002" \
  --max-time 45 | grep -i "^location:" | tr -d '\r' | awk '{print $2}')
case "$loc" in
  */dashboard/network*) ok "a new operator lands on the router step" ;;
  *) bad "a new operator landed on '$loc' instead of the router step" ;;
esac

# The customer portal has to load for a subscriber. It shares the root
# layout with everything else, so anything that breaks the layout breaks
# the portal — and a portal that returns 500 is a portal nobody can pay
# their bill through.
code=$(curl -s -o /tmp/gate-portal.txt -w "%{http_code}" \
  --max-time 45 "http://localhost:$GOOD/portal/login")
if [ "$code" = "200" ]; then
  ok "the customer portal loads"
else
  bad "the customer portal answered $code"; head -c 300 /tmp/gate-portal.txt; echo
fi

code=$(curl -s -o /tmp/gate-badreg.txt -w "%{http_code}" -X POST "http://localhost:$BAD/api/auth/register" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  --data-urlencode "organisation=Gate Check ISP" --data-urlencode "yourName=Gate Admin" \
  --data-urlencode "email=gate+$RUN_ID@example.com" --data-urlencode "password=Str0ng!Passw0rd#2026" \
  --data-urlencode "phone=+254700000001" --max-time 45)
if [ "$code" = "503" ] && grep -q "credentials_rejected" /tmp/gate-badreg.txt; then
  ok "a broken database answers 503 and says why (not 500 with an empty body)"
else
  bad "a broken database answered $code"
  head -c 300 /tmp/gate-badreg.txt; echo
fi

code=$(curl -s -o /tmp/gate-diag.txt -w "%{http_code}" "http://localhost:$BAD/api/diagnostic" --max-time 30)
if [ "$code" = "404" ]; then ok "the diagnostic endpoint is closed without the token"; else bad "diagnostics answered $code without a token"; fi

code=$(curl -s -o /tmp/gate-diag2.txt -w "%{http_code}" -H "x-diagnostic-token: $DIAGNOSTIC_TOKEN" "http://localhost:$BAD/api/diagnostic" --max-time 30)
if [ "$code" = "503" ] && grep -q "credentials_rejected" /tmp/gate-diag2.txt; then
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
