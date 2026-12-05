namespace Tenvik.RouterConnector.Worker.Cloud;

public enum HeartbeatResult
{
    Success,
    Unauthorized,
    TransientFailure,
    PermanentFailure
}

public interface IConnectorCloudClient
{
    Task<HeartbeatResult> SendHeartbeatAsync(
        string cloudBaseUrl,
        string token,
        string version,
        CancellationToken cancellationToken);
}
