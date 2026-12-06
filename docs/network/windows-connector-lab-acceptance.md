# Windows RouterOS Connector — Lab Installation and Acceptance

**Purpose:** Safely install the Tenvik Windows connector on a trusted machine inside the ISP LAN, enrol it with the hosted Tenvik instance, and prove the supported remote operations against the lab MikroTik.

**Target environment:** Hosted Tenvik at https://tenvik-keyd.vercel.app/; Windows x64 connector; lab MikroTik reachable on the private management LAN. The previously documented lab target is a hAP lite running RouterOS 6.47.9 at 192.168.50.1. Confirm the router's current address and RouterOS version locally before proceeding; do not assume old lab values are still current.

**Safety classification:** Installation and read-only checks first. Fair-use queue tests are a separate, explicitly approved write phase. This procedure does not authorize firewall, NAT, address, DHCP, subscriber credential, profile, or session-disconnect changes.

## 0. Current implementation boundary — read before installing

The Windows connector currently supports:
- Outbound HTTPS heartbeat, polling and fenced operation-result submission to Tenvik.
- Fixed system identity and resource reads.
- Bounded active PPPoE and hotspot session snapshots.
- Typed Tenvik-owned simple-queue reconciliation and tenant-scoped orphan queue cleanup.
- Local router allowlisting and DPAPI LocalMachine-protected cloud/router credentials.

Important limitations:
- The current Windows runtime uses RouterOS plaintext API on a private or link-local LAN target. It requires explicit `TRUSTED-LAN` confirmation during local provisioning. API-SSL, certificate validation and port 8729 are not implemented.
- Never expose RouterOS API to the public internet, add a port-forward for it, or use this plaintext API transport across an untrusted network. The connector itself initiates outbound HTTPS to Tenvik; no inbound connection to the Windows machine is required.
- The cloud connector management API exists, but a dedicated connector-management frontend is not yet present. Enrolment therefore requires an authenticated operator/API workflow with `manageNetwork` permission. Do not put the one-time bearer token in chat, tickets, shell history, URLs or logs.
- A green CI build is not physical acceptance. Do not enable live fair-use writes until the read-only phase passes and the operator explicitly approves the write-test phase.

## 1. Lab facts to record

Record these values locally before installation. Do not commit secrets or include passwords in test evidence.

| Item | Expected / actual value |
|---|---|
| Tenvik cloud URL | `https://tenvik-keyd.vercel.app/` |
| Windows host | Record hostname and Windows version |
| Windows host network | Record active LAN interface and private IP |
| MikroTik model | Confirm locally |
| RouterOS version | Confirm locally |
| Router management IP | Previously `192.168.50.1`; verify |
| Router API port | `8728` (plaintext, trusted LAN only) |
| NAS device UUID | Copy the exact device ID shown by Tenvik |
| Site | Select the site that owns this router |
| Connector version | Must be at least `1.2.0` for session reads and fair-use queue operations |

Do not proceed if the Windows host cannot reach the router over the intended private LAN, if the address is public, or if the only available path crosses an untrusted network.

## 2. Preflight — no router changes

1. Sign in to the hosted Tenvik tenant using an operator account with `manageNetwork` permission.
2. Confirm the target MikroTik NAS device already exists in the correct tenant and site. Copy its exact NAS device UUID; do not substitute the router's display name or MAC address.
3. On the Windows host, confirm it is on the same trusted management LAN as the router.
4. Confirm the router's management address and API service state from the router's existing management console. Do not enable services, alter firewall rules, add NAT, or change addresses as part of preflight.
5. Confirm that the existing RouterOS account intended for the connector has only the permissions required for the phase being tested. Read-only acceptance must use a read-capable account. Queue reconciliation requires write permission and is deferred to the separately approved phase.
6. Confirm Windows has outbound HTTPS access to the Tenvik cloud URL. No inbound Windows firewall rule or router port-forward should be required.
7. Ensure the router has a recent configuration backup created through the operator's normal backup process before any separately approved write testing. This procedure does not create or restore a backup automatically.

If RouterOS API is disabled, blocked, or the required account does not exist, stop and document the finding. Do not make a router configuration change without reviewing and approving that exact change first.

## 3. Obtain and install the Windows package

1. Open the [RouterOS Connector — Windows workflow](https://github.com/KyleBrian/tenvik-keyd/actions) and select the latest successful run for the current `main` commit.
2. Download the Windows x64 installer artifact from that workflow run. Verify it belongs to the repository's current `main` commit; do not use an artifact from an old PR branch.
3. Extract the artifact into a temporary local directory.
4. Open PowerShell **as Administrator** in the extracted package directory.
5. Run:

   ```powershell
   .\\install.ps1
   ```

6. Confirm the installer completes successfully. Do not manually copy binaries into Windows system folders or create a second service.
7. The connector's protected data root is:

   ```text
   %ProgramData%\\Tenvik\\RouterConnector\\
   ```

   Settings are stored separately from DPAPI-protected cloud and router credentials. Do not edit the secret envelopes or copy them to another machine.

If installation fails, preserve the installer output with secrets redacted and stop. Do not repeatedly reinstall over a partially installed service.

## 4. Create and enrol the cloud connector

1. In the authenticated Tenvik tenant, create one management connector assigned to the intended site and bind only the exact lab NAS device UUID.
2. The current API contract is `POST /api/network/connectors`. Use the repository's authenticated management workflow and the exact request schema implemented by the current main branch. The operator must have `manageNetwork` permission. Do not invent a request body or expose a token in browser developer tools or logs; if the approved operator workflow is not available, stop and request the connector-management UI/API procedure before creating the identity.
3. Copy the returned management bearer token once into a local secure handoff. The token is shown once; never send it to ChatGPT or store it in a document, command argument, URL or log.
4. From an interactive elevated PowerShell console, run the packaged worker executable with the `--enroll` option (the worker's supported provisioning command) and enter the token at its hidden prompt. Do not pass the token as a command-line argument.
5. Confirm enrolment completes without overwriting an existing connector identity.
6. Restart the Windows connector service if the enrolment script instructs you to do so. Confirm the service is running and the connector becomes online in Tenvik.
7. If the token is lost, do not attempt to recover it from DPAPI files. Revoke the cloud connector and follow the approved re-enrolment procedure.

**Stop condition:** If Tenvik does not show the connector online, do not provision a router or attempt operations. Check Windows service status, outbound HTTPS reachability and redacted service diagnostics. Never print the bearer token.

## 5. Provision the local router mapping

Perform this only after the cloud connector is online and the NAS device UUID/site binding has been checked.

1. Open elevated PowerShell.
2. Run the packaged `Tenvik.RouterConnector.Worker.exe` with the `--provision-router` option from an interactive elevated PowerShell console. The command prompts for the router ID, private address, API port, username and hidden password.
3. At the interactive prompts, enter:
   - Exact NAS device UUID already bound to this connector in Tenvik.
   - Verified private LAN address of the MikroTik.
   - RouterOS API port `8728`.
   - RouterOS username.
   - RouterOS password at the hidden prompt.
4. Read the transport warning. Type the exact confirmation `TRUSTED-LAN` only if the router is reachable over a trusted private LAN and the operator accepts the plaintext API limitation.
5. Confirm provisioning reports success. Credentials and mapping must be stored in the DPAPI LocalMachine-protected envelope, not ordinary configuration or logs.
6. Restart the connector service after provisioning.
7. Confirm the connector returns online and the local router mapping resolves. Do not change the router address, API service, firewall or credentials to make the test pass; stop and diagnose first.

The runtime rejects public IP targets and port 8729. Do not try to bypass those protections.

## 6. Phase A — read-only acceptance

Run one operation at a time from the Tenvik remote RouterOS checks interface. Record timestamp, connector version, router UUID, operation ID and outcome; redact usernames and any sensitive output.

| Test | Expected result | Pass criteria |
|---|---|---|
| Connector heartbeat | Online with recent last-seen timestamp | Version and heartbeat update |
| System identity read | Actual RouterOS identity | Matches local router |
| System resource read | Actual version, uptime, CPU and memory fields where available | Values are real; absent fields remain absent/null |
| PPPoE active-session read | Complete bounded snapshot | Tenvik reports a complete snapshot, not a partial list |
| Hotspot active-session read | Complete bounded snapshot | Tenvik reports a complete snapshot, not a partial list |
| Router binding | Operation targets only the intended NAS UUID | No other router receives the job |
| Cloud route | Operator can request the read from outside the LAN | Result returns through the connector |

For session reads, the connector has a 100-row cap per snapshot. If the router exceeds the cap, the expected safe outcome is a typed `response_limit_exceeded` failure, not a truncated successful snapshot. Incomplete or stale session data must not be interpreted as zero usage or used to make a new fair-use decision.

### Remote-from-another-network test

1. Complete Phase A while the Windows connector remains on the ISP LAN.
2. Leave the connector and router powered on.
3. Move the operator's laptop/phone to a genuinely different internet connection (for example, mobile data). Do not move the connector off the ISP LAN.
4. Sign in to `https://tenvik-keyd.vercel.app/` and repeat system identity and resource reads.
5. Confirm the operation completes through the connector and no public RouterOS address, inbound port-forward or direct cloud-to-router socket was needed.

This proves remote operator access, not remote exposure of RouterOS itself.

### Offline/recovery tests

Perform these one at a time:
- Briefly disconnect the Windows host from the internet. Tenvik should retain last-known telemetry and mark the connector stale/offline; it must not label old values as live.
- Restore internet and confirm the connector returns online and resumes polling.
- Restart the Windows connector service and confirm it resumes with its existing protected identity and router mapping.
- Revoke the connector in Tenvik and confirm subsequent authentication/polling is rejected. Do not delete local secret files manually.
- Re-enrol only after confirming revocation and following the approved recovery path.

Do not unplug the MikroTik, alter its configuration, or reboot it as part of the initial test.

## 7. Phase B — fair-use queue write acceptance (separate approval required)

Do not begin this phase merely because Phase A passed. Obtain explicit operator approval for a controlled test subscriber and a maintenance window. Never use a live paying subscriber as the first test subject.

Before the first write:
1. Confirm connector version is at least `1.2.0`.
2. Confirm the connector is online and the router binding is correct.
3. Confirm the test subscriber is owned by this Tenvik tenant and the expected plan/FUP policy is understood.
4. Inspect existing simple queues on the MikroTik and record which queues are manual/foreign versus Tenvik-owned. Do not rename or delete existing queues to make the test pass.
5. Verify the test subscriber has no pre-existing foreign queue conflict.
6. Confirm the current implementation's exact Tenvik ownership comment/marker from the source before interpreting any queue as Tenvik-owned.
7. Confirm the operator can stop the test and restore only the test subscriber's Tenvik-owned desired state.

Controlled tests, each followed by a full RouterOS read-back:
- Create/reconcile one test subscriber's expected Tenvik-owned simple queue.
- Change its desired rate and verify the exact effective upload/download limits.
- Repeat the same desired state and verify idempotency (no duplicate queues).
- Introduce a deliberate name/target conflict only in a disposable test fixture, never by altering a foreign production queue; verify the connector reports conflict and leaves the foreign queue unchanged.
- Simulate an incomplete/failed operation only in a controlled test and verify obsolete queues are not cleaned up after partial failure.
- Reconcile the test subscriber to empty desired state and verify only its exact Tenvik-owned queue is restored/removed as specified.
- Test orphan cleanup only after verifying the tenant owner markers and active-owner set; verify foreign/manual queues remain untouched.

A successful API response alone is not a pass. Tenvik must validate the operation result and the complete desired queue set by RouterOS read-back. A conflict, stale lease, offline connector or incomplete measurement must remain visibly degraded and must not be reported as enforcement applied.

**Never test:** arbitrary RouterOS commands, firewall/NAT changes, address/pool/DHCP changes, subscriber password changes, profile changes, mass queue cleanup, mass disconnects or RADIUS CoA/Disconnect.

## 8. Evidence and pass/fail record

Keep a local test record with:
- Main commit SHA and Windows workflow run URL.
- Windows version, connector package version and service status.
- Router model, RouterOS version, verified private management address and NAS UUID.
- Connector ID (not its token), site ID and router binding.
- Operation IDs, timestamps, expected result and observed result.
- Whether the operator was on the ISP LAN or a separate internet connection.
- Offline/recovery/revocation outcomes.
- For approved Phase B only: before/after queue names, ownership classification and verified read-back. Redact subscriber personal data.

Never include connector bearer tokens, lease tokens, RouterOS passwords, full secret files or unredacted support bundles.

Acceptance is complete only when:
- All Phase A checks pass, including the separate-network test and offline/recovery behavior.
- Phase B is either explicitly not yet approved (recorded as pending) or passes all controlled tests with read-back and no foreign queue modification.
- No unapproved MikroTik configuration change was made.

## 9. Rollback and incident handling

- For a failed read-only test, stop issuing jobs, preserve redacted diagnostics and leave the router configuration untouched.
- For a failed queue test, stop further writes immediately. Do not run broad cleanup. Inspect the exact operation and ownership markers; restore only the disposable test subscriber's Tenvik-owned queue state with operator approval.
- If the connector identity may be compromised, revoke it in Tenvik first. Do not copy, inspect or manually delete DPAPI secret files as a recovery method.
- The packaged `uninstall.ps1` removes the service and application binaries while retaining settings and secrets. Use it only when intentionally removing the installation; it is not a credential-revocation mechanism.
- Never uninstall or clear the Android app, change the router configuration, factory-reset the MikroTik, or delete tenant/router records as part of connector troubleshooting.

## 10. Implementation gaps to resolve before declaring production-ready

- A dedicated connector management UI is still absent; the current authenticated management API must be operated carefully until the UI exists.
- API-SSL/certificate validation is not implemented; plaintext RouterOS API is restricted to explicitly trusted private LANs.
- Physical acceptance against the lab MikroTik and supported RouterOS versions remains outstanding.
- Verify how connector offline/stale state and operation outcomes are surfaced in the live tenant dashboard.
- Confirm the actual Windows artifact name and packaged worker executable path from the selected successful workflow run; do not assume an old artifact filename.

