# Tenvik Windows site runtime

The normal customer installation is the **Tenvik Windows desktop installer**. It bundles this RouterOS management worker, the Node runtime and the existing discovery agent. The Tenvik installer installs and starts one Windows service, **Tenvik RouterOS Connector**, which supervises both site capabilities.

Customers must not download or install the connector package or Node.js separately. The standalone connector workflow artifact is retained for engineering validation and recovery only.

## First-time site setup

1. Install Tenvik on one Windows computer connected to the ISP's private router LAN. The Tenvik installer registers the background service automatically.
2. In Network → Remote, use **Set up one Tenvik site runtime**. Select the site and routers once. Tenvik creates both one-time identities together and displays both tokens; they are different credentials with different permissions.
3. Open PowerShell as Administrator and run:

       & "$env:ProgramFiles\Tenvik\RouterConnector\enroll-site.ps1"

   Enter the management token and discovery token at the hidden prompts. The two credentials are stored separately using Windows DPAPI. Do not pass either token as a command-line argument.
4. Provision each router through the integrated helper:

       & "$env:ProgramFiles\Tenvik\RouterConnector\provision-router.ps1"

   Enter the router UUID, private LAN address, API port, username and password, then explicitly confirm TRUSTED-LAN. Router credentials remain local in the DPAPI-protected allowlist.
5. Return to Network → Remote and Device Discovery. Confirm the management connector and discovery collector both check in.

The service uses outbound HTTPS to Tenvik. It does not require inbound firewall rules, port forwarding or a public RouterOS API. The current RouterOS API transport is plaintext and must only be used on a trusted, isolated private LAN; API-SSL is not implemented yet.

## When a router does not answer

The service retries an operation when the router is briefly unreachable: 5 seconds, then 15, then 30. A router that is rebooting therefore finishes its account change on its own.

Every attempt and every failure is written to a plain text log:

    %ProgramData%\Tenvik\RouterConnector\logs\connector.log

One previous copy is kept as `connector.old.log`. Read this first when an operation fails; it names the router, the operation and the reason.

## Upgrade and uninstall

The normal Tenvik installer upgrades the service through its existing guarded upgrade path. Protected settings and DPAPI credentials under `%ProgramData%\Tenvik\RouterConnector` are preserved.

Uninstalling Tenvik removes the Windows service and its application binaries while retaining protected ProgramData data for an intentional reinstall or recovery. It does not revoke cloud identities; revoke them from Tenvik before permanently decommissioning a site.

## Security boundaries

- The management connector token and discovery collector token remain separate and least-privilege.
- RouterOS credentials never leave the site computer.
- The service uses the `LocalService` account and its restricted service SID.
- The discovery agent is supervised as a child process by the same Tenvik service; it is not a second installed application or Windows service.
- No router configuration is changed by installation or discovery. Router provisioning only stores a local credential binding; network writes still require their own explicit, authorised operation.
