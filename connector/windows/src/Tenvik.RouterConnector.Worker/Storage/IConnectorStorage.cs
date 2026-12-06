using Tenvik.RouterConnector.Worker.Configuration;

namespace Tenvik.RouterConnector.Worker.Storage;

public interface IConnectorStorage
{
    ConnectorSettings LoadSettings();
    string? LoadCloudConnectorSecret();
    IReadOnlyList<RouterCredential> LoadRouterCredentials();
}
