using System.Security.AccessControl;
using System.Security.Principal;
using System.Text.Json;
using Tenvik.RouterConnector.Worker.Security;

namespace Tenvik.RouterConnector.Worker.Storage;

/// <summary>
/// Stores cloud identity and router credentials in independent encrypted files.
/// Secret values are never written to logs or plaintext files.
/// </summary>
public sealed class SecretStore
{
    private readonly string _directory;
    private readonly SecurityIdentifier _serviceSid;
    private readonly ISecretProtector _protector;
    private readonly Action<string, string> _writeAtomic;

    internal SecretStore(
        string directory,
        SecurityIdentifier serviceSid,
        ISecretProtector protector,
        Action<string, string> writeAtomic)
    {
        _directory = directory;
        _serviceSid = serviceSid;
        _protector = protector;
        _writeAtomic = writeAtomic;
    }

    public void SaveCloudConnectorSecret(string secret) => Save("cloud-connector", secret);
    public string LoadCloudConnectorSecret() => Load("cloud-connector");
    public void SaveRouterCredential(string credential) => Save("router-credentials", credential);
    public string LoadRouterCredential() => Load("router-credentials");

    private void Save(string name, string secret)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(secret);
        VerifyDirectory();
        string path = Path.Combine(_directory, $"{name}.dpapi.json");
        _writeAtomic(path, _protector.Protect(secret));
        StoragePermissions.VerifyFile(path, _serviceSid);
    }

    private string Load(string name)
    {
        VerifyDirectory();
        string path = Path.Combine(_directory, $"{name}.dpapi.json");
        StoragePermissions.VerifyFile(path, _serviceSid);
        string envelope = File.ReadAllText(path);
        return _protector.Unprotect(envelope);
    }

    private void VerifyDirectory() => StoragePermissions.VerifyDirectory(_directory, _serviceSid);
}
