using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging.Abstractions;
using Tenvik.RouterConnector.Worker;
using Tenvik.RouterConnector.Worker.Cloud;
using Tenvik.RouterConnector.Worker.Configuration;
using Tenvik.RouterConnector.Worker.Storage;
using Xunit;

namespace Tenvik.RouterConnector.Worker.Tests;

public sealed class ConnectorWorkerTests
{
    [Fact]
    public async Task Worker_starts_and_stops_cleanly_when_not_enrolled()
    {
        using IHost host = new HostBuilder()
            .ConfigureServices(services =>
            {
                services.AddLogging();
                services.AddSingleton<IConnectorStorage>(new StubStorage(null));
                services.AddSingleton<IConnectorCloudClient, StubCloudClient>();
                services.AddHostedService<ConnectorWorker>();
            })
            .Build();

        await host.StartAsync();
        await host.StopAsync();
    }

    [Fact]
    public void Settings_reject_unsupported_versions_unsafe_limits_and_non_https_cloud_urls()
    {
        Assert.Throws<InvalidDataException>(() => new ConnectorSettings { SchemaVersion = 2 }.Validate());
        Assert.Throws<InvalidDataException>(() => new ConnectorSettings { PollIntervalSeconds = 1 }.Validate());
        Assert.Throws<InvalidDataException>(() => new ConnectorSettings { MaxConcurrentRouters = 3 }.Validate());
        Assert.Throws<InvalidDataException>(() => new ConnectorSettings { CloudBaseUrl = "http://example.test" }.Validate());
        Assert.Throws<InvalidDataException>(() => new ConnectorSettings { CloudBaseUrl = "https://user:pass@example.test" }.Validate());
        Assert.Throws<InvalidDataException>(() => new ConnectorSettings { HeartbeatIntervalSeconds = 5 }.Validate());
    }

    [Fact]
    public async Task Worker_stops_heartbeat_loop_when_cloud_revokes_credentials()
    {
        var client = new StubCloudClient(HeartbeatResult.Unauthorized);
        using IHost host = new HostBuilder()
            .ConfigureServices(services =>
            {
                services.AddLogging();
                services.AddSingleton<IConnectorStorage>(new StubStorage("tnv_conn_" + new string('a', 43)));
                services.AddSingleton<IConnectorCloudClient>(client);
                services.AddHostedService<ConnectorWorker>();
            })
            .Build();

        await host.StartAsync();
        await Task.Delay(100);
        await host.StopAsync();
        Assert.Equal(1, client.Calls);
    }

    private sealed class StubStorage(string? token) : IConnectorStorage
    {
        public ConnectorSettings LoadSettings() => new();
        public string? LoadCloudConnectorSecret() => token;
    }

    private sealed class StubCloudClient(HeartbeatResult result = HeartbeatResult.Success) : IConnectorCloudClient
    {
        public int Calls { get; private set; }

        public Task<HeartbeatResult> SendHeartbeatAsync(
            string cloudBaseUrl, string token, string version, CancellationToken cancellationToken)
        {
            Calls++;
            return Task.FromResult(result);
        }
    }
}
