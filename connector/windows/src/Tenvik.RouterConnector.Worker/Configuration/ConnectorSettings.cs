using System.Text.Json;
using System.Text.Json.Serialization;

namespace Tenvik.RouterConnector.Worker.Configuration;

/// <summary>Versioned, non-secret settings for the local connector process.</summary>
public sealed record ConnectorSettings
{
    public int SchemaVersion { get; init; } = 1;
    public int PollIntervalSeconds { get; init; } = 15;
    public int MaxConcurrentRouters { get; init; } = 2;
    public string CloudBaseUrl { get; init; } = "https://v0-tenvikisup.vercel.app";
    public int HeartbeatIntervalSeconds { get; init; } = 30;

    public void Validate()
    {
        if (SchemaVersion != 1)
            throw new InvalidDataException($"Unsupported connector settings schema version: {SchemaVersion}.");
        if (PollIntervalSeconds is < 5 or > 60)
            throw new InvalidDataException("PollIntervalSeconds must be between 5 and 60.");
        if (MaxConcurrentRouters is < 1 or > 2)
            throw new InvalidDataException("MaxConcurrentRouters must be between 1 and 2.");
        if (!Uri.TryCreate(CloudBaseUrl, UriKind.Absolute, out var cloudUri) ||
            cloudUri.Scheme != Uri.UriSchemeHttps ||
            !string.IsNullOrEmpty(cloudUri.UserInfo) ||
            !string.IsNullOrEmpty(cloudUri.Query) ||
            !string.IsNullOrEmpty(cloudUri.Fragment))
            throw new InvalidDataException("CloudBaseUrl must be an absolute HTTPS URL without credentials, query, or fragment.");
        if (HeartbeatIntervalSeconds is < 15 or > 300)
            throw new InvalidDataException("HeartbeatIntervalSeconds must be between 15 and 300.");
    }

    internal static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        WriteIndented = true
    };
}
