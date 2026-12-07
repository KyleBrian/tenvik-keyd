# Unified Windows first-run and site-service architecture

**Status:** Proposed implementation contract for PR #202  
**Scope:** Windows desktop installer, first-run onboarding, local RouterOS service, and Android capability boundaries.

## Product outcome

Tenvik is one product with one customer-facing Windows installer. The RouterOS management worker and discovery agent are implementation details of that installation, not separate customer applications.

A normal ISP operator must not need PowerShell, copied service tokens, Node.js installation, service names, or manual runtime configuration. The installer and guided UI own those operations.

## Customer journey

1. **Install Tenvik** — one signed/verified Windows installer; explain the one-time Windows administrator approval required to register the background service.
2. **Sign in** — use the existing Tenvik account flow. No tenant or site identity is created before authentication.
3. **Choose organisation and site** — select an existing site or create one using existing tenant-scoped cloud APIs.
4. **Connect a router** — discover reachable MikroTik devices through the local service; let the operator select a device and enter its RouterOS API credentials.
5. **Review and confirm** — show the exact router/site binding and any proposed router-side changes. Discovery and credential storage must not silently change router configuration.
6. **Verify** — independently confirm local service health, management connector check-in, discovery collector check-in, and router reachability. Show actionable recovery guidance for each failed check.

The wizard is resumable. Closing Tenvik must not leave a half-created cloud identity or an ambiguous local setup state. Retrying an interrupted step must be idempotent.

## Component boundaries

| Component | Responsibility | Must not do |
|---|---|---|
| Tenvik Windows installer | Install desktop files and bundled site runtime; request elevation once; register/upgrade service | Create tenant/site records or collect router credentials |
| Electron main process | Own privileged desktop IPC, verify trusted renderer origin, broker typed requests | Expose arbitrary shell execution or secrets to renderer JavaScript |
| Hosted Tenvik UI | Sign-in, organisation/site selection, guided discovery, credential entry, review and progress | Open a local unauthenticated HTTP listener or store long-lived service tokens |
| Windows site service | Run as LocalService; supervise management and discovery; hold protected credentials; perform LAN operations | Expose public TCP endpoints or accept arbitrary unauthenticated commands |
| Cloud API | Authorize tenant/site actions, issue short-lived scoped setup grants, persist audit events and check-in state | Store RouterOS passwords or return reusable long-lived connector credentials to the browser |
| Android client | Sign in and use role-authorized operational dashboard | Install/manage site runtime, perform LAN discovery, provision routers, or manage connector infrastructure |

## Local IPC security contract

Use a local Windows named pipe between Electron main and the existing Windows service. Do not add a localhost TCP server.

- The service creates a pipe with an explicit restrictive DACL. SYSTEM and the service identity retain administrative access; only an interactive desktop client is granted the minimum connect/read/write rights needed by the protocol.
- The service impersonates the connecting client and validates the client token/session before accepting a request. It must not trust a pipe name, PID, or renderer-supplied user identity as authentication.
- Electron main is the only desktop component allowed to open the pipe. The preload exposes a small typed API; the renderer never receives a raw pipe handle, shell access, or service credential store access.
- Electron main only accepts calls from the expected Tenvik origin and expected top-level application window. Navigation and popup rules remain restrictive.
- Every message uses a versioned, length-bounded request/response envelope with a request ID, explicit operation enum, strict schema validation, and bounded timeouts. No generic command, path, executable, or arbitrary JSON-RPC method is allowed.
- Cloud authorization is separate from Windows local-user authorization. Tenant/site operations require a short-lived, single-use, narrowly scoped cloud grant. The service validates its signature, audience, tenant, site, operation scope, expiry, and replay identifier before acting.
- Long-lived management and collector credentials are never returned to renderer JavaScript. The cloud-to-service handoff must be encrypted to a public key owned by the local service, with private key material protected by Windows DPAPI and ACLs. The service decrypts and persists the existing separate credentials locally.
- RouterOS credentials travel only over the authenticated local IPC channel and are persisted only in the service's protected local store. They are never sent to the cloud.
- Never place secrets in command-line arguments, environment variables, logs, crash reports, URLs, or temporary plaintext files.

The exact pipe DACL, client-token validation, grant format, key provisioning, and replay store must be implemented and tested together. A named pipe by itself is not an authentication scheme.

## Installer and service lifecycle

- Keep one Windows service for management and discovery; the discovery agent remains a supervised child process.
- Keep the service under LocalService and preserve service-SID/DPAPI ACL restrictions.
- Install, upgrade, repair, and uninstall operations must be idempotent and have bounded waits.
- Upgrade preserves ProgramData settings and protected secrets. Uninstall removes the service and binaries but preserves protected data unless the operator explicitly chooses a separately confirmed data purge.
- Installer failure must produce a nonzero exit code and a diagnostic log without a modal prompt in silent/automated mode.
- Do not require inbound firewall rules, router port forwarding, or a public RouterOS API. RouterOS API plaintext remains restricted to a trusted private LAN until API-SSL support is implemented.

## Android authorization boundary

The Android restriction is enforced on the server, not by hiding controls.

- Use a server-verifiable platform marker bound to the authenticated session, not a client-controlled request header alone.
- Deny Android sessions from site-runtime enrollment, connector management, LAN discovery, router provisioning, and infrastructure mutation endpoints.
- Preserve ordinary dashboard, billing, subscriber, reporting, and other role-authorized operational capabilities.
- Add negative tests for every restricted endpoint and positive tests for permitted operational reads/actions.

## CI acceptance architecture

Separate three layers so failures identify the broken boundary:

1. **Package verification:** assert installer contains desktop files, worker, Node runtime, discovery agent, and helper assets; verify updater metadata.
2. **Installer/service acceptance:** execute the actual installer with a bounded timeout and NSIS log; assert process exit code, installed files, service identity/account/state, protected settings, and upgrade-safe data behavior.
3. **Desktop renderer acceptance:** launch the installed app, wait for the CDP endpoint with a bounded deadline, verify offline fallback/preload/update centre, and always terminate the complete app process tree.

The installer invocation must never use an unbounded `Start-Process -Wait`. A hung installer should fail with its NSIS log, process tree, and a clear timeout within minutes rather than consuming the whole Windows job timeout. CI cancellation is not a substitute for a failed assertion.

## Delivery sequence

1. Make Windows install smoke tests bounded and diagnostic; prove the installer no longer consumes the whole job timeout.
2. Add the named-pipe protocol, DACL/client validation, Electron-main broker, and service-side request validation with focused security tests.
3. Add short-lived cloud setup grants and encrypted credential handoff; keep management and discovery credentials distinct.
4. Build the guided first-run experience around existing authenticated tenant/site APIs and local IPC.
5. Enforce Android platform restrictions server-side and add endpoint regression tests.
6. Run installer fresh-install, upgrade, repair, uninstall-preservation, service-restart, IPC authorization, onboarding retry, and Android boundary tests.
7. Only after all gates pass, merge PR #202 and publish the coordinated desktop/Android release artifacts.

## Non-negotiable acceptance criteria

- One customer download and one installer; no separate connector download.
- No customer-facing PowerShell, command prompt, Node installation, or token copy/paste.
- No long-lived connector secrets in the renderer or cloud response payloads.
- No unauthenticated local TCP listener or permissive named pipe.
- No router-side writes without an explicit review/confirmation step.
- No Android route around server-side site-administration authorization.
- Windows install and smoke tests finish within explicit deadlines and provide diagnostic artifacts on failure.
- A green build alone is not sufficient; the full customer journey and security boundaries must be tested before release.
