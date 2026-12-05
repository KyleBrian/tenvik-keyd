using System.Text.Json;
using System.Text.Json.Serialization;

namespace Tenvik.RouterConnector.Worker.Configuration;

/// <summary>Versioned, non-secret settings for the local connector process.</summary>
public sealed record ConnectorSettings
{
    public int SchemaVersion { get; init; } = 1;
    public int PollIntervalSeconds { get; init; } = 15;
    public int MaxConcurrentRouters { get; init; } = 2;

    public void Validate()
    {
        if (SchemaVersion != 1)
            throw new InvalidDataException($"Unsupported connector settings schema version: {SchemaVersion}.");
        if (PollIntervalSeconds is < 5 or > 60)
            throw new InvalidDataException("PollIntervalSeconds must be between 5 and 60.");
        if (MaxConcurrentRouters is < 1 or > 2)
            throw new InvalidDataException("MaxConcurrentRouters must be between 1 and 2.");
    }

    internal static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        WriteIndented = true
    };
}
