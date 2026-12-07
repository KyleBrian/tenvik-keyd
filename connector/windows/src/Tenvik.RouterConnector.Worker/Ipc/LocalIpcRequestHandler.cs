using System.Text.Json;
using Tenvik.RouterConnector.Worker.Storage;

namespace Tenvik.RouterConnector.Worker.Ipc;

/// <summary>
/// Dispatches only explicitly implemented local operations. The protocol's
/// broader setup operations remain unavailable until their individual security
/// and lifecycle handlers are implemented; they never fall through to a shell
/// or arbitrary RouterOS command.
/// </summary>
public sealed class LocalIpcRequestHandler(IConnectorStorage storage)
{
    public LocalIpcResponse Handle(LocalIpcRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);
        if (request.Operation != "runtime.getStatus")
            return Failure(request.RequestId, "operation_not_available");

        try
        {
            var settings = storage.LoadSettings();
            int routerCount = storage.LoadRouterCredentials().Count;
            bool managementEnrolled = !string.IsNullOrWhiteSpace(storage.LoadCloudConnectorSecret());

            return new LocalIpcResponse
            {
                RequestId = request.RequestId,
                Ok = true,
                Data = JsonSerializer.SerializeToElement(new
                {
                    state = "running",
                    configured = true,
                    routerCount,
                    managementEnrolled,
                    cloudBaseUrl = settings.CloudBaseUrl,
                    pollIntervalSeconds = settings.PollIntervalSeconds
                })
            };
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or InvalidDataException)
        {
            return Failure(request.RequestId, "runtime_configuration_unavailable");
        }
    }

    private static LocalIpcResponse Failure(Guid requestId, string errorCode) => new()
    {
        RequestId = requestId,
        Ok = false,
        ErrorCode = errorCode,
        Data = JsonDocument.Parse("{}").RootElement.Clone()
    };
}
