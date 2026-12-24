using System.Text.Json;
using System.Net.Sockets;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Tenvik.RouterConnector.Worker.Cloud;
using Tenvik.RouterConnector.Worker.Storage;
using Tenvik.RouterConnector.Worker.RouterOs;
using Tenvik.RouterConnector.Worker.Configuration;

namespace Tenvik.RouterConnector.Worker;

/// <summary>
/// Maintains cloud presence, polls one fenced operation at a time and executes
/// only fixed RouterOS handlers with tenant-scoped ownership and read-back.
/// </summary>
public sealed class ConnectorWorker(
    ILogger<ConnectorWorker> logger,
    IConnectorStorage storage,
    IConnectorCloudClient cloudClient,
    IRouterOsReadClient routerClient) : BackgroundService
{
    private const string ConnectorVersion = "1.5.0";
    private static readonly HashSet<string> ResourceAttributes = new(StringComparer.Ordinal)
    {
        "uptime", "version", "build-time", "factory-software", "free-memory",
        "total-memory", "cpu", "cpu-count", "cpu-frequency", "cpu-load",
        "free-hdd-space", "total-hdd-space", "architecture-name", "board-name", "platform"
    };

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var settings = storage.LoadSettings();
        string? token = storage.LoadCloudConnectorSecret();
        var routers = storage.LoadRouterCredentials().ToDictionary(router => router.RouterId);
        logger.LogInformation(
            "Tenvik RouterOS Connector {Version} started with settings schema {SchemaVersion}; locally provisioned routers {RouterCount}.",
            ConnectorVersion, settings.SchemaVersion, routers.Count);

        if (string.IsNullOrWhiteSpace(token))
        {
            logger.LogWarning("Connector is not enrolled. Run the administrator enrollment command and restart the service.");
            await WaitForStopAsync(stoppingToken);
            return;
        }

        DateTimeOffset lastHeartbeat = DateTimeOffset.MinValue;
        int retrySeconds = 5;
        int pollDelay = settings.PollIntervalSeconds;

        try
        {
            while (!stoppingToken.IsCancellationRequested)
            {
                if (DateTimeOffset.UtcNow - lastHeartbeat >= TimeSpan.FromSeconds(settings.HeartbeatIntervalSeconds))
                {
                    var heartbeat = await cloudClient.SendHeartbeatAsync(
                        settings.CloudBaseUrl, token, ConnectorVersion, stoppingToken);
                    lastHeartbeat = DateTimeOffset.UtcNow;
                    if (heartbeat == HeartbeatResult.Unauthorized)
                    {
                        logger.LogError("Cloud connector credentials are expired or revoked. Re-enrollment is required.");
                        await WaitForStopAsync(stoppingToken);
                        return;
                    }
                    if (heartbeat == HeartbeatResult.PermanentFailure)
                    {
                        logger.LogError("Cloud heartbeat was rejected because the request or endpoint is invalid.");
                        await WaitForStopAsync(stoppingToken);
                        return;
                    }
                    if (heartbeat == HeartbeatResult.Success)
                    {
                        lastHeartbeat = DateTimeOffset.UtcNow;
                        retrySeconds = 5;
                    }
                }

                var poll = await cloudClient.PollOperationAsync(
                    settings.CloudBaseUrl, token, stoppingToken);
                if (poll.Status == HeartbeatResult.Unauthorized)
                {
                    logger.LogError("Cloud connector credentials were rejected during polling. Re-enrollment is required.");
                    await WaitForStopAsync(stoppingToken);
                    return;
                }
                if (poll.Status == HeartbeatResult.PermanentFailure)
                {
                    logger.LogError("Cloud rejected the connector polling request. The service is stopping its polling loop.");
                    await WaitForStopAsync(stoppingToken);
                    return;
                }
                if (poll.Status == HeartbeatResult.TransientFailure)
                {
                    int delay = Math.Min(retrySeconds, 60);
                    int jitter = Random.Shared.Next(0, 4);
                    logger.LogWarning("Cloud polling failed temporarily. Retrying in {RetrySeconds} seconds.", delay + jitter);
                    await Task.Delay(TimeSpan.FromSeconds(delay + jitter), stoppingToken);
                    retrySeconds = Math.Min(retrySeconds * 2, 60);
                    continue;
                }

                retrySeconds = 5;
                pollDelay = Math.Clamp(poll.PollAfterSeconds, 1, 30);
                if (poll.Operation is not null)
                {
                    object result = await ExecuteOperationAsync(poll.Operation, routers, stoppingToken);
                    var submitted = await cloudClient.SubmitOperationResultAsync(
                        settings.CloudBaseUrl, token, poll.Operation.OperationId, result, stoppingToken);
                    if (submitted == ResultSubmissionResult.Unauthorized)
                    {
                        logger.LogError("Cloud rejected the connector identity while submitting a result.");
                        await WaitForStopAsync(stoppingToken);
                        return;
                    }
                    if (submitted == ResultSubmissionResult.LeaseRejected)
                        logger.LogWarning("Operation {OperationId} lost its lease before the result was accepted.", poll.Operation.OperationId);
                    else if (submitted != ResultSubmissionResult.Success)
                        logger.LogWarning("Result submission for operation {OperationId} did not succeed ({Result}). The cloud lease will expire safely.", poll.Operation.OperationId, submitted);
                    else
                        logger.LogInformation("Typed connector operation {OperationId} completed and was accepted by cloud.", poll.Operation.OperationId);
                }

                await Task.Delay(TimeSpan.FromSeconds(pollDelay), stoppingToken);
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            // Normal Windows Service shutdown.
        }

        logger.LogInformation("Tenvik RouterOS Connector service stopped.");
    }

    private async Task<object> ExecuteOperationAsync(
        ConnectorOperationEnvelope operation,
        IReadOnlyDictionary<Guid, RouterCredential> routers,
        CancellationToken stoppingToken,
        int attempt = 1)
    {
        object Success(object data) => new
        {
            ok = true,
            protocolVersion = 1,
            operationId = operation.OperationId,
            leaseId = operation.LeaseId,
            leaseToken = operation.LeaseToken,
            fencingGeneration = operation.FencingGeneration,
            operation = operation.Operation,
            completedAt = DateTimeOffset.UtcNow,
            data
        };

        object Failure(string error) => new
        {
            ok = false,
            protocolVersion = 1,
            operationId = operation.OperationId,
            leaseId = operation.LeaseId,
            leaseToken = operation.LeaseToken,
            fencingGeneration = operation.FencingGeneration,
            operation = operation.Operation,
            completedAt = DateTimeOffset.UtcNow,
            error
        };

        var now = DateTimeOffset.UtcNow;
        if (operation.IssuedAt > now.AddSeconds(5) ||
            operation.ExpiresAt <= now ||
            operation.ExpiresAt <= operation.IssuedAt ||
            operation.ExpiresAt - operation.IssuedAt > TimeSpan.FromSeconds(30))
            return Failure("operation_expired");

        if (!routers.TryGetValue(operation.RouterId, out var router))
            return Failure("router_not_bound");

        // The first rollout stage is deliberately read-only. Do not execute
        // configuration or subscriber writes until the physical lab
        // acceptance gate has been completed and the cloud allowlist is raised.
        if (operation.Operation != "router.system.identity.read" &&
            operation.Operation != "router.system.resource.read")
            return Failure("operation_not_enabled_until_read_only_lab_acceptance");

        try
        {
            if (operation.Operation == "router.system.identity.read")
            {
                string name = await routerClient.ReadSystemIdentityAsync(router, stoppingToken);
                return Success(new { kind = "system_identity", name });
            }

            if (operation.Operation == "router.system.resource.read")
            {
                var raw = await routerClient.ReadSystemResourceAsync(router, stoppingToken);
                var attributes = raw
                    .Where(pair => ResourceAttributes.Contains(pair.Key))
                    .Take(32)
                    .ToDictionary(pair => pair.Key, pair => pair.Value.Length > 512 ? pair.Value[..512] : pair.Value);
                return Success(new { kind = "system_resource", attributes });
            }

            if (operation.Operation == "router.pppoe.active.read")
            {
                var sessions = await routerClient.ReadActivePppSessionsAsync(router, stoppingToken);
                return Success(new
                {
                    kind = "pppoe_sessions",
                    sessions = sessions.Select(session => new
                    {
                        sessionKey = session.SessionKey,
                        username = session.Username,
                        uptime = session.Uptime,
                        bytesIn = session.BytesIn,
                        bytesOut = session.BytesOut,
                        macAddress = session.MacAddress,
                        ipAddress = session.IpAddress
                    })
                });
            }

            if (operation.Operation == "router.hotspot.active.read")
            {
                var sessions = await routerClient.ReadActiveHotspotSessionsAsync(router, stoppingToken);
                return Success(new
                {
                    kind = "hotspot_sessions",
                    sessions = sessions.Select(session => new
                    {
                        sessionKey = session.SessionKey,
                        username = session.Username,
                        uptime = session.Uptime,
                        bytesIn = session.BytesIn,
                        bytesOut = session.BytesOut,
                        macAddress = session.MacAddress,
                        ipAddress = session.IpAddress
                    })
                });
            }

            if (operation.Operation == "router.access-account.reconcile")
            {
                var input = operation.Input.Deserialize<AccessAccountInput>(
                    new JsonSerializerOptions(JsonSerializerDefaults.Web));
                if (input is null || input.TenantId == Guid.Empty ||
                    input.SubscriptionId == Guid.Empty ||
                    string.IsNullOrWhiteSpace(input.AccessType) ||
                    input.Account is null ||
                    (input.Profile is null && input.Account.State == "present"))
                    return Failure("unsupported_operation");

                var reconciled = await routerClient.ReconcileAccessAccountAsync(
                    router,
                    input.TenantId,
                    input.SubscriptionId,
                    input.AccessType,
                    input.Profile is null
                        ? null
                        : new RouterOsAccessProfileDesired(
                            input.Profile.Name,
                            input.Profile.RateLimit,
                            input.Profile.SessionTimeoutSeconds,
                            input.Profile.SharedUsers),
                    input.Account.Username,
                    input.Account.State,
                    input.Password,
                    stoppingToken);

                object? profileData = reconciled.Profile is null
                    ? null
                    : new
                    {
                        name = reconciled.Profile.Name,
                        rateLimit = reconciled.Profile.RateLimit,
                        sessionTimeoutSeconds = reconciled.Profile.SessionTimeoutSeconds,
                        sharedUsers = reconciled.Profile.SharedUsers
                    };
                object? accountData = reconciled.Account is null
                    ? null
                    : new
                    {
                        username = reconciled.Account.Username,
                        disabled = reconciled.Account.Disabled,
                        comment = reconciled.Account.Comment
                    };

                return Success(new
                {
                    kind = "access_account_reconcile",
                    accessType = input.AccessType,
                    profile = profileData,
                    account = accountData
                });
            }

            if (operation.Operation == "router.queue.simple.reconcile")
            {
                var input = operation.Input.Deserialize<QueueReconcileInput>(
                    new JsonSerializerOptions(JsonSerializerDefaults.Web));
                if (input is null || input.TenantId == Guid.Empty ||
                    string.IsNullOrWhiteSpace(input.Username) || input.DesiredQueues is null)
                    return Failure("unsupported_operation");

                var reconciled = await routerClient.ReconcileSimpleQueuesAsync(
                    router,
                    input.TenantId,
                    input.Username,
                    input.DesiredQueues.Select(queue => new RouterOsSimpleQueueDesired(
                        queue.Name, queue.Target, queue.MaxLimit, queue.Comment)).ToArray(),
                    stoppingToken);
                return Success(new
                {
                    kind = "simple_queue_reconcile",
                    queues = reconciled.Queues.Select(queue => new
                    {
                        name = queue.Name,
                        target = queue.Target,
                        maxLimit = queue.MaxLimit,
                        comment = queue.Comment
                    }),
                    removed = reconciled.Removed
                });
            }

            if (operation.Operation == "router.queue.simple.cleanup-orphans")
            {
                var input = operation.Input.Deserialize<QueueCleanupInput>(
                    new JsonSerializerOptions(JsonSerializerDefaults.Web));
                if (input is null || input.TenantId == Guid.Empty || input.ActiveOwnerHashes is null)
                    return Failure("unsupported_operation");

                var cleanup = await routerClient.CleanupOrphanFairUseQueuesAsync(
                    router, input.TenantId, input.ActiveOwnerHashes, stoppingToken);
                return Success(new
                {
                    kind = "simple_queue_cleanup",
                    removed = cleanup.Removed,
                    remainingOrphans = cleanup.RemainingOrphans
                });
            }

            if (operation.Operation == "router.radius.wire")
            {
                var input = operation.Input.Deserialize<RadiusWireInput>(
                    new JsonSerializerOptions(JsonSerializerDefaults.Web));
                if (input is null || input.TenantId == Guid.Empty ||
                    string.IsNullOrWhiteSpace(input.ServerIp) ||
                    string.IsNullOrWhiteSpace(input.Secret) ||
                    input.Services is null || input.Services.Count == 0)
                    return Failure("unsupported_operation");

                var changes = await routerClient.WireRadiusAsync(
                    router,
                    input.ServerIp,
                    input.Secret,
                    input.CoAPort,
                    input.Services,
                    stoppingToken);
                return Success(new
                {
                    kind = "radius_wire",
                    changes
                });
            }

            if (operation.Operation == "router.hotspot.server.setup")
            {
                var input = operation.Input.Deserialize<HotspotServerSetupInput>(new JsonSerializerOptions(JsonSerializerDefaults.Web));
                if (input is null || input.TenantId == Guid.Empty || string.IsNullOrWhiteSpace(input.ServerName) ||
                    string.IsNullOrWhiteSpace(input.InterfaceName) || string.IsNullOrWhiteSpace(input.AddressCidr) ||
                    string.IsNullOrWhiteSpace(input.PoolName) || string.IsNullOrWhiteSpace(input.PoolRange) ||
                    string.IsNullOrWhiteSpace(input.ProfileName)) return Failure("unsupported_operation");
                var changes = await routerClient.ConfigureHotspotServerAsync(router, input.TenantId,
                    input.ServerName, input.InterfaceName, input.AddressCidr, input.PoolName,
                    input.PoolRange, input.ProfileName, stoppingToken);
                return Success(new { kind = "hotspot_server_setup", changes });
            }

            if (operation.Operation == "router.hotspot.portal.wire")
            {
                var input = operation.Input.Deserialize<HotspotPortalWireInput>(
                    new JsonSerializerOptions(JsonSerializerDefaults.Web));
                if (input is null || input.TenantId == Guid.Empty ||
                    string.IsNullOrWhiteSpace(input.PortalUrl))
                    return Failure("unsupported_operation");

                var changes = await routerClient.WireHotspotPortalAsync(
                    router,
                    input.PortalUrl,
                    input.WalledGardenHosts ?? Array.Empty<string>(),
                    stoppingToken);
                return Success(new
                {
                    kind = "hotspot_portal_wire",
                    changes
                });
            }

            return Failure("unsupported_operation");
        }
        catch (RouterOsAuthenticationException)
        {
            return Failure("authentication_failed");
        }
        catch (RouterOsResponseLimitException)
        {
            return Failure("response_limit_exceeded");
        }
        catch (RouterOsQueueConflictException)
        {
            return Failure("queue_conflict");
        }
        catch (RouterOsQueueReadbackException)
        {
            return Failure("queue_readback_mismatch");
        }
        catch (RouterOsAccessAccountConflictException)
        {
            return Failure("access_account_conflict");
        }
        catch (RouterOsAccessAccountReadbackException)
        {
            return Failure("access_account_readback_mismatch");
        }
        catch (RouterOsWiringReadbackException)
        {
            return Failure("wiring_readback_mismatch");
        }
        catch (Exception ex) when (ex is SocketException or IOException or TimeoutException or OperationCanceledException)
        {
            if (ex is OperationCanceledException && stoppingToken.IsCancellationRequested) throw;

            // A router that is rebooting or busy refuses connections for a
            // minute. That is not a permanent failure, and reporting it as one
            // makes an operator press a button to learn nothing was wrong.
            // Every operation here is idempotent, so the same work is safe to
            // run again once the router answers.
            TimeSpan? delay = ConnectorRetry.DelayFor(attempt);
            TimeSpan remaining = operation.ExpiresAt - DateTimeOffset.UtcNow;
            if (delay is null || remaining <= delay.Value + TimeSpan.FromSeconds(2))
            {
                logger.LogWarning(
                    ex,
                    "Router {RouterId} was unreachable for {Operation} after {Attempt} attempt(s); giving up.",
                    operation.RouterId, operation.Operation, attempt);
                return Failure("router_unavailable");
            }

            logger.LogWarning(
                ex,
                "Router {RouterId} was unreachable for {Operation} (attempt {Attempt}); retrying in {DelaySeconds}s.",
                operation.RouterId, operation.Operation, attempt, (int)delay.Value.TotalSeconds);
            await Task.Delay(delay.Value, stoppingToken);
            return await ExecuteOperationAsync(operation, routers, stoppingToken, attempt + 1);
        }
        catch (Exception ex)
        {
            logger.LogWarning("Typed connector operation {OperationId} failed locally ({FailureType}).", operation.OperationId, ex.GetType().Name);
            return Failure("internal_error");
        }
    }

    private sealed record QueueCleanupInput(
        Guid TenantId,
        IReadOnlyList<string> ActiveOwnerHashes);

    private sealed record RadiusWireInput(
        Guid TenantId,
        string ServerIp,
        string Secret,
        int CoAPort,
        IReadOnlyList<string> Services);

    private sealed record HotspotPortalWireInput(
        Guid TenantId,
        string PortalUrl,
        IReadOnlyList<string>? WalledGardenHosts);

    private sealed record HotspotServerSetupInput(
        Guid TenantId, string ServerName, string InterfaceName, string AddressCidr,
        string PoolName, string PoolRange, string ProfileName);

    private sealed record AccessAccountInput(
        Guid TenantId,
        Guid SubscriptionId,
        string AccessType,
        AccessProfileInput? Profile,
        AccessAccountDesiredInput Account,
        string? Password);

    private sealed record AccessProfileInput(
        string Name, string RateLimit, int SessionTimeoutSeconds, int SharedUsers);

    private sealed record AccessAccountDesiredInput(string Username, string State);

    private sealed record QueueReconcileInput(
        Guid TenantId,
        string Username,
        IReadOnlyList<QueueDesiredInput> DesiredQueues);

    private sealed record QueueDesiredInput(
        string Name,
        string Target,
        string MaxLimit,
        string Comment);

    private static async Task WaitForStopAsync(CancellationToken stoppingToken)
    {
        try { await Task.Delay(Timeout.InfiniteTimeSpan, stoppingToken); }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { }
    }
}
