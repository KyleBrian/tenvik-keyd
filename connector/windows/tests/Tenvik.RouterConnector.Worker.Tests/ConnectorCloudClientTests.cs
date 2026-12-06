using System.Net;
using System.Text.Json;
using Tenvik.RouterConnector.Worker.Cloud;
using Xunit;

namespace Tenvik.RouterConnector.Worker.Tests;

public sealed class ConnectorCloudClientTests
{
    [Fact]
    public async Task Heartbeat_uses_bearer_auth_and_accepts_existing_api_response()
    {
        var handler = new RecordingHandler(_ => new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent(JsonSerializer.Serialize(new
            {
                operation = new
                {
                    protocolVersion = 1,
                    operationId,
                    leaseId,
                    leaseToken = new string('a', 43),
                    fencingGeneration = 1,
                    routerId,
                    operation = "router.system.identity.read",
                    issuedAt = "2026-12-05T10:00:00.000Z",
                    expiresAt = "2026-12-05T10:00:20.000Z"
                },
                serverTime = "2026-12-05T10:00:00.000Z",
                pollAfterSeconds = 1
            }))
        });
        using var http = new HttpClient(handler);
        var client = new ConnectorCloudClient(http);

        var result = await client.SendHeartbeatAsync(
            "https://tenvik-keyd.vercel.app", "tnv_conn_test-token", "1.0.0", CancellationToken.None);

        Assert.Equal(HeartbeatResult.Success, result);
        Assert.Equal(HttpMethod.Post, handler.Request!.Method);
        Assert.Equal("https://tenvik-keyd.vercel.app/api/network/connectors/heartbeat", handler.Request.RequestUri!.ToString());
        Assert.Equal("Bearer", handler.Request.Headers.Authorization!.Scheme);
        Assert.Equal("tnv_conn_test-token", handler.Request.Headers.Authorization.Parameter);
    }

    [Fact]
    public async Task Heartbeat_treats_revoked_credentials_as_unauthorized()
    {
        var handler = new RecordingHandler(_ => new HttpResponseMessage(HttpStatusCode.Unauthorized));
        using var http = new HttpClient(handler);
        var client = new ConnectorCloudClient(http);

        var result = await client.SendHeartbeatAsync(
            "https://tenvik-keyd.vercel.app", "tnv_conn_test-token", "1.0.0", CancellationToken.None);

        Assert.Equal(HeartbeatResult.Unauthorized, result);
    }

    [Fact]
    public async Task Heartbeat_rejects_non_https_cloud_urls()
    {
        using var http = new HttpClient(new RecordingHandler(_ => new HttpResponseMessage(HttpStatusCode.OK)));
        var client = new ConnectorCloudClient(http);

        var result = await client.SendHeartbeatAsync(
            "http://example.test", "token", "1.0.0", CancellationToken.None);

        Assert.Equal(HeartbeatResult.PermanentFailure, result);
    }

    [Fact]
    public async Task Poll_claims_only_a_typed_operation_and_uses_bearer_auth()
    {
        const string operationId = "a8b4c0d1-6e72-4a5c-9a17-4b6c9f8e1234";
        const string leaseId = "b8b4c0d1-6e72-4a5c-9a17-4b6c9f8e1234";
        const string routerId = "c8b4c0d1-6e72-4a5c-9a17-4b6c9f8e1234";
        var handler = new RecordingHandler(_ => new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent(
                $"""{"operation":{"protocolVersion":1,"operationId":"{{operationId}}","leaseId":"{{leaseId}}","leaseToken":"{{new string('a', 43)}}","fencingGeneration":1,"routerId":"{{routerId}}","operation":"router.system.identity.read","issuedAt":"2026-12-05T10:00:00.000Z","expiresAt":"2026-12-05T10:00:20.000Z"},"serverTime":"2026-12-05T10:00:00.000Z","pollAfterSeconds":1}""")
        });
        using var http = new HttpClient(handler);
        var client = new ConnectorCloudClient(http);

        var result = await client.PollOperationAsync(
            "https://tenvik-keyd.vercel.app", "tnv_conn_test-token", CancellationToken.None);

        Assert.Equal(HeartbeatResult.Success, result.Status);
        Assert.Equal(Guid.Parse(operationId), result.Operation!.OperationId);
        Assert.Equal("router.system.identity.read", result.Operation.Operation);
        Assert.Equal(1, result.PollAfterSeconds);
        Assert.Equal("Bearer", handler.Request!.Headers.Authorization!.Scheme);
        Assert.Equal("https://tenvik-keyd.vercel.app/api/network/connectors/poll", handler.Request.RequestUri!.ToString());
    }

    [Fact]
    public async Task Poll_rejects_non_https_cloud_urls()
    {
        using var http = new HttpClient(new RecordingHandler(_ => new HttpResponseMessage(HttpStatusCode.OK)));
        var client = new ConnectorCloudClient(http);

        var result = await client.PollOperationAsync("http://example.test", "token", CancellationToken.None);

        Assert.Equal(HeartbeatResult.PermanentFailure, result.Status);
    }

    [Fact]
    public async Task Result_submission_uses_the_operation_route_and_bearer_auth()
    {
        var handler = new RecordingHandler(_ => new HttpResponseMessage(HttpStatusCode.OK));
        using var http = new HttpClient(handler);
        var client = new ConnectorCloudClient(http);
        var operationId = Guid.Parse("a8b4c0d1-6e72-4a5c-9a17-4b6c9f8e1234");

        var result = await client.SubmitOperationResultAsync(
            "https://tenvik-keyd.vercel.app", "tnv_conn_test-token", operationId,
            new { ok = false, error = "router_not_bound" }, CancellationToken.None);

        Assert.Equal(ResultSubmissionResult.Success, result);
        Assert.Equal(HttpMethod.Post, handler.Request!.Method);
        Assert.Equal($"https://tenvik-keyd.vercel.app/api/network/connectors/operations/{operationId:D}/result",
            handler.Request.RequestUri!.ToString());
        Assert.Equal("Bearer", handler.Request.Headers.Authorization!.Scheme);
    }

    private sealed class RecordingHandler(Func<HttpRequestMessage, HttpResponseMessage> respond) : HttpMessageHandler
    {
        public HttpRequestMessage? Request { get; private set; }

        protected override Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Request = request;
            return Task.FromResult(respond(request));
        }
    }
}
