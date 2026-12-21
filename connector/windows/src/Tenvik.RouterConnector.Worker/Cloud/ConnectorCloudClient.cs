using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text;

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
    public async Task<ConnectorPollResult> PollOperationAsync(
        string cloudBaseUrl, string token, CancellationToken cancellationToken)
    {
        if (!TryEndpoint(cloudBaseUrl, "/api/network/connectors/poll", out var endpoint))
            return new ConnectorPollResult(HeartbeatResult.PermanentFailure, null, 5);

        using var request = new HttpRequestMessage(HttpMethod.Post, endpoint);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        request.Content = JsonContent.Create(new { });

        try
        {
            using var response = await httpClient.SendAsync(
                request, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
            if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
                return new ConnectorPollResult(HeartbeatResult.Unauthorized, null, 5);
            if ((int)response.StatusCode == 429 || (int)response.StatusCode >= 500)
                return new ConnectorPollResult(HeartbeatResult.TransientFailure, null, 5);
            if (!response.IsSuccessStatusCode)
                return new ConnectorPollResult(HeartbeatResult.PermanentFailure, null, 5);

            string body = await response.Content.ReadAsStringAsync(cancellationToken);
            if (Encoding.UTF8.GetByteCount(body) > 128 * 1024)
                return new ConnectorPollResult(HeartbeatResult.PermanentFailure, null, 5);

            using var document = JsonDocument.Parse(body);
            var root = document.RootElement;
            if (!root.TryGetProperty("pollAfterSeconds", out var pollAfter) ||
                !pollAfter.TryGetInt32(out int delay) || delay is < 1 or > 30 ||
                !root.TryGetProperty("operation", out var operation))
                return new ConnectorPollResult(HeartbeatResult.TransientFailure, null, 5);

            if (operation.ValueKind == JsonValueKind.Null)
                return new ConnectorPollResult(HeartbeatResult.Success, null, delay);

            var envelope = JsonSerializer.Deserialize<ConnectorOperationEnvelope>(
                operation.GetRawText(), new JsonSerializerOptions(JsonSerializerDefaults.Web));
            if (envelope is null ||
                envelope.ProtocolVersion != 1 ||
                envelope.OperationId == Guid.Empty ||
                envelope.LeaseId == Guid.Empty ||
                envelope.RouterId == Guid.Empty ||
                string.IsNullOrWhiteSpace(envelope.LeaseToken) ||
                envelope.LeaseToken.Length is < 32 or > 256 ||
                envelope.FencingGeneration <= 0 ||
                envelope.Operation is not ("router.system.resource.read" or "router.system.identity.read" or "router.pppoe.active.read" or "router.hotspot.active.read" or "router.queue.simple.reconcile" or "router.queue.simple.cleanup-orphans" or "router.access-account.reconcile" or "router.radius.wire" or "router.hotspot.portal.wire" or "router.hotspot.server.setup") ||
                envelope.ExpiresAt <= DateTimeOffset.UtcNow ||
                envelope.ExpiresAt <= envelope.IssuedAt ||
                envelope.ExpiresAt - envelope.IssuedAt > TimeSpan.FromSeconds(30) ||
                envelope.Input.ValueKind is JsonValueKind.Undefined or JsonValueKind.Null)
                return new ConnectorPollResult(HeartbeatResult.PermanentFailure, null, 5);

            return new ConnectorPollResult(HeartbeatResult.Success, envelope, delay);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException)
        {
            return new ConnectorPollResult(HeartbeatResult.TransientFailure, null, 5);
        }
    }

    public async Task<ResultSubmissionResult> SubmitOperationResultAsync(
        string cloudBaseUrl, string token, Guid operationId, object result,
        CancellationToken cancellationToken)
    {
        if (!TryEndpoint(cloudBaseUrl,
            $"/api/network/connectors/operations/{operationId:D}/result", out var endpoint))
            return ResultSubmissionResult.PermanentFailure;

        using var request = new HttpRequestMessage(HttpMethod.Post, endpoint);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        request.Content = JsonContent.Create(result);

        try
        {
            using var response = await httpClient.SendAsync(
                request, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
            if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
                return ResultSubmissionResult.Unauthorized;
            if (response.StatusCode == HttpStatusCode.Conflict)
                return ResultSubmissionResult.LeaseRejected;
            if ((int)response.StatusCode == 429 || (int)response.StatusCode >= 500)
                return ResultSubmissionResult.TransientFailure;
            return response.IsSuccessStatusCode
                ? ResultSubmissionResult.Success
                : ResultSubmissionResult.PermanentFailure;
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
        {
            return ResultSubmissionResult.TransientFailure;
        }
    }

    private static bool TryEndpoint(string cloudBaseUrl, string path, out Uri endpoint)
    {
        endpoint = new Uri("https://invalid.local");
        if (!Uri.TryCreate(cloudBaseUrl, UriKind.Absolute, out var baseUri) ||
            baseUri.Scheme != Uri.UriSchemeHttps ||
            !string.IsNullOrEmpty(baseUri.UserInfo) ||
            !string.IsNullOrEmpty(baseUri.Query) ||
            !string.IsNullOrEmpty(baseUri.Fragment))
            return false;
        endpoint = new Uri(baseUri, path);
        return true;
    }

}
