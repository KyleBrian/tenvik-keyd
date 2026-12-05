using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging.Abstractions;
using Tenvik.RouterConnector.Worker;
using Tenvik.RouterConnector.Worker.Configuration;
using Tenvik.RouterConnector.Worker.Storage;
using Xunit;

namespace Tenvik.RouterConnector.Worker.Tests;

public sealed class ConnectorWorkerTests
{
    [Fact]
    public async Task Worker_starts_and_stops_cleanly_after_loading_settings()
    {
        using IHost host = new HostBuilder()
            .ConfigureServices(services =>
            {
                services.AddSingleton<IConnectorStorage>(new StubStorage());
                services.AddSingleton(_ => NullLogger<ConnectorWorker>.Instance);
                services.AddHostedService<ConnectorWorker>();
            })
            .Build();

        await host.StartAsync();
        await host.StopAsync();
    }

    private sealed class StubStorage : IConnectorStorage
    {
        public ConnectorSettings LoadSettings() => new();
    }
}
