using System.Buffers.Binary;
using System.Net;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Tenvik.RouterConnector.Worker.Ipc;

/// <summary>
/// Versioned, bounded local protocol shared by the Windows service and the
/// privileged Electron main-process broker. It deliberately has no generic
/// command, path, process, or RouterOS command operation.
/// </summary>
public static class LocalIpcProtocol
{
    public const int CurrentVersion = 1;
    public const int MaximumRequestBytes = 64 * 1024;
    public const int MaximumResponseBytes = 64 * 1024;

    private static readonly HashSet<string> Operations = new(StringComparer.Ordinal)
    {
        "runtime.getStatus",
        "setup.begin",
        "network.discover",
        "network.discoveryStatus",
        "router.validateCredentials",
        "router.saveConnection",
        "cloud.enroll",
        "setup.verify",
        "setup.cancel"
    };

    private static readonly JsonSerializerOptions StrictJson = new()
    {
        PropertyNameCaseInsensitive = false,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        MaxDepth = 8
    };

    public static LocalIpcRequest ParseRequest(ReadOnlySpan<byte> utf8Json)
    {
        if (utf8Json.Length is 0 or > MaximumRequestBytes)
            throw new LocalIpcProtocolException("request_size_invalid");

        LocalIpcRequest request;
        try
        {
            request = JsonSerializer.Deserialize<LocalIpcRequest>(utf8Json, StrictJson)
                ?? throw new LocalIpcProtocolException("request_invalid");
        }
        catch (JsonException)
        {
            throw new LocalIpcProtocolException("request_invalid");
        }

        ValidateRequest(request);
        return request;
    }

    public static void ValidateRequest(LocalIpcRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);

        if (request.ProtocolVersion != CurrentVersion)
            throw new LocalIpcProtocolException("protocol_version_unsupported");

        if (request.RequestId == Guid.Empty)
            throw new LocalIpcProtocolException("request_id_invalid");

        if (string.IsNullOrWhiteSpace(request.Operation) || !Operations.Contains(request.Operation))
            throw new LocalIpcProtocolException("operation_not_allowed");

        if (request.Payload.ValueKind != JsonValueKind.Object)
            throw new LocalIpcProtocolException("payload_invalid");

        try
        {
            switch (request.Operation)
            {
                case "runtime.getStatus":
                    _ = request.Payload.Deserialize<EmptyPayload>(StrictJson)
                        ?? throw new LocalIpcProtocolException("payload_invalid");
                    break;
                case "setup.begin":
                    ValidateSetupBegin(request.Payload);
                    break;
                case "setup.verify":
                    ValidateSetupVerify(request.Payload);
                    break;
                case "setup.cancel":
                    ValidateOperationId(request.Payload);
                    break;
                case "network.discover":
                    ValidateNetworkDiscover(request.Payload);
                    break;
                case "network.discoveryStatus":
                    ValidateOperationId(request.Payload);
                    break;
                case "router.validateCredentials":
                case "router.saveConnection":
                    ValidateRouterCredentials(request.Payload);
                    break;
                case "cloud.enroll":
                    ValidateCloudEnrollment(request.Payload);
                    break;
            }
        }
        catch (JsonException)
        {
            throw new LocalIpcProtocolException("payload_invalid");
        }
    }

    public static byte[] SerializeResponse(LocalIpcResponse response)
    {
        ArgumentNullException.ThrowIfNull(response);
        if (response.ProtocolVersion != CurrentVersion || response.RequestId == Guid.Empty)
            throw new LocalIpcProtocolException("response_invalid");

        byte[] bytes = JsonSerializer.SerializeToUtf8Bytes(response, StrictJson);
        if (bytes.Length is 0 or > MaximumResponseBytes)
            throw new LocalIpcProtocolException("response_size_invalid");
        return bytes;
    }

    /// <summary>Reads one little-endian length-prefixed message without unbounded allocation.</summary>
    public static async Task<byte[]?> ReadFrameAsync(Stream stream, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(stream);
        byte[] header = new byte[sizeof(int)];
        int headerBytes = 0;
        while (headerBytes < header.Length)
        {
            int read = await stream.ReadAsync(header.AsMemory(headerBytes), cancellationToken);
            if (read == 0)
            {
                if (headerBytes == 0) return null;
                throw new EndOfStreamException("Local IPC frame header was truncated.");
            }
            headerBytes += read;
        }

        int length = BinaryPrimitives.ReadInt32LittleEndian(header);
        if (length is < 1 or > MaximumRequestBytes)
            throw new LocalIpcProtocolException("request_size_invalid");

        byte[] payload = new byte[length];
        await stream.ReadExactlyAsync(payload, cancellationToken);
        return payload;
    }

    /// <summary>Writes one bounded little-endian length-prefixed response.</summary>
    public static async Task WriteFrameAsync(Stream stream, ReadOnlyMemory<byte> payload, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(stream);
        if (payload.Length is < 1 or > MaximumResponseBytes)
            throw new LocalIpcProtocolException("response_size_invalid");

        byte[] header = new byte[sizeof(int)];
        BinaryPrimitives.WriteInt32LittleEndian(header, payload.Length);
        await stream.WriteAsync(header, cancellationToken);
        await stream.WriteAsync(payload, cancellationToken);
        await stream.FlushAsync(cancellationToken);
    }

    private static void ValidateNetworkDiscover(JsonElement payload)
    {
        var value = payload.Deserialize<NetworkDiscoverPayload>(StrictJson)
            ?? throw new LocalIpcProtocolException("payload_invalid");
        if (value.OperationId == Guid.Empty || value.Cidrs is null ||
            value.Cidrs.Count is < 1 or > 8 ||
            value.Cidrs.Any(cidr => !IsApprovedPrivateIpv4Cidr(cidr)))
            throw new LocalIpcProtocolException("payload_invalid");
    }

    private static void ValidateSetupBegin(JsonElement payload)
    {
        var value = payload.Deserialize<SetupBeginPayload>(StrictJson)
            ?? throw new LocalIpcProtocolException("payload_invalid");
        if (value.OperationId == Guid.Empty || value.SiteId == Guid.Empty)
            throw new LocalIpcProtocolException("payload_invalid");
    }

    private static void ValidateSetupVerify(JsonElement payload)
    {
        var value = payload.Deserialize<SetupVerifyPayload>(StrictJson)
            ?? throw new LocalIpcProtocolException("payload_invalid");
        if (value.OperationId == Guid.Empty || value.SiteId == Guid.Empty || value.RouterId == Guid.Empty)
            throw new LocalIpcProtocolException("payload_invalid");
    }

    private static bool IsApprovedPrivateIpv4Cidr(string cidr)
    {
        if (string.IsNullOrWhiteSpace(cidr) || cidr.Length > 18)
            return false;

        string[] parts = cidr.Split('/');
        if (parts.Length != 2 || !IPAddress.TryParse(parts[0], out var address) ||
            address.AddressFamily != System.Net.Sockets.AddressFamily.InterNetwork ||
            !int.TryParse(parts[1], out int prefix) || prefix is < 8 or > 30)
            return false;

        byte[] bytes = address.GetAddressBytes();
        bool privateAddress =
            bytes[0] == 10 ||
            (bytes[0] == 172 && bytes[1] is >= 16 and <= 31) ||
            (bytes[0] == 192 && bytes[1] == 168);

        if (!privateAddress)
            return false;

        uint mask = prefix == 0 ? 0 : uint.MaxValue << (32 - prefix);
        uint network = ((uint)bytes[0] << 24) | ((uint)bytes[1] << 16) | ((uint)bytes[2] << 8) | bytes[3];
        uint hostMask = ~mask;
        return (network & hostMask) == 0;
    }

    private static void ValidateOperationId(JsonElement payload)
    {
        var value = payload.Deserialize<OperationIdPayload>(StrictJson)
            ?? throw new LocalIpcProtocolException("payload_invalid");
        if (value.OperationId == Guid.Empty)
            throw new LocalIpcProtocolException("payload_invalid");
    }

    private static void ValidateRouterCredentials(JsonElement payload)
    {
        var value = payload.Deserialize<RouterCredentialsPayload>(StrictJson)
            ?? throw new LocalIpcProtocolException("payload_invalid");
        if (value.OperationId == Guid.Empty || value.RouterId == Guid.Empty ||
            string.IsNullOrWhiteSpace(value.Host) || value.Host.Length > 253 ||
            value.Port is < 1 or > 65535 ||
            string.IsNullOrWhiteSpace(value.Username) || value.Username.Length > 128 ||
            string.IsNullOrEmpty(value.Password) || value.Password.Length > 512)
            throw new LocalIpcProtocolException("payload_invalid");
    }

    private static void ValidateCloudEnrollment(JsonElement payload)
    {
        var value = payload.Deserialize<CloudEnrollmentPayload>(StrictJson)
            ?? throw new LocalIpcProtocolException("payload_invalid");
        if (value.OperationId == Guid.Empty ||
            string.IsNullOrWhiteSpace(value.EncryptedGrant) ||
            value.EncryptedGrant.Length > 16 * 1024)
            throw new LocalIpcProtocolException("payload_invalid");
    }

}

public sealed record LocalIpcRequest
{
    public int ProtocolVersion { get; init; }
    public Guid RequestId { get; init; }
    public string Operation { get; init; } = string.Empty;
    public JsonElement Payload { get; init; }
}

public sealed record LocalIpcResponse
{
    public int ProtocolVersion { get; init; } = LocalIpcProtocol.CurrentVersion;
    public Guid RequestId { get; init; }
    public bool Ok { get; init; }
    public string? ErrorCode { get; init; }
    public JsonElement Data { get; init; }
}

public sealed record EmptyPayload;

public sealed record OperationIdPayload(Guid OperationId);

public sealed record SetupBeginPayload(Guid OperationId, Guid SiteId);

public sealed record SetupVerifyPayload(Guid OperationId, Guid SiteId, Guid RouterId);

public sealed record NetworkDiscoverPayload(Guid OperationId, IReadOnlyList<string> Cidrs);

/// <summary>
/// Passwords exist only in the request buffer and service process. Implementations
/// must never echo or log this DTO and must discard the request after handling.
/// </summary>
public sealed record RouterCredentialsPayload(
    Guid OperationId,
    Guid RouterId,
    string Host,
    int Port,
    string Username,
    string Password);

/// <summary>Only an encrypted, short-lived cloud grant may cross this boundary.</summary>
public sealed record CloudEnrollmentPayload(Guid OperationId, string EncryptedGrant);

public sealed class LocalIpcProtocolException(string errorCode) : Exception(errorCode)
{
    public string ErrorCode { get; } = errorCode;
}
