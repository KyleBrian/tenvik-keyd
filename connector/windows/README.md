# Tenvik RouterOS Connector — Windows Service

This project establishes the Windows Service host for the private, outbound-only
Tenvik RouterOS connector.

## Current phase boundary

This foundation build only proves that the process can start, run under the
Windows Service lifetime, and stop cleanly. It does **not** yet:

- authenticate to Tenvik or make HTTP requests;
- store connector or RouterOS credentials;
- open RouterOS sockets;
- poll or execute connector operations;
- change router configuration.

No secrets or router addresses belong in this project at this stage.

## Requirements

- .NET 10 SDK
- Windows x64 for service installation and runtime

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

The service name is **Tenvik RouterOS Connector**. Installer creation, service
registration, protected local configuration, enrollment, cloud communication,
and RouterOS read-only operations are separate later phases.
