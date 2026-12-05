# Native authentication handoff

Tenvik uses Auth0 for credentials and its own database-backed session for
application authorization. Installed clients must not copy the browser's
Auth0 cookies or place a Tenvik session token in a URL.

## Flow

1. The installed client generates a random PKCE verifier and independent
   random state value.
2. It computes the SHA-256 PKCE challenge and opens the fixed
   `/api/auth/native/start` endpoint in the system browser.
   The same handoff supports sign-up with Auth0's `screen_hint=signup`, so
   Android and Electron return to the app after account creation and any
   required phone-onboarding step.
3. The start endpoint validates the platform, challenge and state, then stores
   a short-lived HTTP-only intent cookie. The caller cannot supply a callback
   URL.
4. Auth0 completes its normal Universal Login flow and returns to the existing
   `/api/auth/bridge` route.
5. The bridge requires a verified email, resolves the Tenvik identity, applies
   the existing phone-onboarding requirement and checks organisation access.
6. The server stores a random one-time handoff code as a hash in the existing
   `identity_tokens` table. The payload binds the code to the PKCE challenge,
   state, client platform and selected organisation. The code expires after
   two minutes.
7. The browser redirects to the fixed `tenvik://auth/callback` URI with only
   the handoff code and state.
8. The installed client posts the code, verifier and state to
   `/api/auth/native/exchange` over HTTPS.
9. The server atomically consumes the code, revalidates staff membership and
   tenant status, and creates a new 14-day revocable Tenvik session. The raw
   session token is returned once in the HTTPS response; only its hash is
   stored in Postgres.
10. The native client installs the token as the `isp_session` HTTP-only,
    Secure, SameSite=Lax cookie for the canonical Tenvik origin.

## Session continuity

- Operator sessions have a **sliding 14-day expiry**. The browser, Android
  WebView and Electron shell mount the same lightweight session-continuity
  client.
- It renews on app entry and at most every 12 hours while the page is visible.
  Backgrounded clients do not keep sessions alive.
- `POST /api/auth/session/refresh` requires a same-origin request, resolves
  the current identity and active organisation membership, and updates only
  the database row matching the current session ID and SHA-256 token hash.
  The row must still be unrevoked and unexpired. It then resets the
  HTTP-only cookie expiry. The raw token is never returned to JavaScript.
- A missing, expired or revoked session is not recreated. If a stale cookie
  is present, the refresh endpoint clears it.
- The browser cookie store, Android WebView cookie store and Electron
  persistent cookie store retain the session across ordinary app restarts.
  Android flushes its cookie store when the activity pauses. On restart the
  server validates the existing database session and the client quietly
  renews it if still valid.

## Local sign-out and account switching

POST `/api/auth/logout` revokes the current database session, clears both
`isp_session` and the `tenvik_org` preference cookie, and returns to
`/login?signed_out=1` inside Tenvik. It does not navigate to the provider or
clear unrelated sessions on other devices.

After local sign-out, the login screen offers **Use a different account**.
In a browser it starts a fresh Auth0 login through the server SDK. Android and
Electron use the existing system-mediated PKCE handoff and ask Auth0 for
`prompt=login` with `max_age=0`. This forces a fresh authentication step;
whether a social identity provider also displays its own account chooser
depends on that provider's upstream session and connection configuration.
The ordinary sign-in action remains available separately.

Provider-wide logout remains a distinct operation and must never be implied
by local sign-out.

## Client storage

- **Electron:** the temporary PKCE verifier and state are encrypted with
  Electron `safeStorage`. On Linux, the client refuses the insecure
  `basic_text` fallback when no desktop keyring is available. The returned
  session token is installed directly into Electron's persistent cookie store
  and is not written to a plaintext file.
- **Android:** the verifier and state are encrypted with an AES-GCM key held
  by Android Keystore. Auth0 opens in Android Custom Tabs. The returned
  session is installed into the WebView cookie store as HTTP-only and Secure.
- **Browser:** the existing Auth0-to-Tenvik bridge remains unchanged for
  ordinary web sign-in.

## Operational constraints

- A handoff code is single-use and short-lived. If the browser is closed,
  network exchange fails, or the code expires, the user starts sign-in again.
- A native session is independent of the browser's session cookie. Browser
  sign-out does not silently copy or transfer native credentials.
- Do not log the handoff code, PKCE verifier, or returned session token.
- Do not add the session token to callback query parameters, local storage,
  deep-link payloads or analytics.

## iOS status

The repository does not currently contain a Capacitor iOS project or an iOS
native authentication plugin. iOS Safari can use the web sign-in flow, but
there is no native iOS app handoff or IPA release yet. A native iOS target
needs an Xcode-generated Capacitor project, an
`ASWebAuthenticationSession` implementation, Keychain-backed verifier
storage, the callback URL registration and simulator/device testing. App
Store distribution additionally requires Apple signing and provisioning.
