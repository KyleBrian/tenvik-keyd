using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging.Abstractions;
using Tenvik.RouterConnector.Worker;
using Tenvik.RouterConnector.Worker.Cloud;
using Tenvik.RouterConnector.Worker.Configuration;
using Tenvik.RouterConnector.Worker.Storage;
using Tenvik.RouterConnector.Worker.RouterOs;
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
                services.AddSingleton<IRouterOsReadClient, StubRouterClient>();
                services.AddHostedService<ConnectorWorker>();
            })
            .Build();

        await host.StartAsync();
        await host.StopAsync();
    }

    [Fact]
    public async Task Worker_executes_system_identity_read()
    {
        var routerId = Guid.NewGuid();
        var router = new RouterCredential
        {
            RouterId = routerId, Host = "192.168.50.1", Port = 8728,
            Username = "operator", Password = "local-secret", AllowPlaintextApi = true
        };
        var operation = new ConnectorOperationEnvelope(
            1, Guid.NewGuid(), Guid.NewGuid(), new string('a', 43), 1, routerId,
            "router.system.identity.read", DateTimeOffset.UtcNow.AddSeconds(-1),
            DateTimeOffset.UtcNow.AddSeconds(20), JsonDocument.Parse("{}").RootElement.Clone());
        var cloud = new StubCloudClient(HeartbeatResult.Success, operation);
        var routerClient = new StubRouterClient();
        using IHost host = new HostBuilder().ConfigureServices(services =>
        {
            services.AddLogging();
            services.AddSingleton<IConnectorStorage>(new StubStorage("tnv_conn_" + new string('a', 43), [router]));
            services.AddSingleton<IConnectorCloudClient>(cloud);
            services.AddSingleton<IRouterOsReadClient>(routerClient);
            services.AddHostedService<ConnectorWorker>();
        }).Build();

        await host.StartAsync();
        await cloud.Submitted.Task.WaitAsync(TimeSpan.FromSeconds(3));
        await host.StopAsync();

        Assert.Equal(1, routerClient.IdentityCalls);
        Assert.Equal("router.system.identity.read", cloud.SubmittedOperation);
        Assert.Contains("test-router", JsonSerializer.Serialize(cloud.SubmittedResult));
    }

    [Fact]
    public async Task Worker_executes_system_resource_read()
    {
        var routerId = Guid.NewGuid();
        var router = new RouterCredential
        {
            RouterId = routerId, Host = "192.168.50.1", Port = 8728,
            Username = "operator", Password = "local-secret", AllowPlaintextApi = true
        };
        var operation = new ConnectorOperationEnvelope(
            1, Guid.NewGuid(), Guid.NewGuid(), new string('a', 43), 1, routerId,
            "router.system.resource.read", DateTimeOffset.UtcNow.AddSeconds(-1),
            DateTimeOffset.UtcNow.AddSeconds(20), JsonDocument.Parse("{}").RootElement.Clone());
        var cloud = new StubCloudClient(HeartbeatResult.Success, operation);
        var routerClient = new StubRouterClient();
        using IHost host = new HostBuilder().ConfigureServices(services =>
        {
            services.AddLogging();
            services.AddSingleton<IConnectorStorage>(new StubStorage("tnv_conn_" + new string('a', 43), [router]));
            services.AddSingleton<IConnectorCloudClient>(cloud);
            services.AddSingleton<IRouterOsReadClient>(routerClient);
            services.AddHostedService<ConnectorWorker>();
        }).Build();

        await host.StartAsync();
        await cloud.Submitted.Task.WaitAsync(TimeSpan.FromSeconds(3));
        await host.StopAsync();

        Assert.Equal(1, routerClient.ResourceCalls);
        Assert.Equal("router.system.resource.read", cloud.SubmittedOperation);
        Assert.Contains("cpu-load", JsonSerializer.Serialize(cloud.SubmittedResult));
    }

    [Fact]
    public async Task Worker_rejects_active_session_reads_before_read_only_acceptance()
    {
        var routerId = Guid.NewGuid();
        var router = new RouterCredential
        {
            RouterId = routerId,
            Host = "192.168.50.1",
            Port = 8728,
            Username = "operator",
            Password = "local-secret",
            AllowPlaintextApi = true
        };
        var operation = new ConnectorOperationEnvelope(
            1,
            Guid.NewGuid(),
            Guid.NewGuid(),
            new string('a', 43),
            1,
            routerId,
            "router.pppoe.active.read",
            DateTimeOffset.UtcNow.AddSeconds(-1),
            DateTimeOffset.UtcNow.AddSeconds(20),
            JsonDocument.Parse("{}").RootElement.Clone());
        var cloud = new StubCloudClient(HeartbeatResult.Success, operation);
        var routerClient = new StubRouterClient();
        using IHost host = new HostBuilder()
            .ConfigureServices(services =>
            {
                services.AddLogging();
                services.AddSingleton<IConnectorStorage>(new StubStorage(
                    "tnv_conn_" + new string('a', 43), [router]));
                services.AddSingleton<IConnectorCloudClient>(cloud);
                services.AddSingleton<IRouterOsReadClient>(routerClient);
                services.AddHostedService<ConnectorWorker>();
            })
            .Build();

        await host.StartAsync();
        await cloud.Submitted.Task.WaitAsync(TimeSpan.FromSeconds(3));
        await host.StopAsync();

        Assert.Equal(0, routerClient.PppCalls);
        Assert.Equal("router.pppoe.active.read", cloud.SubmittedOperation);
        AssertReadOnlyGateRejected(cloud);
    }

    [Fact]
    public async Task Worker_rejects_queue_reconciliation_before_read_only_acceptance()
    {
        var routerId = Guid.NewGuid();
        var tenantId = Guid.NewGuid();
        var router = new RouterCredential
        {
            RouterId = routerId,
            Host = "192.168.50.1",
            Port = 8728,
            Username = "operator",
            Password = "local-secret",
            AllowPlaintextApi = true
        };
        var input = JsonDocument.Parse(JsonSerializer.Serialize(new
        {
            tenantId,
            username = "subscriber-1",
            desiredQueues = new[] {
                new {
                    name = "tenvik-fup-subscriber-1",
                    target = "192.168.60.10/32",
                    maxLimit = "1024k/2M",
                    comment = $"tenvik:fup:{tenantId:D}:v2:subscriber-1:192.168.60.10/32"
                }
            }
        })).RootElement.Clone();
        var operation = new ConnectorOperationEnvelope(
            1, Guid.NewGuid(), Guid.NewGuid(), new string('a', 43), 1, routerId,
            "router.queue.simple.reconcile",
            DateTimeOffset.UtcNow.AddSeconds(-1),
            DateTimeOffset.UtcNow.AddSeconds(20),
            input);
        var cloud = new StubCloudClient(HeartbeatResult.Success, operation);
        var routerClient = new StubRouterClient();
        using IHost host = new HostBuilder()
            .ConfigureServices(services =>
            {
                services.AddLogging();
                services.AddSingleton<IConnectorStorage>(new StubStorage(
                    "tnv_conn_" + new string('a', 43), [router]));
                services.AddSingleton<IConnectorCloudClient>(cloud);
                services.AddSingleton<IRouterOsReadClient>(routerClient);
                services.AddHostedService<ConnectorWorker>();
            })
            .Build();

        await host.StartAsync();
        await cloud.Submitted.Task.WaitAsync(TimeSpan.FromSeconds(3));
        await host.StopAsync();

        Assert.Equal(0, routerClient.QueueCalls);
        Assert.Equal("router.queue.simple.reconcile", cloud.SubmittedOperation);
        AssertReadOnlyGateRejected(cloud);
    }

    [Fact]
    public async Task Worker_rejects_access_account_writes_before_read_only_acceptance()
    {
        var routerId = Guid.NewGuid();
        var tenantId = Guid.NewGuid();
        var subscriptionId = Guid.NewGuid();
        var router = new RouterCredential
        {
            RouterId = routerId,
            Host = "192.168.50.1",
            Port = 8728,
            Username = "operator",
            Password = "local-secret",
            AllowPlaintextApi = true
        };
        var input = JsonDocument.Parse(JsonSerializer.Serialize(new
        {
            tenantId,
            subscriptionId,
            accessType = "pppoe",
            profile = new
            {
                name = "gold-10m",
                rateLimit = "10M/10M",
                sessionTimeoutSeconds = 3600,
                sharedUsers = 1
            },
            account = new { username = "subscriber-1", state = "present" },
            password = "subscriber-secret"
        })).RootElement.Clone();
        var operation = new ConnectorOperationEnvelope(
            1, Guid.NewGuid(), Guid.NewGuid(), new string('a', 43), 1, routerId,
            "router.access-account.reconcile",
            DateTimeOffset.UtcNow.AddSeconds(-1),
            DateTimeOffset.UtcNow.AddSeconds(20),
            input);
        var cloud = new StubCloudClient(HeartbeatResult.Success, operation);
        var routerClient = new StubRouterClient();
        using IHost host = new HostBuilder()
            .ConfigureServices(services =>
            {
                services.AddLogging();
                services.AddSingleton<IConnectorStorage>(new StubStorage(
                    "tnv_conn_" + new string('a', 43), [router]));
                services.AddSingleton<IConnectorCloudClient>(cloud);
                services.AddSingleton<IRouterOsReadClient>(routerClient);
                services.AddHostedService<ConnectorWorker>();
            })
            .Build();

        await host.StartAsync();
        await cloud.Submitted.Task.WaitAsync(TimeSpan.FromSeconds(3));
        await host.StopAsync();

        Assert.Equal(0, routerClient.AccessAccountCalls);
        Assert.Equal("router.access-account.reconcile", cloud.SubmittedOperation);
        AssertReadOnlyGateRejected(cloud);
    }

    [Fact]
    public async Task Worker_rejects_RADIUS_writes_before_read_only_acceptance()
    {
        var routerId = Guid.NewGuid();
        var tenantId = Guid.NewGuid();
        var router = new RouterCredential
        {
            RouterId = routerId,
            Host = "192.168.50.1",
            Port = 8728,
            Username = "operator",
            Password = "local-secret",
            AllowPlaintextApi = true
        };
        var input = JsonDocument.Parse(JsonSerializer.Serialize(new
        {
            tenantId,
            serverIp = "192.168.50.20",
            secret = "radius-shared-secret",
            coaPort = 3799,
            services = new[] { "ppp", "hotspot" }
        })).RootElement.Clone();
        var operation = new ConnectorOperationEnvelope(
            1, Guid.NewGuid(), Guid.NewGuid(), new string('a', 43), 1, routerId,
            "router.radius.wire",
            DateTimeOffset.UtcNow.AddSeconds(-1),
            DateTimeOffset.UtcNow.AddSeconds(20),
            input);
        var cloud = new StubCloudClient(HeartbeatResult.Success, operation);
        var routerClient = new StubRouterClient();
        using IHost host = new HostBuilder()
            .ConfigureServices(services =>
            {
                services.AddLogging();
                services.AddSingleton<IConnectorStorage>(new StubStorage(
                    "tnv_conn_" + new string('a', 43), [router]));
                services.AddSingleton<IConnectorCloudClient>(cloud);
                services.AddSingleton<IRouterOsReadClient>(routerClient);
                services.AddHostedService<ConnectorWorker>();
            })
            .Build();

        await host.StartAsync();
        await cloud.Submitted.Task.WaitAsync(TimeSpan.FromSeconds(3));
        await host.StopAsync();

        Assert.Equal(0, routerClient.RadiusCalls);
        Assert.Equal("router.radius.wire", cloud.SubmittedOperation);
        AssertReadOnlyGateRejected(cloud);
    }

    [Fact]
    public async Task Worker_rejects_hotspot_portal_writes_before_read_only_acceptance()
    {
        var routerId = Guid.NewGuid();
        var tenantId = Guid.NewGuid();
        var router = new RouterCredential
        {
            RouterId = routerId,
            Host = "192.168.50.1",
            Port = 8728,
            Username = "operator",
            Password = "local-secret",
            AllowPlaintextApi = true
        };
        var input = JsonDocument.Parse(JsonSerializer.Serialize(new
        {
            tenantId,
            portalUrl = "https://portal.example.test/hotspot/demo",
            walledGardenHosts = new[] { "portal.example.test", "payments.example.test" }
        })).RootElement.Clone();
        var operation = new ConnectorOperationEnvelope(
            1, Guid.NewGuid(), Guid.NewGuid(), new string('a', 43), 1, routerId,
            "router.hotspot.portal.wire",
            DateTimeOffset.UtcNow.AddSeconds(-1),
            DateTimeOffset.UtcNow.AddSeconds(20),
            input);
        var cloud = new StubCloudClient(HeartbeatResult.Success, operation);
        var routerClient = new StubRouterClient();
        using IHost host = new HostBuilder()
            .ConfigureServices(services =>
            {
                services.AddLogging();
                services.AddSingleton<IConnectorStorage>(new StubStorage(
                    "tnv_conn_" + new string('a', 43), [router]));
                services.AddSingleton<IConnectorCloudClient>(cloud);
                services.AddSingleton<IRouterOsReadClient>(routerClient);
                services.AddHostedService<ConnectorWorker>();
            })
            .Build();

        await host.StartAsync();
        await cloud.Submitted.Task.WaitAsync(TimeSpan.FromSeconds(3));
        await host.StopAsync();

        Assert.Equal(0, routerClient.HotspotPortalCalls);
        Assert.Equal("router.hotspot.portal.wire", cloud.SubmittedOperation);
        AssertReadOnlyGateRejected(cloud);
    }

    [Fact]
    public async Task Worker_rejects_queue_cleanup_before_read_only_acceptance()
    {
        var routerId = Guid.NewGuid();
        var tenantId = Guid.NewGuid();
        var router = new RouterCredential
        {
            RouterId = routerId,
            Host = "192.168.50.1",
            Port = 8728,
            Username = "operator",
            Password = "local-secret",
            AllowPlaintextApi = true
        };
        var input = JsonDocument.Parse(JsonSerializer.Serialize(new
        {
            tenantId,
            activeOwnerHashes = new[] { "AAAAAAAAAAAAAAAA", "BBBBBBBBBBBBBBBB" }
        })).RootElement.Clone();
        var operation = new ConnectorOperationEnvelope(
            1, Guid.NewGuid(), Guid.NewGuid(), new string('a', 43), 1, routerId,
            "router.queue.simple.cleanup-orphans",
            DateTimeOffset.UtcNow.AddSeconds(-1),
            DateTimeOffset.UtcNow.AddSeconds(20),
            input);
        var cloud = new StubCloudClient(HeartbeatResult.Success, operation);
        var routerClient = new StubRouterClient();
        using IHost host = new HostBuilder()
            .ConfigureServices(services =>
            {
                services.AddLogging();
                services.AddSingleton<IConnectorStorage>(new StubStorage(
                    "tnv_conn_" + new string('a', 43), [router]));
                services.AddSingleton<IConnectorCloudClient>(cloud);
                services.AddSingleton<IRouterOsReadClient>(routerClient);
                services.AddHostedService<ConnectorWorker>();
            })
            .Build();

        await host.StartAsync();
        await cloud.Submitted.Task.WaitAsync(TimeSpan.FromSeconds(3));
        await host.StopAsync();

        Assert.Equal(0, routerClient.CleanupCalls);
        Assert.Equal("router.queue.simple.cleanup-orphans", cloud.SubmittedOperation);
        AssertReadOnlyGateRejected(cloud);
    }

    [Fact]
    public async Task Worker_rejects_hotspot_server_setup_before_read_only_acceptance()
    {
        var routerId = Guid.NewGuid();
        var tenantId = Guid.NewGuid();
        var router = new RouterCredential { RouterId = routerId, Host = "192.168.50.1", Port = 8728,
            Username = "operator", Password = "local-secret", AllowPlaintextApi = true };
        var input = JsonDocument.Parse(JsonSerializer.Serialize(new { tenantId, serverName = "tenvik-hotspot",
            interfaceName = "bridge-hotspot", addressCidr = "10.20.0.1/24", poolName = "tenvik-hotspot-pool",
            poolRange = "10.20.0.10-10.20.0.254", profileName = "tenvik-hotspot" })).RootElement.Clone();
        var operation = new ConnectorOperationEnvelope(1, Guid.NewGuid(), Guid.NewGuid(), new string('a', 43), 1,
            routerId, "router.hotspot.server.setup", DateTimeOffset.UtcNow.AddSeconds(-1),
            DateTimeOffset.UtcNow.AddSeconds(20), input);
        var cloud = new StubCloudClient(HeartbeatResult.Success, operation);
        var routerClient = new StubRouterClient();
        using IHost host = new HostBuilder().ConfigureServices(services => {
            services.AddLogging();
            services.AddSingleton<IConnectorStorage>(new StubStorage("tnv_conn_" + new string('a', 43), [router]));
            services.AddSingleton<IConnectorCloudClient>(cloud);
            services.AddSingleton<IRouterOsReadClient>(routerClient);
            services.AddHostedService<ConnectorWorker>();
        }).Build();
        await host.StartAsync();
        await cloud.Submitted.Task.WaitAsync(TimeSpan.FromSeconds(3));
        await host.StopAsync();
        Assert.Equal(0, routerClient.HotspotServerSetupCalls);
        Assert.Equal("router.hotspot.server.setup", cloud.SubmittedOperation);
        AssertReadOnlyGateRejected(cloud);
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
                services.AddSingleton<IRouterOsReadClient, StubRouterClient>();
                services.AddHostedService<ConnectorWorker>();
            })
            .Build();

        await host.StartAsync();
        await client.HeartbeatCalled.Task.WaitAsync(TimeSpan.FromSeconds(3));
        await host.StopAsync();
        Assert.Equal(1, client.Calls);
    }

    private sealed class StubStorage(
        string? token,
        IReadOnlyList<RouterCredential>? routers = null) : IConnectorStorage
    {
        public ConnectorSettings LoadSettings() => new();
        public string? LoadCloudConnectorSecret() => token;
        public IReadOnlyList<RouterCredential> LoadRouterCredentials() => routers ?? [];
    }


    private static void AssertReadOnlyGateRejected(StubCloudClient cloud)
    {
        Assert.Contains(
            "operation_not_enabled_until_read_only_lab_acceptance",
            JsonSerializer.Serialize(cloud.SubmittedResult));
    }

    private sealed class StubRouterClient : IRouterOsReadClient
    {
        public int IdentityCalls { get; private set; }
        public int ResourceCalls { get; private set; }
        public int PppCalls { get; private set; }
        public int QueueCalls { get; private set; }
        public int CleanupCalls { get; private set; }
        public IReadOnlyList<string> CleanupActiveOwnerHashes { get; private set; } = [];
        public string? QueueUsername { get; private set; }
        public IReadOnlyList<RouterOsSimpleQueueDesired> QueueDesired { get; private set; } = [];
        public int AccessAccountCalls { get; private set; }
        public int RadiusCalls { get; private set; }
        public string? RadiusSecret { get; private set; }
        public int HotspotPortalCalls { get; private set; }
        public int HotspotServerSetupCalls { get; private set; }
        public string? HotspotServerSetupName { get; private set; }
        public string? HotspotPortalUrl { get; private set; }
        public IReadOnlyList<string> HotspotPortalHosts { get; private set; } = [];
        public Guid AccessAccountTenantId { get; private set; }
        public Guid AccessAccountSubscriptionId { get; private set; }
        public string? AccessAccountState { get; private set; }
        public string? AccessAccountPassword { get; private set; }

        public Task<IReadOnlyDictionary<string, string>> ReadSystemResourceAsync(
            RouterCredential router, CancellationToken cancellationToken)
        {
            ResourceCalls++;
            return Task.FromResult<IReadOnlyDictionary<string, string>>(
                new Dictionary<string, string> { ["cpu-load"] = "3" });
        }

        public Task<string> ReadSystemIdentityAsync(
            RouterCredential router, CancellationToken cancellationToken)
        {
            IdentityCalls++;
            return Task.FromResult("test-router");
        }
        public Task<IReadOnlyList<RouterOsActiveSession>> ReadActivePppSessionsAsync(
            RouterCredential router, CancellationToken cancellationToken)
        {
            PppCalls++;
            return Task.FromResult<IReadOnlyList<RouterOsActiveSession>>([]);
        }
        public Task<IReadOnlyList<RouterOsActiveSession>> ReadActiveHotspotSessionsAsync(
            RouterCredential router, CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<RouterOsActiveSession>>([]);
        public Task<RouterOsQueueReconcileResult> ReconcileSimpleQueuesAsync(
            RouterCredential router, Guid tenantId, string username,
            IReadOnlyList<RouterOsSimpleQueueDesired> desired,
            CancellationToken cancellationToken) =>
            ReconcileQueuesAsync(tenantId, username, desired);
        private Task<RouterOsQueueReconcileResult> ReconcileQueuesAsync(
            Guid tenantId, string username, IReadOnlyList<RouterOsSimpleQueueDesired> desired)
        {
            QueueCalls++;
            QueueUsername = username;
            QueueDesired = desired;
            return Task.FromResult(new RouterOsQueueReconcileResult(
                desired.Select(queue => new RouterOsSimpleQueue(queue.Name, queue.Target, queue.MaxLimit, queue.Comment, "*1")).ToArray(), 0));
        }
        public Task<RouterOsAccessAccountReconcileResult> ReconcileAccessAccountAsync(
            RouterCredential router, Guid tenantId, Guid subscriptionId,
            string accessType, RouterOsAccessProfileDesired? profile,
            string username, string state, string? password,
            CancellationToken cancellationToken)
        {
            AccessAccountCalls++;
            AccessAccountTenantId = tenantId;
            AccessAccountSubscriptionId = subscriptionId;
            AccessAccountState = state;
            AccessAccountPassword = password;
            return Task.FromResult(new RouterOsAccessAccountReconcileResult(
                profile is null
                    ? null
                    : new RouterOsAccessProfile(
                        profile.Name, profile.RateLimit, profile.SessionTimeoutSeconds, profile.SharedUsers),
                state == "absent"
                    ? null
                    : new RouterOsAccessAccountReadback(
                        username,
                        state == "disabled",
                        $"tenvik:sub:{tenantId:D}:{subscriptionId:D}")));
        }
        public Task<RouterOsQueueCleanupResult> CleanupOrphanFairUseQueuesAsync(
            RouterCredential router, Guid tenantId, IReadOnlyList<string> activeOwnerHashes,
            CancellationToken cancellationToken)
        {
            CleanupCalls++;
            CleanupActiveOwnerHashes = activeOwnerHashes;
            return Task.FromResult(new RouterOsQueueCleanupResult(0, 0));
        }
        public Task<IReadOnlyList<string>> WireRadiusAsync(
            RouterCredential router, string serverIp, string secret, int coaPort,
            IReadOnlyList<string> services, CancellationToken cancellationToken)
        {
            RadiusCalls++;
            RadiusSecret = secret;
            return Task.FromResult<IReadOnlyList<string>>(["RADIUS wired and read back"]);
        }

        public Task<IReadOnlyList<string>> WireHotspotPortalAsync(
            RouterCredential router, string portalUrl, IReadOnlyList<string> walledGardenHosts,
            CancellationToken cancellationToken)
        {
            HotspotPortalCalls++;
            HotspotPortalUrl = portalUrl;
            HotspotPortalHosts = walledGardenHosts;
            return Task.FromResult<IReadOnlyList<string>>(["HotSpot portal wired and read back"]);
        }
        public Task<IReadOnlyList<RouterOsHotspotSetupChange>> ConfigureHotspotServerAsync(
            RouterCredential router, Guid tenantId, string serverName, string interfaceName,
            string addressCidr, string poolName, string poolRange, string profileName,
            CancellationToken cancellationToken)
        {
            HotspotServerSetupCalls++;
            HotspotServerSetupName = serverName;
            return Task.FromResult<IReadOnlyList<RouterOsHotspotSetupChange>>([
                new("HotSpot server", "created", "tenvik-hotspot"),
                new("read back", "unchanged", "configuration verified")
            ]);
        }
    }

    private sealed class StubCloudClient(
        HeartbeatResult result = HeartbeatResult.Success,
        ConnectorOperationEnvelope? operation = null) : IConnectorCloudClient
    {
        private bool _operationReturned;
        public int Calls { get; private set; }
        public TaskCompletionSource HeartbeatCalled { get; } =
            new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Submitted { get; } =
            new(TaskCreationOptions.RunContinuationsAsynchronously);
        public string? SubmittedOperation { get; private set; }
        public object? SubmittedResult { get; private set; }

        public Task<HeartbeatResult> SendHeartbeatAsync(
            string cloudBaseUrl, string token, string version, CancellationToken cancellationToken)
        {
            Calls++;
            HeartbeatCalled.TrySetResult();
            return Task.FromResult(result);
        }

        public Task<ConnectorPollResult> PollOperationAsync(
            string cloudBaseUrl, string token, CancellationToken cancellationToken)
        {
            if (operation is not null && !_operationReturned)
            {
                _operationReturned = true;
                return Task.FromResult(new ConnectorPollResult(HeartbeatResult.Success, operation, 1));
            }
            return Task.FromResult(new ConnectorPollResult(HeartbeatResult.Success, null, 1));
        }

        public Task<ResultSubmissionResult> SubmitOperationResultAsync(
            string cloudBaseUrl, string token, Guid operationId, object result, CancellationToken cancellationToken)
        {
            SubmittedOperation = operation?.Operation;
            SubmittedResult = result;
            Submitted.TrySetResult();
            return Task.FromResult(ResultSubmissionResult.Success);
        }
    }
}
