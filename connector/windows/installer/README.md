# Windows installer

Extract the Windows x64 installer artifact. Open PowerShell as Administrator in the extracted directory and run:

    .\install.ps1

Create the connector through the authenticated `POST /api/network/connectors` management API (the frontend screen is not yet implemented). The administrator must have `manageNetwork` permission and provide a connector name plus the router IDs to bind. Copy the returned management bearer token; it is shown only once. Then enroll:

    .\enroll.ps1

The enrollment script stops the service if it is running, prompts for the bearer token without echoing it, stores it using DPAPI, and starts the service after successful enrollment. Do not pass the token as a command-line argument.

Upgrade an existing verified installation with:

    .\upgrade.ps1 -PackagePath .\payload

Remove the service and application binaries while retaining protected settings and secrets:

    .\uninstall.ps1

The installer uses the LocalService account and enables the unrestricted service SID. It refuses unexpected service registrations and unsafe paths. Protected data under ProgramData is retained by default. Purging protected data is intentionally unsupported.

This package uses outbound HTTPS for authenticated heartbeats only. It does not poll operations or contact routers.
