# Tenvik RouterOS Connector — Windows Service

This project establishes the Windows Service host and protected local storage for the private, outbound-only Tenvik RouterOS connector.

## Current phase boundary

This phase adds versioned non-secret settings, Windows DPAPI machine-scope secret encryption, and strict filesystem ACL verification. It still does **not**:

- authenticate to Tenvik or make HTTP requests;
- enroll a connector or poll cloud operations;
- open RouterOS sockets or execute RouterOS commands;
- change router configuration;
- create or migrate production database objects.

## Protected storage layout

The default root is:

`%ProgramData%\Tenvik\RouterConnector\`

- `settings.json` — versioned non-secret settings.
- `secrets\cloud-connector.dpapi.json` — independently encrypted cloud connector identity.
- `secrets\router-credentials.dpapi.json` — independently encrypted RouterOS credential record.

Secret files contain a versioned DPAPI envelope, never the original secret value. Cloud identity and router credentials are separate records so replacing or revoking one does not require rotating the other. Writes use a temporary file in the same protected directory followed by an atomic replacement.

## Windows security model

DPAPI uses `DataProtectionScope.LocalMachine`. Machine scope protects data at rest but does **not** isolate one local process from another. Therefore, the storage directory must also have a protected DACL granting full control only to:

- the dedicated `NT SERVICE\Tenvik RouterOS Connector` service SID;
- `NT AUTHORITY\SYSTEM`;
- local `BUILTIN\Administrators`.

The directory DACL must disable inheritance. The service must be registered with its service SID enabled (unrestricted). An elevated installer/provisioning step must call `StoragePermissions.ProvisionDirectory` for the root and `secrets` directories after service registration, then call `ConnectorStorage.ProvisionInitialSettings` once to create the first settings file. That one-time bootstrap method accepts only an elevated Administrators or SYSTEM process and refuses to overwrite an existing settings file. Normal settings writes require the service SID. The service itself does not silently repair permissions: it verifies the DACL and its service-SID token membership and fails closed if either check fails.

The installer/provisioning utility is a later milestone; until it provisions this layout, the service intentionally will not start. Missing, malformed, unsupported, inaccessible, or undecryptable settings/secrets are errors. The application never silently regenerates or overwrites missing credentials.

Administrators and SYSTEM retain recovery access. A machine reimage or DPAPI machine-key loss can make encrypted secrets unrecoverable; recovery requires re-enrollment / credential replacement rather than plaintext backup.

## Requirements

- .NET 10 SDK
- Windows x64 for DPAPI, ACL operations, service installation, and runtime

## Build and test

From this directory:

```powershell
dotnet test .\Tenvik.RouterConnector.sln --configuration Release
dotnet build .\Tenvik.RouterConnector.sln --configuration Release
```

## Publish a self-contained Windows x64 build

```powershell
dotnet publish .\src\Tenvik.RouterConnector.Worker\Tenvik.RouterConnector.Worker.csproj --configuration Release --runtime win-x64 --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true --output .\artifacts\win-x64
```

The service name is **Tenvik RouterOS Connector**. Enrollment, cloud communication, RouterOS read-only operations, installer creation, and service registration remain separate later phases.
