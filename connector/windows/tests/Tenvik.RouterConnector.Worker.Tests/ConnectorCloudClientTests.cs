using System.Net;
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
            Content = new StringContent(
                """{"connectorId":"a8b4c0d1-6e72-4a5c-9a17-4b6c9f8e1234","status":"online","serverTime":"2026-12-05T10:00:00.000Z","pollAfterSeconds":5}""")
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
