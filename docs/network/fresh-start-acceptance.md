# Fresh-start acceptance

The start-over test for a new operator. One disposable organisation goes
from an empty setup page to a first subscriber on a real router.

## What it needs

| Variable | Why |
| --- | --- |
| `DATABASE_URL` or `POSTGRES_PRISMA_URL` | The instance's database. The seed writes a tenant, a site, a package and a session. |
| `APP_ENCRYPTION_KEY` | The instance's key, so the router password and subscriber password can be sealed. |
| `FRESH_START_BASE_URL` | Where the app is running, e.g. `http://localhost:3000`. |
| `FRESH_START_ROUTER_HOST` | The MikroTik the app can reach. Default `192.168.50.1`. |
| `ROUTEROS_USER` / `ROUTEROS_PASSWORD` | That router's API account. |
| `FRESH_START_RADIUS_IP` | The RADIUS server address written into the router. Default `127.0.0.1`. |

The app must be running and share the database named above. The script
seeds a session; it does not go through Auth0, because Auth0 is not what
this test is about.

## The run

```bash
pnpm exec tsx scripts/fresh-start-e2e.ts seed --label demo1
pnpm exec tsx scripts/fresh-start-e2e.ts run  --label demo1
pnpm exec tsx scripts/fresh-start-e2e.ts reset --label demo1
```

`seed` creates `fresh-start-demo1`, its administrator, a site and a
package, and writes the session cookie to `.fresh-start/demo1.json`.
`run` uses that cookie to assert:

1. `/dashboard/setup` opens.
2. `/dashboard/network/guide` renders.
3. `/api/network/devices` adopts the router.
4. `/api/network/site-runtime/device-authorizations` returns a setup code.
5. `/api/plans` creates the first package.
6. `/api/subscribers` creates the first subscriber and returns its PPPoE
   username and password.
7. The subscriber page and the live-connection endpoint answer.

A pass is exit 0. Any other result exits 1 and prints the failing checks.

## Reset

`reset` deletes organisations whose slug starts with `fresh-start-` and
the matching `fresh-start+…@tenvik.test` identities. It refuses to run with
`NODE_ENV=production` unless `--allow-production` is passed.

## What it does not prove

- The Auth0 sign-up and email-verification journey. Use a real mailbox for
  that; the harness starts one step later, at the setup page.
- That the Windows connector actually ran. The test enrols the code; the
  connector still has to be installed and started to write accounts.
- A live PPPoE session. The connection endpoint is checked; a session
  exists only when a client dials the router.
