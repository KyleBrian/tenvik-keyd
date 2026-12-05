using Microsoft.Extensions.Hosting;
using Tenvik.RouterConnector.Worker;

HostApplicationBuilder builder = Host.CreateApplicationBuilder(args);

builder.Services.AddWindowsService(options =>
{
    options.ServiceName = "Tenvik RouterOS Connector";
});

builder.Services.AddHostedService<ConnectorWorker>();

await builder.Build().RunAsync();
