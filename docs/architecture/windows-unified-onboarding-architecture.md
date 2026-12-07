# Tenvik Windows Unified Setup and Local Runtime Architecture

**Status:** Proposed implementation baseline  
**Target release:** Desktop v1.0.8 (not publishable until acceptance gates pass)  
**Applies to:** Windows desktop installer, Electron shell, RouterOS site service, discovery agent, cloud onboarding APIs, Android authorization.

## 1. Product outcome

A customer installs Tenvik once and completes setup through a graphical, guided experience. The Windows installer owns deployment of the desktop shell and the integrated site runtime. The customer must not download a connector separately, install Node separately, paste service tokens, or run PowerShell.

The product remains one Tenvik application with distinct internal processes and trust boundaries. “One product” does not mean collapsing security identities or privileges.

## 2. Target customer journey

1. **Install:** Download one Tenvik Windows installer. Explain the service requirement before the normal Windows UAC elevation prompt. Install the desktop app and bundled runtime atomically; roll back or present actionable recovery if service installation fails.
2. **Welcome and identity:** Launch Tenvik into a first-run experience. Sign in or create an account through the existing native PKCE handoff. Never collect passwords in a local wizard or persist browser session tokens in the service.
3. **Organisation and site:** Select an existing organisation or create one using the existing cloud flows. Select/create the site to manage. The cloud remains authoritative for identity, tenant membership, site ownership and role checks.
4. **Local network discovery:** Explain that discovery runs on the ISP's Windows computer and scans only the local network ranges the operator authorizes. Show progress, found devices and clear limitations. Do not silently scan arbitrary networks.
5. **Router connection:** Select a discovered MikroTik or enter its private address. Explain why RouterOS credentials are needed, request username/password securely, validate reachability and API availability, and disclose that RouterOS API plaintext on port 8728 is permitted only on a trusted isolated LAN. Never ask the operator to expose the API to the public internet.
6. **Review and approve:** Show the exact router/site association and every proposed configuration change. Read-only verification and discovery can run without router writes. Any write/provisioning action requires explicit operator approval.
7. **Verify:** Independently verify service running, management identity enrolled, discovery identity enrolled, router authentication, cloud check-in, router binding and successful readback. Present per-check results and recovery actions.
8. **Operate:** Open the normal Tenvik dashboard. Provide a persistent local-runtime health indicator and a guided repair/retry path.

A user who is already signed in or has already configured a site should skip completed steps. Setup must be resumable and idempotent.

## 3. Component topology

```text
                         Tenvik Cloud (HTTPS)
       Auth / tenant policy / sites / routers / tokens / audit
                              ^             |
                              | outbound    | authorized operations
                              | HTTPS       v
+-----------------------------|-------------------------------+
| Windows ISP workstation    |                               |
|                             |                               |
|  Tenvik Electron shell      |                               |
|  +----------------------+   |                               |
|  | Hosted dashboard /   |   |                               |
|  | graphical setup UI   |   |                               |
|  +----------+-----------+   |                               |
|             | narrow,       |                               |
|             | typed bridge  |                               |
|  +----------v-----------+   |                               |
|  | Electron main        |   |                               |
|  | origin + schema      |                               |
|  | validation           |                               |
|  +----------+-----------+   |                               |
|             | local Windows named pipe (status-only; client authentication remains a release gate)             |
|  +----------v-------------------------------------------+   |
|  | Tenvik RouterOS site Windows service (LocalService)  |   |
|  |                                                      |   |
|  | Enrollment / status / discovery control endpoint    |   |
|  | DPAPI credential store + strict service ACL          |   |
|  | ConnectorWorker + SiteDiscoveryWorker                |   |
|  +--------------------+---------------------------------+   |
|                       | private LAN only                   |
|                       v                                    |
|                 MikroTik RouterOS                          |
+-------------------------------------------------------------+

Android: hosted operational dashboard + allowed native auth.
Android does not host or administer the Windows site runtime.
```

## 4. Trust boundaries and security decisions

### 4.1 Renderer boundary

- Keep `contextIsolation: true`, `nodeIntegration: false`, and sandboxing enabled.
- Expose only narrow, typed setup methods in `preload.cjs`; never expose raw `ipcRenderer`, filesystem, process execution, pipe names, arbitrary commands or generic IPC.
- Electron main validates the trusted Tenvik origin, frame identity, request schema, size limits, rate limits and setup state for every request.
- Renderer receives status and safe result DTOs only. It never receives management/discovery tokens, DPAPI envelopes, router passwords, or service filesystem paths.
- Do not trust a renderer-supplied tenant, site, router, role or authorization decision. The cloud API is authoritative.

### 4.2 Electron-to-service IPC

Use a local Windows named pipe; do not add a localhost TCP listener.

**Verified implementation today (main at `bcce440`):**
- The service creates the fixed pipe `tenvik-site-runtime-v1`.
- The pipe DACL grants access to the LocalService identity and the Windows Interactive group.
- The server handles one bounded, versioned request per connection and applies a 10-second request timeout.
- The only implemented operation is read-only `runtime.getStatus`.
- All other protocol operations are rejected by the request handler with `operation_not_available`.
- The service deliberately does not call `RunAsClient()`; this broke the Node named-pipe client transport in the Windows smoke test.
- Therefore, the current DACL is a broad local-interactive access boundary, **not authentication of the intended Tenvik desktop executable**. Do not describe this transport as authenticated.

**Release-blocking work before any privileged setup operation is enabled:**
- Replace the broad Interactive-group trust model with a verified client-authentication design. A claimed PID, pipe name, renderer origin or caller-supplied executable path is not authentication.
- Do not reintroduce `RunAsClient()` without proving compatibility with the actual Node named-pipe transport and standard-user installation.
- Obtain client process identity from the connected pipe handle using the Windows API, then validate process ownership, session, executable path and installed-file trust against a protected installer-registered identity. The design must account for configurable install locations and unsigned builds; do not assume Authenticode is available.
- Reject remote clients, anonymous identities, unexpected sessions and untrusted processes. Verify behavior under standard-user, elevated-user, different-user, SYSTEM/service and remote-client test cases.
- Until that proof exists, keep IPC read-only and expose no setup, enrollment, credential, discovery-control or router-write operation.
- Keep strict framing, payload limits, operation allowlists, timeouts, cancellation, rate limits and structured errors. Never log request bodies or secrets.

The pipe's current ability to return runtime status is not evidence that privileged desktop-to-service setup is safe. Security integration tests on Windows are mandatory before enabling mutations.

### 4.3 Secret handling

- Cloud issues management and discovery credentials as distinct capabilities with distinct API scopes and expiry/revocation policies.
- Electron main receives one-time cloud credentials only for the duration of the enrollment transaction, forwards them over the authenticated pipe, and clears references promptly. Renderer never sees them.
- Service validates token format and enrollment state, stores each token separately using DPAPI and existing protected storage ACLs, then zeroes mutable buffers where practical.
- Router password is sent only over the authenticated local pipe and retained only in the service's protected credential store. It is never submitted to Tenvik cloud, browser storage, logs, telemetry or crash reports.
- Avoid claiming that managed strings can be reliably zeroed; minimize their lifetime and use mutable buffers for sensitive transport where practical.
- Never log request bodies, credentials, tokens, authorization headers or raw discovery output. Keep and test redaction.

### 4.4 Cloud enrollment transaction

- Preserve the existing tenant-scoped enrollment API and its independent management/collector tokens.
- Make enrollment idempotent with a setup operation ID/idempotency key and explicit lifecycle state (created, delivered-to-local-service, verified, failed/recoverable, revoked).
- Bind only active routers belonging to the selected tenant and site. Recheck authorization and membership server-side at every cloud mutation.
- One-time credentials are returned only to the authenticated desktop flow and are not persisted in browser/client state.
- Audit enrollment, router association, explicit provisioning approval, verification and revocation without recording secrets.

## 5. Windows service API (version 1)

The local pipe protocol exposes only these typed operations:

- `runtime.getStatus`: service/runtime versions, service state, enrollment state, safe health checks.
- `setup.begin`: create/return a short-lived setup transaction bound to the authenticated desktop session.
- `network.discover`: start discovery for operator-approved private CIDR ranges; return operation ID.
- `network.discoveryStatus`: paginated/sanitized discovery results and progress.
- `router.validateCredentials`: test the supplied router credentials without persisting them.
- `router.saveConnection`: persist an approved router connection to the DPAPI store.
- `cloud.enroll`: store separate management/discovery capabilities after cloud authorization.
- `setup.verify`: verify local service, identities, router reachability and cloud check-in.
- `setup.cancel`: cancel a transient operation safely.

No arbitrary command, file read/write, process launch, service restart, raw HTTP proxy or generic RouterOS command is exposed. Router writes remain a separate explicitly approved workflow with a narrowly typed operation contract.

## 6. Setup state machine

```text
NOT_INSTALLED
   -> INSTALLED_UNCONFIGURED
   -> AUTHENTICATED
   -> ORGANISATION_SELECTED
   -> SITE_SELECTED
   -> DISCOVERING
   -> ROUTER_SELECTED
   -> CREDENTIALS_VALIDATED
   -> CLOUD_ENROLLMENT_PENDING
   -> LOCAL_ENROLLMENT_STORED
   -> VERIFYING
   -> READY

Any nonterminal step may transition to:
   RECOVERABLE_ERROR -> RETRY / RESUME / CANCEL
READY may transition to:
   DEGRADED -> REVERIFY / REPAIR
   REVOKED  -> REENROLL (explicit cloud authorization)
```

Persist only non-secret progress and stable operation identifiers. Every transition must be validated server-side where cloud state is involved and service-side where local state is involved. Re-running a completed step must not create duplicate connectors, collectors or router bindings.

## 7. UX and visual design system

### Visual direction

A calm, premium network operations product — dark graphite foundation, restrained Tenvik green for successful/active states, warm neutral surfaces for forms, clear typography and strong information hierarchy. Avoid a generic Windows wizard look and avoid overdecorated gradients.

- Persistent left rail: numbered setup steps and completion state.
- Main canvas: one task at a time, clear title, short explanation, focused form or result.
- Right-side contextual panel: what Tenvik is doing, why it needs permission, privacy/security explanation and troubleshooting.
- Persistent footer: Back, Continue/Retry, and Cancel setup. Disable progression until the current step is valid.
- Use real progress and meaningful status; never animate a false percentage.
- Use clear success, warning and error semantics with text and icons, not color alone.
- Provide keyboard navigation, visible focus, screen-reader labels, sensible contrast, scalable layout and touch-friendly controls.
- Never display raw stack traces, internal token prefixes or shell commands to ordinary operators.

### Screen inventory

1. Welcome / what will be installed.
2. Sign in or create account (existing secure native handoff).
3. Organisation selection / creation.
4. Site selection / creation.
5. Network range approval and discovery progress.
6. Router selection and credential entry.
7. Connection validation and security explanation.
8. Review of site/router binding and any proposed writes.
9. Cloud + local enrollment progress.
10. Verification checklist and ready state.
11. Recoverable error / diagnostics with copyable support reference (no secrets).

## 8. Android platform authorization

- Keep Android as an operational client using the existing Android native-auth platform marker.
- Enforce restrictions on the server using a trusted, server-validated session platform/device claim; never accept a renderer header or client-provided `platform=android` as authorization.
- Android sessions may use permitted dashboard and operational endpoints according to tenant role.
- Android sessions must be denied local-runtime enrollment, connector lifecycle, LAN discovery, router provisioning, service administration and infrastructure setup endpoints.
- Audit denied privileged attempts and test both allowed and denied paths.
- If current session schema cannot securely bind platform, add a migration and issue/refresh logic before enforcing. Do not infer platform from user-agent strings.

## 9. Installer and lifecycle

- Installer bundles desktop app, self-contained .NET service, Node runtime, discovery agent and licenses in one signed artifact.
- UAC is requested only for machine-wide installation/service registration and clearly explains the reason.
- Install service payload atomically, establish strict ProgramData ACLs, register one service identity and recovery policy, then verify service health.
- Upgrade stops and replaces binaries safely while preserving protected settings and secrets. Failed upgrades roll back to the last working payload where possible.
- Uninstall removes binaries/service but preserves customer configuration and secrets by default; offer an explicit, clearly warned data-removal action.
- Installer must detect partial installs, unsafe ACLs, unexpected service identities and incompatible versions and stop without destructive cleanup.
- Linux/macOS builds must not include Windows service payload or Windows-specific setup UI.

## 10. Implementation sequence and acceptance gates

### Phase A — architecture and protocol
- Freeze typed pipe protocol, threat model, trust boundaries, lifecycle state machine and error taxonomy.
- Add protocol DTOs, version negotiation and schema validation.
- Add threat-focused tests before connecting UI.

### Phase B — Windows service IPC
- Retain the current read-only status endpoint while designing the client-authentication boundary against the actual Electron/Node named-pipe transport.
- Implement and test process/session identity validation and an appropriately restricted DACL. Do not require Authenticode unless Windows signing is configured as a release prerequisite.
- Add standard-user, different-user, elevated-user, SYSTEM/service and remote-client integration tests.
- Only after those tests pass, implement narrowly scoped setup operations and prove secure DPAPI provisioning without weakening existing storage ACLs.

### Phase C — Electron broker
- Add narrow preload methods and main-process broker.
- Bind calls to trusted origin/main frame; validate every input/output.
- Implement timeout, cancellation, connection recovery and safe error mapping.
- Ensure no secrets reach renderer or logs.

### Phase D — graphical onboarding
- Build a dedicated desktop first-run route/shell using the existing auth and organisation/site APIs.
- Implement discovery, router validation, enrollment, approval and verification as resumable steps.
- Replace manual token display and PowerShell instructions in the customer path. Keep administrative recovery tooling internal/documented.

### Phase E — cloud and Android enforcement
- Add idempotent enrollment lifecycle and server authorization.
- Add trusted platform-bound session enforcement and tests for Android restrictions.
- Verify role/tenant scoping and audit coverage.

### Phase F — packaging and acceptance
- Complete clean Windows install, upgrade, repair and uninstall on a fresh Windows runner.
- Test standard-user setup after elevated install, multiple Windows users, pipe spoofing/replay, service restart, offline/resume and failed enrollment.
- Run physical MikroTik lab acceptance for discovery, read-only validation and explicitly approved router changes.
- Verify Linux/macOS unaffected and Android dashboard access preserved.
- Only then bump/publish desktop v1.0.8 and any Android version whose code actually changed.

## 11. Definition of done

The milestone is complete only when:
- A normal operator installs one Tenvik Windows package and completes setup without PowerShell, command prompt, separate downloads or manual token handling.
- The same installed Windows service supervises management and discovery.
- The renderer never handles privileged credentials and cannot invoke arbitrary local operations.
- Named-pipe access is authenticated and tested against local and remote unauthorized clients.
- Cloud tenant/site/router authorization and Android restrictions are enforced server-side.
- Router writes are explicit, reviewable and auditable.
- Install, upgrade, repair, uninstall, recovery and physical lab acceptance pass.
- Published artifacts and update metadata correspond to the verified source commit.
