using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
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
                services.AddLogging();
                services.AddSingleton<IConnectorStorage>(new StubStorage());
                services.AddHostedService<ConnectorWorker>();
            })
            .Build();

        await host.StartAsync();
        await host.StopAsync();
    }

    [Fact]
    public void Settings_reject_unsupported_versions_and_unsafe_limits()
    {
        Assert.Throws<InvalidDataException>(() => new ConnectorSettings { SchemaVersion = 2 }.Validate());
        Assert.Throws<InvalidDataException>(() => new ConnectorSettings { PollIntervalSeconds = 1 }.Validate());
        Assert.Throws<InvalidDataException>(() => new ConnectorSettings { MaxConcurrentRouters = 3 }.Validate());
    }

    private sealed class StubStorage : IConnectorStorage
    {
        public ConnectorSettings LoadSettings() => new();
    }
}
