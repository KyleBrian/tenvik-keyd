# Tenvik Windows Unified Setup and Local Runtime Architecture

**Status:** Proposed implementation baseline  
**Target release:** Desktop v1.0.8 (not publishable until acceptance gates pass)  
**Applies to:** Windows desktop installer, Electron shell, RouterOS site service, discovery agent, cloud onboarding APIs, Android authorization.

## 1. Product outcome

A customer installs Tenvik once and completes setup through a graphical, guided experience. The Windows installer owns deployment of the desktop shell and the integrated site runtime. The customer must not download a connector separately, install Node separately, paste service tokens, or run PowerShell.

The final customer path must not require a separate connector download, a separate Node installation, manual copying of long-lived service credentials, or PowerShell. This first broker increment temporarily accepts the existing one-time management/discovery tokens as a transition; a short-lived device-authorization grant must replace manual token transfer before the unified onboarding milestone is release-ready. The product remains one Tenvik application with distinct internal processes and trust boundaries. “One product” does not mean collapsing security identities or privileges.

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

### 4.2 Local status IPC and elevated setup broker

The Electron-to-service named pipe remains status-only. Its current DACL grants LocalService and the Windows Interactive group access; it is **not authentication of the intended Tenvik desktop executable**. The only implemented operation is read-only `runtime.getStatus`. All setup, enrollment, discovery-control and router-credential operations remain unavailable through that pipe. Do not add privileged operations to it.

For machine-level setup, use a separate **Tenvik Setup Assistant** executable installed under the protected Program Files runtime directory:

- The broker has an embedded Windows manifest requesting `requireAdministrator`; Windows presents the UAC consent prompt before it runs elevated.
- Electron main launches the fixed installed executable through the Windows `runas` elevation verb. It passes no cloud token, router password, tenant ID, router ID, or other setup secret on the command line, environment, or temporary files.
- The broker owns its own native UI and obtains credentials directly from the operator after elevation. No renderer-to-broker secret IPC exists.
- The broker validates token formats and router fields locally, performs a read-only RouterOS identity check before saving a router credential, and asks for explicit confirmation of the router binding.
- The broker writes only through the existing `ConnectorStorage` APIs. Those APIs require an elevated administrator/SYSTEM identity, verify the service SID and protected ProgramData ACLs, use DPAPI LocalMachine protection, and refuse to overwrite existing site identities.
- The broker restarts the existing Tenvik RouterOS Connector service after successful storage operations. It does not register a second service or expose arbitrary commands.
- The broker is installed by the same Tenvik installer as the Electron app and service. The customer sees one product; internal process separation preserves privilege boundaries.

This removes the need to authenticate a privileged Electron-to-service pipe. The existing status pipe is still not a trusted authorization channel and must remain read-only. A broker launch failure, missing broker binary, UAC cancellation, invalid token, unsafe ACL or service restart failure must be shown as a recoverable error.

### 4.3 Secret handling

- Cloud issues management and discovery credentials as distinct capabilities. The existing tenant-scoped enrollment API remains authoritative for site ownership and router membership.
- The operator pastes the two one-time tokens directly into the elevated broker UI. The renderer never receives them, and they are never passed as process arguments, environment variables, temporary plaintext files, logs, telemetry or crash-report fields.
- The broker validates both token formats before writing either identity. If the second write fails, it removes the first newly-created token file and reports failure; it never overwrites a pre-existing identity.
- Router password is entered into a masked broker field, used for a read-only RouterOS identity request, and persisted only through the DPAPI-protected local credential store after explicit operator confirmation.
- The broker never sends router passwords to Tenvik cloud. RouterOS plaintext API on port 8728 is allowed only after explicit confirmation that the router is on a trusted, isolated private LAN.
- Clear UI fields after use and minimize secret lifetime. .NET managed strings cannot be reliably zeroed; do not claim otherwise.
- Never log request bodies, credentials, tokens, authorization headers or raw discovery output. Keep and test redaction.

### 4.4 Cloud enrollment transaction

- Preserve the existing tenant-scoped enrollment API and its independent management/collector tokens.
- Make enrollment idempotent with a setup operation ID/idempotency key and explicit lifecycle state (created, delivered-to-local-service, verified, failed/recoverable, revoked).
- Bind only active routers belonging to the selected tenant and site. Recheck authorization and membership server-side at every cloud mutation.
- One-time credentials are returned only to the authenticated desktop flow and are not persisted in browser/client state.
- Audit enrollment, router association, explicit provisioning approval, verification and revocation without recording secrets.

## 5. Windows service API (version 1)

The service's local named pipe currently exposes one operation:

- `runtime.getStatus`: service state, configuration presence, local router count and management-enrollment status. It returns no secrets or filesystem paths.

All other currently listed protocol operations (`setup.begin`, `network.discover`, `network.discoveryStatus`, `router.validateCredentials`, `router.saveConnection`, `cloud.enroll`, `setup.verify`, `setup.cancel`) remain fail-closed and unavailable on the service pipe.

The elevated setup broker is a separate Windows GUI process. Its first implementation supports:
- one-time site enrollment using the two distinct cloud-issued credentials;
- read-only RouterOS identity validation;
- explicit operator confirmation before storing a router credential;
- DPAPI-protected storage through the existing `ConnectorStorage` APIs; and
- controlled restart of the existing Windows service.

It exposes no generic IPC, arbitrary process launch, arbitrary file access or arbitrary RouterOS command surface. Network discovery and end-to-end cloud verification are subsequent implementation steps; the broker must not claim them as complete.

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
