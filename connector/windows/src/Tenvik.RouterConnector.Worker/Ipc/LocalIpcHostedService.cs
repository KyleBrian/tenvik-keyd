using System.IO.Pipes;
using System.Security.AccessControl;
using System.Security.Principal;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Tenvik.RouterConnector.Worker.Storage;

namespace Tenvik.RouterConnector.Worker.Ipc;

/// <summary>
/// Local-only service endpoint for the Tenvik desktop main process. The first
/// transport release exposes read-only runtime status; setup mutations remain
/// closed until their scoped grant and credential-handling flows are complete.
/// </summary>
public sealed class LocalIpcHostedService(
    ILogger<LocalIpcHostedService> logger,
    IConnectorStorage storage) : BackgroundService
{
    public const string PipeName = "tenvik-site-runtime-v1";
    private const int ConnectionTimeoutSeconds = 10;

    private readonly LocalIpcRequestHandler _handler = new(storage);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!OperatingSystem.IsWindows())
        {
            logger.LogWarning("Local site-runtime IPC is available only on Windows.");
            return;
        }

        logger.LogInformation("Tenvik local site-runtime IPC listener starting.");

        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await using var pipe = CreateServer();
                await pipe.WaitForConnectionAsync(stoppingToken);
                await HandleConnectionAsync(pipe, stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception error)
            {
                logger.LogWarning("Local IPC connection failed ({FailureType}).", error.GetType().Name);
                await Task.Delay(TimeSpan.FromSeconds(1), stoppingToken);
            }
        }

        logger.LogInformation("Tenvik local site-runtime IPC listener stopped.");
    }

    private static NamedPipeServerStream CreateServer()
    {
        var localServiceSid = new SecurityIdentifier(WellKnownSidType.LocalServiceSid, null);
        var systemSid = new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null);
        var interactiveSid = new SecurityIdentifier(WellKnownSidType.InteractiveSid, null);

        var security = new PipeSecurity();
        security.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);
        security.SetOwner(localServiceSid);
        security.AddAccessRule(new PipeAccessRule(
            localServiceSid, PipeAccessRights.FullControl, AccessControlType.Allow));
        security.AddAccessRule(new PipeAccessRule(
            systemSid, PipeAccessRights.FullControl, AccessControlType.Allow));
        security.AddAccessRule(new PipeAccessRule(
            interactiveSid, PipeAccessRights.ReadWrite, AccessControlType.Allow));

        return NamedPipeServerStreamAcl.Create(
            PipeName,
            PipeDirection.InOut,
            maxNumberOfServerInstances: 1,
            PipeTransmissionMode.Byte,
            PipeOptions.Asynchronous | PipeOptions.WriteThrough | PipeOptions.FirstPipeInstance,
            inBufferSize: LocalIpcProtocol.MaximumRequestBytes,
            outBufferSize: LocalIpcProtocol.MaximumResponseBytes,
            security,
            HandleInheritability.None,
            PipeAccessRights.ChangePermissions);
    }

    private async Task HandleConnectionAsync(
        NamedPipeServerStream pipe,
        CancellationToken stoppingToken)
    {
        try
        {
            AuthorizeInteractiveClient(pipe);
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
            timeout.CancelAfter(TimeSpan.FromSeconds(ConnectionTimeoutSeconds));

            byte[]? frame = await LocalIpcProtocol.ReadFrameAsync(pipe, timeout.Token);
            if (frame is null) return;

            LocalIpcResponse response;
            try
            {
                var request = LocalIpcProtocol.ParseRequest(frame);
                response = _handler.Handle(request);
            }
            catch (LocalIpcProtocolException error)
            {
                response = new LocalIpcResponse
                {
                    RequestId = Guid.NewGuid(),
                    Ok = false,
                    ErrorCode = error.ErrorCode,
                    Data = System.Text.Json.JsonDocument.Parse("{}").RootElement.Clone()
                };
            }

            byte[] payload = LocalIpcProtocol.SerializeResponse(response);
            await LocalIpcProtocol.WriteFrameAsync(pipe, payload, timeout.Token);
        }
        catch (UnauthorizedAccessException)
        {
            logger.LogWarning("Rejected a local IPC client that did not have an interactive Windows identity.");
        }
        catch (OperationCanceledException) when (!stoppingToken.IsCancellationRequested)
        {
            logger.LogWarning("Local IPC request exceeded its time limit.");
        }
        catch (IOException error)
        {
            logger.LogWarning("Local IPC stream ended unexpectedly ({FailureType}).", error.GetType().Name);
        }
    }

    private static void AuthorizeInteractiveClient(NamedPipeServerStream pipe)
    {
        bool authorized = false;
        pipe.RunAsClient(() =>
        {
            using WindowsIdentity? identity = WindowsIdentity.GetCurrent(TokenAccessLevels.Query);
            if (identity?.User is null || !identity.IsAuthenticated || identity.IsSystem ||
                identity.User.IsWellKnown(WellKnownSidType.AnonymousSid))
                return;

            var interactiveSid = new SecurityIdentifier(WellKnownSidType.InteractiveSid, null);
            authorized = identity.Groups?
                .OfType<SecurityIdentifier>()
                .Any(group => group.Equals(interactiveSid)) == true;
        });

        if (!authorized)
            throw new UnauthorizedAccessException("Local IPC requires an authenticated interactive Windows user.");
    }
}
