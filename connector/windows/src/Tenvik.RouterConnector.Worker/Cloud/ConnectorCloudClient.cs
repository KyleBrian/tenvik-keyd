using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;

namespace Tenvik.RouterConnector.Worker.Cloud;

/// <summary>Outbound-only HTTPS client for the existing Tenvik connector heartbeat contract.</summary>
public sealed class ConnectorCloudClient(HttpClient httpClient) : IConnectorCloudClient
{
    public async Task<HeartbeatResult> SendHeartbeatAsync(
        string cloudBaseUrl,
        string token,
        string version,
        CancellationToken cancellationToken)
    {
        if (!Uri.TryCreate(cloudBaseUrl, UriKind.Absolute, out var baseUri) ||
            baseUri.Scheme != Uri.UriSchemeHttps)
            return HeartbeatResult.PermanentFailure;

        var endpoint = new Uri(baseUri, "/api/network/connectors/heartbeat");
        using var request = new HttpRequestMessage(HttpMethod.Post, endpoint);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        request.Content = JsonContent.Create(new { version });

        try
        {
            using var response = await httpClient.SendAsync(
                request, HttpCompletionOption.ResponseHeadersRead, cancellationToken);

            if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
                return HeartbeatResult.Unauthorized;
            if ((int)response.StatusCode == 429 || (int)response.StatusCode >= 500)
                return HeartbeatResult.TransientFailure;
            if (!response.IsSuccessStatusCode)
                return HeartbeatResult.PermanentFailure;

            await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken);
            using var document = await JsonDocument.ParseAsync(stream, cancellationToken: cancellationToken);
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object ||
                !root.TryGetProperty("connectorId", out var connectorId) ||
                connectorId.ValueKind != JsonValueKind.String ||
                !Guid.TryParse(connectorId.GetString(), out _) ||
                !root.TryGetProperty("status", out var status) ||
                status.ValueKind != JsonValueKind.String ||
                status.GetString() != "online" ||
                !root.TryGetProperty("serverTime", out var serverTime) ||
                serverTime.ValueKind != JsonValueKind.String ||
                !DateTimeOffset.TryParse(serverTime.GetString(), out _) ||
                !root.TryGetProperty("pollAfterSeconds", out var pollAfter) ||
                pollAfter.ValueKind != JsonValueKind.Number ||
                !pollAfter.TryGetInt32(out var pollAfterSeconds) ||
                pollAfterSeconds is < 1 or > 300)
                return HeartbeatResult.TransientFailure;

            return HeartbeatResult.Success;
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (HttpRequestException)
        {
            return HeartbeatResult.TransientFailure;
        }
        catch (TaskCanceledException)
        {
            return HeartbeatResult.TransientFailure;
        }
        catch (JsonException)
        {
            return HeartbeatResult.TransientFailure;
        }
    }
}
