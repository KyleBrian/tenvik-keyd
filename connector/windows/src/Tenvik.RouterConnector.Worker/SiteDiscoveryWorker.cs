using System.Diagnostics;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Tenvik.RouterConnector.Worker.Storage;

namespace Tenvik.RouterConnector.Worker;

/// <summary>
/// Supervises the existing least-privilege discovery agent as a child of the
/// same Tenvik Windows service. The collector keeps its own token and API
/// scope; it is not merged with the RouterOS management identity.
/// </summary>
public sealed class SiteDiscoveryWorker(
    ILogger<SiteDiscoveryWorker> logger,
    ConnectorStorage storage) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        int retrySeconds = 5;
        var settings = storage.LoadSettings();
        while (!stoppingToken.IsCancellationRequested)
        {
            string? token;
            try
            {
                token = storage.LoadCloudCollectorSecret();
            }
            catch (Exception error)
            {
                logger.LogError("Protected discovery identity could not be loaded ({FailureType}).", error.GetType().Name);
                await Task.Delay(TimeSpan.FromSeconds(30), stoppingToken);
                continue;
            }

            if (string.IsNullOrWhiteSpace(token))
            {
                await Task.Delay(TimeSpan.FromSeconds(15), stoppingToken);
                continue;
            }

            string root = AppContext.BaseDirectory;
            string nodePath = Path.Combine(root, "node.exe");
            string agentPath = Path.Combine(root, "collector-agent.mjs");
            if (!File.Exists(nodePath) || !File.Exists(agentPath))
            {
                logger.LogError("Bundled site discovery runtime is incomplete; expected node.exe and collector-agent.mjs beside the service executable.");
                await Task.Delay(TimeSpan.FromSeconds(60), stoppingToken);
                continue;
            }

            using var process = new Process
            {
                StartInfo = new ProcessStartInfo
                {
                    FileName = nodePath,
                    WorkingDirectory = root,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true
                },
                EnableRaisingEvents = true
            };
            process.StartInfo.ArgumentList.Add(agentPath);
            process.StartInfo.Environment["COLLECTOR_TOKEN"] = token;
            process.StartInfo.Environment["COLLECTOR_PLATFORM"] = settings.CloudBaseUrl;
            process.StartInfo.Environment["COLLECTOR_POLL_SECONDS"] = "30";

            try
            {
                if (!process.Start()) throw new InvalidOperationException("The discovery agent process did not start.");
                logger.LogInformation("Tenvik site discovery agent started under the integrated site service.");
                Task stdout = DrainOutputAsync(process.StandardOutput, stoppingToken, false, token);
                Task stderr = DrainOutputAsync(process.StandardError, stoppingToken, true, token);
                await process.WaitForExitAsync(stoppingToken);
                await Task.WhenAll(stdout, stderr);
                logger.LogWarning("Tenvik site discovery agent exited with code {ExitCode}; it will be restarted.", process.ExitCode);
                retrySeconds = 5;
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                try { if (!process.HasExited) process.Kill(entireProcessTree: true); } catch { }
                break;
            }
            catch (Exception error)
            {
                logger.LogWarning("Tenvik site discovery agent failed ({FailureType}); retrying.", error.GetType().Name);
            }

            await Task.Delay(TimeSpan.FromSeconds(retrySeconds), stoppingToken);
            retrySeconds = Math.Min(retrySeconds * 2, 60);
        }
    }

    private async Task DrainOutputAsync(
        StreamReader reader,
        CancellationToken cancellationToken,
        bool isError,
        string collectorToken)
    {
        while (await reader.ReadLineAsync(cancellationToken) is { } line)
        {
            if (string.IsNullOrWhiteSpace(line)) continue;

            // Child-process output is untrusted. Never allow either the exact
            // enrolled credential or token-shaped values to enter service logs.
            string safeLine = line.Replace(collectorToken, "[REDACTED]", StringComparison.Ordinal);
            safeLine = Regex.Replace(safeLine, @"isc_[a-f0-9]{64}", "[REDACTED]", RegexOptions.IgnoreCase);
            safeLine = Regex.Replace(safeLine, @"(?i)(Bearer\s+)[^\s\"'<>]+", "$1[REDACTED]");

            if (isError) logger.LogWarning("Site discovery: {Message}", safeLine);
            else logger.LogDebug("Site discovery: {Message}", safeLine);
        }
    }
}
