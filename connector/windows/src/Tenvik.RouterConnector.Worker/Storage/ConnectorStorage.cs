using System.Security.Principal;
using System.Text;
using System.Text.Json;
using Tenvik.RouterConnector.Worker.Configuration;
using Tenvik.RouterConnector.Worker.Security;

namespace Tenvik.RouterConnector.Worker.Storage;

/// <summary>Atomic, ACL-checked persistence for non-secret settings and DPAPI-protected secrets.</summary>
public sealed class ConnectorStorage : IConnectorStorage
{
    private readonly string _rootPath;
    private readonly SecurityIdentifier _serviceSid;
    private readonly ISecretProtector _protector;

    public ConnectorStorage(string rootPath, SecurityIdentifier serviceSid, ISecretProtector protector)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(rootPath);
        _rootPath = Path.GetFullPath(rootPath);
        _serviceSid = serviceSid ?? throw new ArgumentNullException(nameof(serviceSid));
        _protector = protector ?? throw new ArgumentNullException(nameof(protector));
    }

    public static ConnectorStorage CreateDefault(ISecretProtector protector)
    {
        string programData = Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData);
        if (string.IsNullOrWhiteSpace(programData))
            throw new InvalidOperationException("Windows ProgramData directory could not be resolved.");

        return new ConnectorStorage(
            Path.Combine(programData, "Tenvik", "RouterConnector"),
            StoragePermissions.ResolveServiceSid(),
            protector);
    }

    public string RootPath => _rootPath;

    public ConnectorSettings LoadSettings()
    {
        VerifyRuntimeAndDirectory();
        string path = Path.Combine(_rootPath, "settings.json");
        StoragePermissions.VerifyFile(path, _serviceSid);

        ConnectorSettings settings;
        try
        {
            settings = JsonSerializer.Deserialize<ConnectorSettings>(
                File.ReadAllText(path, Encoding.UTF8),
                ConnectorSettings.JsonOptions) ?? throw new InvalidDataException("Connector settings file is empty.");
        }
        catch (JsonException ex)
        {
            throw new InvalidDataException("Connector settings file is invalid.", ex);
        }

        settings.Validate();
        return settings;
    }

    public string? LoadCloudConnectorSecret()
    {
        var secrets = OpenSecrets();
        string path = Path.Combine(_rootPath, "secrets", "cloud-connector.dpapi.json");
        return File.Exists(path) ? secrets.LoadCloudConnectorSecret() : null;
    }

    /// <summary>
    /// Stores the administrator-supplied management token during explicit enrollment.
    /// The elevated process can provision only this first cloud credential; it cannot
    /// overwrite an existing identity or access router credentials.
    /// </summary>
    public void ProvisionCloudConnectorSecret(string token)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(token);
        if (!System.Text.RegularExpressions.Regex.IsMatch(token, @"^tnv_conn_[A-Za-z0-9_-]{43}$"))
            throw new ArgumentException("The supplied connector token has an invalid format.", nameof(token));

        StoragePermissions.VerifyCurrentProcessIsProvisioner();
        StoragePermissions.VerifyDirectory(_rootPath, _serviceSid);
        string secretDirectory = Path.Combine(_rootPath, "secrets");
        StoragePermissions.VerifyDirectory(secretDirectory, _serviceSid);
        string path = Path.Combine(secretDirectory, "cloud-connector.dpapi.json");
        if (File.Exists(path))
            throw new IOException("A cloud connector identity already exists. Re-enrollment requires explicit credential recovery.");

        WriteAtomic(path, _protector.Protect(token));
        StoragePermissions.SetProvisionedFileOwnerToAdministrators(path);
        StoragePermissions.VerifyFile(path, _serviceSid);
    }

    /// <summary>
    /// Creates the first settings file during elevated installation. This is
    /// deliberately one-time; normal updates require the registered service SID.
    /// </summary>
    public void ProvisionInitialSettings(ConnectorSettings settings)
    {
        ArgumentNullException.ThrowIfNull(settings);
        settings.Validate();
        StoragePermissions.VerifyCurrentProcessIsProvisioner();
        StoragePermissions.VerifyDirectory(_rootPath, _serviceSid);

        string path = Path.Combine(_rootPath, "settings.json");
        if (File.Exists(path))
            throw new IOException("Initial connector settings already exist and will not be overwritten by provisioning.");

        WriteAtomic(path, JsonSerializer.Serialize(settings, ConnectorSettings.JsonOptions));
        StoragePermissions.SetProvisionedFileOwnerToAdministrators(path);
        StoragePermissions.VerifyFile(path, _serviceSid);
    }

    public void SaveSettings(ConnectorSettings settings)
    {
        ArgumentNullException.ThrowIfNull(settings);
        settings.Validate();
        VerifyRuntimeAndDirectory();
        WriteAtomic(Path.Combine(_rootPath, "settings.json"),
            JsonSerializer.Serialize(settings, ConnectorSettings.JsonOptions));
    }

    public SecretStore OpenSecrets()
    {
        VerifyRuntimeAndDirectory();
        string secretDirectory = Path.Combine(_rootPath, "secrets");
        if (!Directory.Exists(secretDirectory))
            throw new DirectoryNotFoundException("Protected connector secret directory has not been provisioned.");
        StoragePermissions.VerifyDirectory(secretDirectory, _serviceSid);
        return new SecretStore(secretDirectory, _serviceSid, _protector, WriteAtomic);
    }

    private void VerifyRuntimeAndDirectory()
    {
        StoragePermissions.VerifyCurrentProcessIsService(_serviceSid);
        StoragePermissions.VerifyDirectory(_rootPath, _serviceSid);
    }

    private static void WriteAtomic(string path, string content)
    {
        string directory = Path.GetDirectoryName(path)!;
        string temporaryPath = Path.Combine(directory, $".{Path.GetFileName(path)}.{Guid.NewGuid():N}.tmp");
        try
        {
            using (var stream = new FileStream(temporaryPath, FileMode.CreateNew, FileAccess.Write, FileShare.None,
                       4096, FileOptions.WriteThrough))
            using (var writer = new StreamWriter(stream, new UTF8Encoding(false)))
            {
                writer.Write(content);
                writer.Flush();
                stream.Flush(flushToDisk: true);
            }

            File.Move(temporaryPath, path, overwrite: true);
        }
        finally
        {
            if (File.Exists(temporaryPath))
                File.Delete(temporaryPath);
        }
    }
}
