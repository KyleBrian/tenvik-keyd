using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Tenvik.RouterConnector.Worker.Cloud;
using Tenvik.RouterConnector.Worker.Storage;

namespace Tenvik.RouterConnector.Worker;

/// <summary>Maintains an authenticated outbound cloud heartbeat; it does not poll or execute operations.</summary>
public sealed class ConnectorWorker(
    ILogger<ConnectorWorker> logger,
    IConnectorStorage storage,
    IConnectorCloudClient cloudClient) : BackgroundService
{
    private const string ConnectorVersion = "1.0.0";

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var settings = storage.LoadSettings();
        string? token = storage.LoadCloudConnectorSecret();
        logger.LogInformation(
            "Tenvik RouterOS Connector started with settings schema {SchemaVersion}; router concurrency limit {ConcurrencyLimit}.",
            settings.SchemaVersion,
            settings.MaxConcurrentRouters);

        if (string.IsNullOrWhiteSpace(token))
        {
            logger.LogWarning("Connector is not enrolled. Run the administrator enrollment command and restart the service.");
            await WaitForStopAsync(stoppingToken);
            return;
        }

        int retrySeconds = 5;
        try
        {
            while (!stoppingToken.IsCancellationRequested)
            {
                var result = await cloudClient.SendHeartbeatAsync(
                    settings.CloudBaseUrl, token, ConnectorVersion, stoppingToken);

                switch (result)
                {
                    case HeartbeatResult.Success:
                        retrySeconds = 5;
                        await Task.Delay(TimeSpan.FromSeconds(settings.HeartbeatIntervalSeconds), stoppingToken);
                        break;
                    case HeartbeatResult.Unauthorized:
                        logger.LogError("Cloud connector credentials are expired or revoked. Heartbeats have stopped; administrator re-enrollment is required.");
                        await WaitForStopAsync(stoppingToken);
                        return;
                    case HeartbeatResult.PermanentFailure:
                        logger.LogError("Cloud heartbeat was rejected because the request or endpoint is invalid. Heartbeats have stopped.");
                        await WaitForStopAsync(stoppingToken);
                        return;
                    default:
                        int delay = Math.Min(retrySeconds, 60);
                        int jitter = Random.Shared.Next(0, 4);
                        logger.LogWarning("Cloud heartbeat failed temporarily. Retrying in {RetrySeconds} seconds.", delay + jitter);
                        await Task.Delay(TimeSpan.FromSeconds(delay + jitter), stoppingToken);
                        retrySeconds = Math.Min(retrySeconds * 2, 60);
                        break;
                }
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            // Normal Windows Service shutdown.
        }

        logger.LogInformation("Tenvik RouterOS Connector service stopped.");
    }

    private static async Task WaitForStopAsync(CancellationToken stoppingToken)
    {
        try { await Task.Delay(Timeout.InfiniteTimeSpan, stoppingToken); }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { }
    }
}
