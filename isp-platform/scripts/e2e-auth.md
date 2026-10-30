# End-to-end auth check

Drives a real browser through the whole account lifecycle against a running
server: sign up, sign out, sign in, request a reset, reset the password,
sign in with the new one, and confirm the old one is dead. Then it checks
the SEO surface and that every public page resolves.

## Running it

The server must be running in DEVELOPMENT mode, because the reset link is
only printed to the log outside production — a live reset token in a log
file is a live reset token, and the gate requires BOTH a non-production
build and an explicit opt-in.

```bash
# terminal 1
MAIL_LOG_RESET_LINK=true npx next dev -p 3143

# terminal 2
node scripts/e2e-auth.mjs
```

Override the target with `E2E_BASE_URL` and `E2E_SERVER_LOG`.

## What it asserts

- a new signup reaches the console, and the new tenant has starter plans
- the console offers a sign-out, and the console is closed afterwards
- sign-in works with the credentials the signup created
- the forgot-password page gives the SAME answer for a real account and an
  unknown one — no account enumeration
- a reset link is issued, the reset succeeds, the new password works and the
  old one does not
- /sitemap.xml, /robots.txt, the social card and the favicon all respond
- the sitemap is absolute and never lists the console or the portal
- robots.txt blocks the console and points at the sitemap
- every public page responds 200
