using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Tenvik.RouterConnector.Worker;
using Xunit;

namespace Tenvik.RouterConnector.Worker.Tests;

public sealed class ConnectorWorkerTests
{
    [Fact]
    public async Task Worker_starts_and_stops_cleanly()
    {
        using IHost host = new HostBuilder()
            .ConfigureServices(services =>
            {
                services.AddLogging();
                services.AddHostedService<ConnectorWorker>();
            })
            .Build();

        await host.StartAsync();
        await host.StopAsync(TimeSpan.FromSeconds(5));
    }
}
