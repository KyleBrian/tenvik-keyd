using System.Buffers.Binary;
using System.Text;
using System.Text.Json;
using Tenvik.RouterConnector.Worker.Ipc;
using Xunit;

namespace Tenvik.RouterConnector.Worker.Tests;

public sealed class LocalIpcProtocolTests
{
    private static readonly Guid RequestId = Guid.NewGuid();

    [Fact]
    public void Accepts_a_versioned_status_request()
    {
        var request = LocalIpcProtocol.ParseRequest(Encoding.UTF8.GetBytes($$$"""
            {"protocolVersion":1,"requestId":"{{{RequestId}}}","operation":"runtime.getStatus","payload":{}}
            """));

        Assert.Equal(RequestId, request.RequestId);
        Assert.Equal("runtime.getStatus", request.Operation);
    }

    [Theory]
    [InlineData("process.start")]
    [InlineData("router.command")]
    [InlineData("filesystem.read")]
    [InlineData("")]
    public void Rejects_operations_outside_the_fixed_allowlist(string operation)
    {
        var json = $$$"""{"protocolVersion":1,"requestId":"{{{RequestId}}}","operation":"{{{operation}}}","payload":{}}""";

        var error = Assert.Throws<LocalIpcProtocolException>(() =>
            LocalIpcProtocol.ParseRequest(Encoding.UTF8.GetBytes(json)));

        Assert.Equal("operation_not_allowed", error.ErrorCode);
    }

    [Fact]
    public void Rejects_unsupported_protocol_versions()
    {
        const string json = """{"protocolVersion":2,"requestId":"11111111-1111-1111-1111-111111111111","operation":"runtime.getStatus","payload":{}}""";

        var error = Assert.Throws<LocalIpcProtocolException>(() =>
            LocalIpcProtocol.ParseRequest(Encoding.UTF8.GetBytes(json)));

        Assert.Equal("protocol_version_unsupported", error.ErrorCode);
    }

    [Fact]
    public void Rejects_empty_request_ids()
    {
        const string json = """{"protocolVersion":1,"requestId":"00000000-0000-0000-0000-000000000000","operation":"runtime.getStatus","payload":{}}""";

        var error = Assert.Throws<LocalIpcProtocolException>(() =>
            LocalIpcProtocol.ParseRequest(Encoding.UTF8.GetBytes(json)));

        Assert.Equal("request_id_invalid", error.ErrorCode);
    }

    [Fact]
    public void Rejects_unknown_envelope_properties()
    {
        var json = $$$"""{"protocolVersion":1,"requestId":"{{{RequestId}}}","operation":"runtime.getStatus","payload":{},"command":"whoami"}""";

        var error = Assert.Throws<LocalIpcProtocolException>(() =>
            LocalIpcProtocol.ParseRequest(Encoding.UTF8.GetBytes(json)));

        Assert.Equal("request_invalid", error.ErrorCode);
    }

    [Fact]
    public void Rejects_requests_over_the_size_limit()
    {
        var bytes = Encoding.UTF8.GetBytes(new string(' ', LocalIpcProtocol.MaximumRequestBytes + 1));

        var error = Assert.Throws<LocalIpcProtocolException>(() =>
            LocalIpcProtocol.ParseRequest(bytes));

        Assert.Equal("request_size_invalid", error.ErrorCode);
    }

    [Fact]
    public void Rejects_unknown_properties_inside_operation_payloads()
    {
        var json = $$$"""{"protocolVersion":1,"requestId":"{{{RequestId}}}","operation":"network.discoveryStatus","payload":{"operationId":"{{{Guid.NewGuid()}}}","path":"C:\\secret"}}""";

        var error = Assert.Throws<LocalIpcProtocolException>(() =>
            LocalIpcProtocol.ParseRequest(Encoding.UTF8.GetBytes(json)));

        Assert.Equal("payload_invalid", error.ErrorCode);
    }

    [Fact]
    public void Rejects_router_credentials_with_an_invalid_port()
    {
        var json = "{\"protocolVersion\":1,\"requestId\":\"" + RequestId +
            "\",\"operation\":\"router.validateCredentials\",\"payload\":{\"operationId\":\"" + Guid.NewGuid() +
            "\",\"routerId\":\"" + Guid.NewGuid() +
            "\",\"host\":\"192.168.88.1\",\"port\":70000,\"username\":\"admin\",\"password\":\"\"}}";

        var error = Assert.Throws<LocalIpcProtocolException>(() =>
            LocalIpcProtocol.ParseRequest(Encoding.UTF8.GetBytes(json)));

        Assert.Equal("payload_invalid", error.ErrorCode);
    }

    [Fact]
    public void Accepts_router_credentials_with_an_empty_password()
    {
        var json = "{\"protocolVersion\":1,\"requestId\":\"" + RequestId +
            "\",\"operation\":\"router.validateCredentials\",\"payload\":{\"operationId\":\"" + Guid.NewGuid() +
            "\",\"routerId\":\"" + Guid.NewGuid() +
            "\",\"host\":\"192.168.88.1\",\"port\":8728,\"username\":\"admin\",\"password\":\"\"}}";

        var request = LocalIpcProtocol.ParseRequest(Encoding.UTF8.GetBytes(json));

        Assert.Equal("router.validateCredentials", request.Operation);
    }

    [Fact]
    public void Rejects_cloud_enrollment_without_an_encrypted_grant()
    {
        var json = $$$"""{"protocolVersion":1,"requestId":"{{{RequestId}}}","operation":"cloud.enroll","payload":{"operationId":"{{{Guid.NewGuid()}}}","encryptedGrant":" "}}""";

        var error = Assert.Throws<LocalIpcProtocolException>(() =>
            LocalIpcProtocol.ParseRequest(Encoding.UTF8.GetBytes(json)));

        Assert.Equal("payload_invalid", error.ErrorCode);
    }

    [Fact]
    public void Requires_setup_begin_to_be_bound_to_an_operation_and_site()
    {
        var json = $$$"""{"protocolVersion":1,"requestId":"{{{RequestId}}}","operation":"setup.begin","payload":{}}""";

        var error = Assert.Throws<LocalIpcProtocolException>(() =>
            LocalIpcProtocol.ParseRequest(Encoding.UTF8.GetBytes(json)));

        Assert.Equal("payload_invalid", error.ErrorCode);
    }

    [Fact]
    public void Accepts_private_aligned_ipv4_discovery_ranges()
    {
        var json = $$$"""{"protocolVersion":1,"requestId":"{{{RequestId}}}","operation":"network.discover","payload":{"operationId":"{{{Guid.NewGuid()}}}","cidrs":["192.168.88.0/24","10.20.0.0/16"]}}""";

        var request = LocalIpcProtocol.ParseRequest(Encoding.UTF8.GetBytes(json));

        Assert.Equal("network.discover", request.Operation);
    }

    [Theory]
    [InlineData("8.8.8.0/24")]
    [InlineData("192.168.88.1/24")]
    [InlineData("172.32.0.0/16")]
    [InlineData("192.168.88.0/31")]
    public void Rejects_public_or_misaligned_discovery_ranges(string cidr)
    {
        var json = $$$"""{"protocolVersion":1,"requestId":"{{{RequestId}}}","operation":"network.discover","payload":{"operationId":"{{{Guid.NewGuid()}}}","cidrs":["{{{cidr}}}"]}}""";

        var error = Assert.Throws<LocalIpcProtocolException>(() =>
            LocalIpcProtocol.ParseRequest(Encoding.UTF8.GetBytes(json)));

        Assert.Equal("payload_invalid", error.ErrorCode);
    }

    [Fact]
    public async Task Frames_are_length_prefixed_and_round_trip_exactly()
    {
        byte[] payload = Encoding.UTF8.GetBytes("""{"ok":true}""");
        await using var stream = new MemoryStream();

        await LocalIpcProtocol.WriteFrameAsync(stream, payload, CancellationToken.None);
        stream.Position = 0;
        byte[]? result = await LocalIpcProtocol.ReadFrameAsync(stream, CancellationToken.None);

        Assert.Equal(payload, result);
    }

    [Fact]
    public async Task Rejects_oversized_frame_before_allocating_payload()
    {
        byte[] header = new byte[sizeof(int)];
        BinaryPrimitives.WriteInt32LittleEndian(header, LocalIpcProtocol.MaximumRequestBytes + 1);
        await using var stream = new MemoryStream(header);

        var error = await Assert.ThrowsAsync<LocalIpcProtocolException>(async () =>
            await LocalIpcProtocol.ReadFrameAsync(stream, CancellationToken.None));

        Assert.Equal("request_size_invalid", error.ErrorCode);
    }

    [Fact]
    public async Task Rejects_truncated_frame_payload()
    {
        byte[] header = new byte[sizeof(int)];
        BinaryPrimitives.WriteInt32LittleEndian(header, 8);
        await using var stream = new MemoryStream(header.Concat(new byte[] { 1, 2 }).ToArray());

        await Assert.ThrowsAsync<EndOfStreamException>(async () =>
            await LocalIpcProtocol.ReadFrameAsync(stream, CancellationToken.None));
    }

    [Fact]
    public void Response_serialization_preserves_request_correlation()
    {
        var response = new LocalIpcResponse
        {
            RequestId = RequestId,
            Ok = false,
            ErrorCode = "router_unavailable",
            Data = JsonDocument.Parse("{}").RootElement
        };

        using var parsed = JsonDocument.Parse(LocalIpcProtocol.SerializeResponse(response));

        Assert.Equal(RequestId, parsed.RootElement.GetProperty("requestId").GetGuid());
        Assert.Equal("router_unavailable", parsed.RootElement.GetProperty("errorCode").GetString());
    }
}
