using Microsoft.Extensions.Hosting;
using Tenvik.RouterConnector.Worker;
using Tenvik.RouterConnector.Worker.Configuration;
using Tenvik.RouterConnector.Worker.Security;
using Tenvik.RouterConnector.Worker.Storage;

if (args.Length == 1 && args[0] == "--provision-settings")
{
    if (!OperatingSystem.IsWindows())
        throw new PlatformNotSupportedException("Provisioning is supported only on Windows.");

    var protector = new DpapiSecretProtector();
    var storage = ConnectorStorage.CreateDefault(protector);
    var serviceSid = StoragePermissions.ResolveServiceSid();

    StoragePermissions.ProvisionDirectory(storage.RootPath, serviceSid);
    StoragePermissions.ProvisionDirectory(Path.Combine(storage.RootPath, "secrets"), serviceSid);

    string settingsPath = Path.Combine(storage.RootPath, "settings.json");
    if (File.Exists(settingsPath))
    {
        StoragePermissions.VerifyFile(settingsPath, serviceSid);
    }
    else
    {
        storage.ProvisionInitialSettings(new ConnectorSettings());
    }
    return;
}

if (args.Length != 0)
    throw new ArgumentException("Unsupported command-line argument.");

HostApplicationBuilder builder = Host.CreateApplicationBuilder(args);
builder.Services.AddWindowsService(options =>
{
    options.ServiceName = "Tenvik RouterOS Connector";
});
builder.Services.AddSingleton<ISecretProtector, DpapiSecretProtector>();
builder.Services.AddSingleton(provider =>
    ConnectorStorage.CreateDefault(provider.GetRequiredService<ISecretProtector>()));
builder.Services.AddSingleton<IConnectorStorage>(provider =>
    provider.GetRequiredService<ConnectorStorage>());
builder.Services.AddHostedService<ConnectorWorker>();
await builder.Build().RunAsync();
