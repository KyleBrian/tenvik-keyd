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
export DATABASE_URL="${DATABASE_URL:-postgresql://postgres@localhost:5433/isp?host=/tmp/pgrun}"
export APP_ENCRYPTION_KEY="${APP_ENCRYPTION_KEY:-0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0}"
export APP_URL="${APP_URL:-http://localhost:3100}"
export NEXT_PUBLIC_SITE_URL="${NEXT_PUBLIC_SITE_URL:-http://localhost:3100}"
export SUPPORT_EMAIL="${SUPPORT_EMAIL:-care@bknglabs.dev}"
export SUPPORT_PHONE="${SUPPORT_PHONE:-0758034649}"
export DIAGNOSTIC_TOKEN="${DIAGNOSTIC_TOKEN:-gate-token}"

fails=0
step() { printf "\n\033[1m── %s\033[0m\n" "$1"; }
ok()   { printf "  \033[32mPASS\033[0m  %s\n" "$1"; }
bad()  { printf "  \033[31mFAIL\033[0m  %s\n" "$1"; fails=$((fails+1)); }

step "1. the deployment configuration is sound"
if node scripts/check-deploy-config.mjs >/tmp/gate-config.log 2>&1; then
  ok "the build cannot fail on a misconfigured root, lockfile or package manager"
else
  bad "the deployment configuration is wrong"; grep -E "FAIL" /tmp/gate-config.log | head -10
fi

step "2. typecheck"
if npx tsc --noEmit >/tmp/gate-tsc.log 2>&1; then ok "tsc --noEmit"; else bad "tsc --noEmit"; tail -20 /tmp/gate-tsc.log; fi

step "3. unit and integration tests"
if npx vitest run >/tmp/gate-vitest.log 2>&1; then
  ok "$(grep -oE 'Tests +[0-9]+ passed \([0-9]+\)' /tmp/gate-vitest.log | tail -1)"
else
  bad "vitest"; grep -E "FAIL|×" /tmp/gate-vitest.log | head -10
fi

step "4. tenant isolation is switched on in the database"
if node scripts/verify-rls.mjs >/tmp/gate-rls.log 2>&1; then
  ok "$(grep -c '  ok ' /tmp/gate-rls.log) tenant-scoped tables protected"
else
  bad "row-level security is incomplete"; grep -E "NO RLS|NO POLICY|MISSING" /tmp/gate-rls.log | head -10
fi

step "5. the public pages publish nothing they should not"
if npx vitest run src/lib/public-disclosure.test.ts >/tmp/gate-disclosure.log 2>&1; then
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

# A server left over from an earlier run would still be holding the port,
# and the gate would then be testing THAT server instead of this build.
# The gate has to be the thing it says it is.
for port in $GOOD $BAD; do
  for pid in $(ss -tlnp 2>/dev/null | grep -oE "pid=[0-9]+" | cut -d= -f2 | sort -u); do
    if ss -tlnp 2>/dev/null | grep ":$port " | grep -q "pid=$pid"; then
      kill "$pid" 2>/dev/null
    fi
  done
done
sleep 2

( npx next start -p $GOOD >/tmp/gate-good.log 2>&1 & echo $! >/tmp/gate-good.pid )
( DATABASE_URL="postgresql://postgres:WRONG-PASSWORD@127.0.0.1:5433/isp" \
  npx next start -p $BAD >/tmp/gate-bad.log 2>&1 & echo $! >/tmp/gate-bad.pid )
sleep 14

code=$(curl -s -o /tmp/gate-reg.txt -w "%{http_code}" -X POST "http://localhost:$GOOD/api/auth/register" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  --data-urlencode "organisation=Gate Check ISP" --data-urlencode "yourName=Gate Admin" \
  --data-urlencode "email=gate@example.com" --data-urlencode "password=Str0ng!Passw0rd#2026" --max-time 45)
if [ "$code" = "307" ]; then ok "signup creates an operator and signs them in"; else bad "signup returned $code"; fi

code=$(curl -s -o /tmp/gate-badreg.txt -w "%{http_code}" -X POST "http://localhost:$BAD/api/auth/register" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  --data-urlencode "organisation=Gate Check ISP" --data-urlencode "yourName=Gate Admin" \
  --data-urlencode "email=gate@example.com" --data-urlencode "password=Str0ng!Passw0rd#2026" --max-time 45)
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
