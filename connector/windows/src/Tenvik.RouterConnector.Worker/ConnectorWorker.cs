using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace Tenvik.RouterConnector.Worker;

/// <summary>
/// Establishes the Windows Service lifecycle. Network communication and
/// RouterOS execution are intentionally not enabled in this foundation phase.
/// </summary>
public sealed class ConnectorWorker(ILogger<ConnectorWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        logger.LogInformation(
            "Tenvik RouterOS Connector service started. Connector runtime is not enabled in this foundation build.");

        try
        {
            await Task.Delay(Timeout.InfiniteTimeSpan, stoppingToken);
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            // Normal Windows Service shutdown.
        }

        logger.LogInformation("Tenvik RouterOS Connector service stopped.");
    }
}
