using System.Text.RegularExpressions;

namespace Tenvik.RouterConnector.Worker;

/// <summary>Redacts enrolled and token-shaped credentials from untrusted child-process output.</summary>
public static partial class DiscoveryLogRedactor
{
    public static string Redact(string message, string? collectorToken)
    {
        ArgumentNullException.ThrowIfNull(message);

        string safe = message;
        if (!string.IsNullOrWhiteSpace(collectorToken))
            safe = safe.Replace(collectorToken, "[REDACTED]", StringComparison.Ordinal);

        safe = Regex.Replace(safe, @"isc_[a-f0-9]{64}", "[REDACTED]", RegexOptions.IgnoreCase);
        safe = Regex.Replace(safe, @"(?i)(Bearer\s+)\S+", "$1[REDACTED]");
        return safe;
    }
}
