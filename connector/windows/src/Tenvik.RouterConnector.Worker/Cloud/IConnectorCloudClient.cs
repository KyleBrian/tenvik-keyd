using System.Text.Json;

namespace Tenvik.RouterConnector.Worker.Cloud;

public enum HeartbeatResult
{
    Success,
    Unauthorized,
    TransientFailure,
    PermanentFailure
}

public enum ResultSubmissionResult
{
    Success,
    Unauthorized,
    TransientFailure,
    LeaseRejected,
    PermanentFailure
}

public sealed record ConnectorOperationEnvelope(
    int ProtocolVersion,
    Guid OperationId,
    Guid LeaseId,
    string LeaseToken,
    long FencingGeneration,
    Guid RouterId,
    string Operation,
    DateTimeOffset IssuedAt,
    DateTimeOffset ExpiresAt,
    JsonElement Input);

public sealed record ConnectorPollResult(
    HeartbeatResult Status,
    ConnectorOperationEnvelope? Operation,
    int PollAfterSeconds);

public interface IConnectorCloudClient
{
    Task<HeartbeatResult> SendHeartbeatAsync(
        string cloudBaseUrl,
        string token,
        string version,
        CancellationToken cancellationToken);

    Task<ConnectorPollResult> PollOperationAsync(
        string cloudBaseUrl,
        string token,
        CancellationToken cancellationToken);

    Task<ResultSubmissionResult> SubmitOperationResultAsync(
        string cloudBaseUrl,
        string token,
        Guid operationId,
        object result,
        CancellationToken cancellationToken);
}
