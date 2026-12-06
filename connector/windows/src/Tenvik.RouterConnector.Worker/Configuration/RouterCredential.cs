using System.Net;
using System.Text.Json.Serialization;

namespace Tenvik.RouterConnector.Worker.Configuration;

/// <summary>
/// A locally provisioned RouterOS target. This record is stored only inside
/// the DPAPI-protected router credential envelope and is never sent to cloud.
/// </summary>
public sealed record RouterCredential
{
    public Guid RouterId { get; init; }
    public string Host { get; init; } = "";
    public int Port { get; init; } = 8728;
    public string Username { get; init; } = "";
    public string Password { get; init; } = "";
    public bool AllowPlaintextApi { get; init; }

    public void Validate()
    {
        if (RouterId == Guid.Empty)
            throw new InvalidDataException("Router credential must identify a router UUID.");
        if (string.IsNullOrWhiteSpace(Host) || Host.Length > 253 ||
            Host.Contains('/') || Host.Contains('\\') || Host.Contains('@'))
            throw new InvalidDataException("Router host is invalid.");
        if (Port is < 1 or > 65535 || Port == 8729)
            throw new InvalidDataException("Router API port is invalid; API-SSL is not supported by connector protocol v1.");
        if (string.IsNullOrWhiteSpace(Username) || Username.Length > 128 ||
            string.IsNullOrWhiteSpace(Password) || Password.Length > 512)
            throw new InvalidDataException("RouterOS credentials are invalid.");
        if (!AllowPlaintextApi)
            throw new InvalidDataException("Plaintext RouterOS API requires explicit local-network approval.");
        if (IPAddress.TryParse(Host, out var address))
        {
            bool privateV4 = address.AddressFamily == System.Net.Sockets.AddressFamily.InterNetwork &&
                (address.GetAddressBytes()[0] == 10 ||
                 address.GetAddressBytes()[0] == 172 && address.GetAddressBytes()[1] is >= 16 and <= 31 ||
                 address.GetAddressBytes()[0] == 192 && address.GetAddressBytes()[1] == 168 ||
                 address.GetAddressBytes()[0] == 169 && address.GetAddressBytes()[1] == 254);
            bool privateV6 = address.AddressFamily == System.Net.Sockets.AddressFamily.InterNetworkV6 &&
                (address.IsIPv6UniqueLocal || address.IsIPv6LinkLocal);
            if (!privateV4 && !privateV6)
                throw new InvalidDataException("The connector only accepts private or link-local router addresses.");
        }
        else if (!Host.EndsWith(".local", StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidDataException("Router host must be a private IP address or a .local hostname.");
        }
    }
}
