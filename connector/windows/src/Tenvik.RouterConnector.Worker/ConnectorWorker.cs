using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Tenvik.RouterConnector.Worker.Storage;

namespace Tenvik.RouterConnector.Worker;

/// <summary>
/// Validates provisioned local settings before entering the idle service lifecycle.
/// Network communication and RouterOS execution remain disabled in this phase.
/// </summary>
public sealed class ConnectorWorker(
    ILogger<ConnectorWorker> logger,
    IConnectorStorage storage) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var settings = storage.LoadSettings();
        logger.LogInformation(
            "Tenvik RouterOS Connector started with settings schema {SchemaVersion}; router concurrency limit {ConcurrencyLimit}.",
            settings.SchemaVersion,
            settings.MaxConcurrentRouters);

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
