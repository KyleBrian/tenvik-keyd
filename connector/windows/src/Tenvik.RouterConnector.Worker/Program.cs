using Microsoft.Extensions.Hosting;
using Tenvik.RouterConnector.Worker;
using Tenvik.RouterConnector.Worker.Security;
using Tenvik.RouterConnector.Worker.Storage;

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
