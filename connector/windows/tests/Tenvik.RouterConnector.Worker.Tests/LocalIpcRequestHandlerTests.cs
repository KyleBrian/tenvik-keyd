using System.Text.Json;
using Tenvik.RouterConnector.Worker.Configuration;
using Tenvik.RouterConnector.Worker.Ipc;
using Tenvik.RouterConnector.Worker.Storage;
using Xunit;

namespace Tenvik.RouterConnector.Worker.Tests;

public sealed class LocalIpcRequestHandlerTests
{
    [Fact]
    public void Runtime_status_returns_only_non_secret_service_state()
    {
        var handler = new LocalIpcRequestHandler(new FakeStorage());
        var request = new LocalIpcRequest
        {
            ProtocolVersion = LocalIpcProtocol.CurrentVersion,
            RequestId = Guid.NewGuid(),
            Operation = "runtime.getStatus",
            Payload = JsonDocument.Parse("{}").RootElement.Clone()
        };

        LocalIpcResponse response = handler.Handle(request);

        Assert.True(response.Ok);
        Assert.Equal(request.RequestId, response.RequestId);
        Assert.Equal("running", response.Data.GetProperty("state").GetString());
        Assert.Equal(2, response.Data.GetProperty("routerCount").GetInt32());
        Assert.True(response.Data.GetProperty("managementEnrolled").GetBoolean());
        Assert.False(response.Data.TryGetProperty("token", out _));
        Assert.False(response.Data.TryGetProperty("password", out _));
    }

    [Theory]
    [InlineData("setup.begin")]
    [InlineData("network.discover")]
    [InlineData("network.discoveryStatus")]
    [InlineData("router.validateCredentials")]
    [InlineData("router.saveConnection")]
    [InlineData("cloud.enroll")]
    [InlineData("setup.verify")]
    [InlineData("setup.cancel")]
    public void Every_unimplemented_setup_operation_fails_closed(string operation)
    {
        var handler = new LocalIpcRequestHandler(new FakeStorage());
        var request = new LocalIpcRequest
        {
            ProtocolVersion = LocalIpcProtocol.CurrentVersion,
            RequestId = Guid.NewGuid(),
            Operation = operation,
            Payload = JsonDocument.Parse("{}").RootElement.Clone()
        };

        LocalIpcResponse response = handler.Handle(request);

        Assert.False(response.Ok);
        Assert.Equal("operation_not_available", response.ErrorCode);
        Assert.Equal(request.RequestId, response.RequestId);
    }

    private sealed class FakeStorage : IConnectorStorage
    {
        public ConnectorSettings LoadSettings() => new();
        public string? LoadCloudConnectorSecret() => "test-only-secret";
        public IReadOnlyList<RouterCredential> LoadRouterCredentials() =>
        [
            new RouterCredential { RouterId = Guid.NewGuid() },
            new RouterCredential { RouterId = Guid.NewGuid() }
        ];
    }
}
