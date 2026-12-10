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

    private sealed record RouterAllowlistDocument(Guid SiteId, Guid[] RouterIds);

    /// <summary>Checks a cloud-confirmed router binding against the immutable local enrollment scope.</summary>
    public void VerifyRouterBindingScope(Guid routerId, Guid siteId)
    {
        StoragePermissions.VerifyCurrentProcessIsProvisioner();
        StoragePermissions.VerifyDirectory(_rootPath, _serviceSid);
        string secretDirectory = Path.Combine(_rootPath, "secrets");
        StoragePermissions.VerifyDirectory(secretDirectory, _serviceSid);
        string path = Path.Combine(secretDirectory, "router-allowlist.json");
        if (!File.Exists(path))
            throw new InvalidOperationException("The approved site scope is missing. Re-enrol before binding a router.");
        StoragePermissions.VerifyFile(path, _serviceSid);
        RouterAllowlistDocument? scope;
        try
        {
            scope = JsonSerializer.Deserialize<RouterAllowlistDocument>(File.ReadAllText(path, Encoding.UTF8), ConnectorSettings.JsonOptions);
        }
        catch (JsonException ex)
        {
            throw new InvalidDataException("The protected site scope is invalid.", ex);
        }
        if (scope is null || scope.SiteId == Guid.Empty || scope.RouterIds is null ||
            scope.RouterIds.Length is < 1 or > 25 || scope.SiteId != siteId || !scope.RouterIds.Contains(routerId))
            throw new UnauthorizedAccessException("The cloud router binding does not match the locally approved site and router scope.");
    }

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


    public IReadOnlyList<RouterCredential> LoadRouterCredentials()
    {
        string path = Path.Combine(_rootPath, "secrets", "router-credentials.dpapi.json");
        if (!File.Exists(path)) return [];
        string json = OpenSecrets().LoadRouterCredential();
        try
        {
            var routers = JsonSerializer.Deserialize<List<RouterCredential>>(
                json, ConnectorSettings.JsonOptions) ?? throw new InvalidDataException("Router credential envelope is empty.");
            if (routers.Count > 25)
                throw new InvalidDataException("Router credential envelope exceeds the router limit.");
            foreach (var router in routers) router.Validate();
            if (routers.Select(router => router.RouterId).Distinct().Count() != routers.Count)
                throw new InvalidDataException("Router credential envelope contains duplicate router IDs.");
            return routers;
        }
        catch (JsonException ex)
        {
            throw new InvalidDataException("Protected router credential data is invalid.", ex);
        }
    }

    /// <summary>Administrator-only provisioning of one local router allowlist entry.</summary>
    public void ProvisionRouterCredential(RouterCredential credential)
    {
        ArgumentNullException.ThrowIfNull(credential);
        credential.Validate();
        StoragePermissions.VerifyCurrentProcessIsProvisioner();
        StoragePermissions.VerifyDirectory(_rootPath, _serviceSid);
        string secretDirectory = Path.Combine(_rootPath, "secrets");
        StoragePermissions.VerifyDirectory(secretDirectory, _serviceSid);
        string path = Path.Combine(secretDirectory, "router-credentials.dpapi.json");

        var routers = new List<RouterCredential>();
        if (File.Exists(path))
        {
            StoragePermissions.VerifyFile(path, _serviceSid);
            string existingJson = _protector.Unprotect(File.ReadAllText(path));
            routers = JsonSerializer.Deserialize<List<RouterCredential>>(
                existingJson, ConnectorSettings.JsonOptions) ?? [];
        }

        routers.RemoveAll(router => router.RouterId == credential.RouterId);
        routers.Add(credential);
        if (routers.Count > 25)
            throw new InvalidOperationException("A connector may provision at most 25 local routers.");

        string protectedEnvelope = _protector.Protect(
            JsonSerializer.Serialize(routers, ConnectorSettings.JsonOptions));
        WriteAtomic(path, protectedEnvelope);
        StoragePermissions.SetProvisionedFileOwnerToAdministrators(path);
        StoragePermissions.VerifyFile(path, _serviceSid);
    }

    /// <summary>
    /// Loads the connector bearer only inside the elevated setup assistant.
    /// The registered service continues to use the service-only loader above.
    /// </summary>
    public string? LoadProvisionerCloudConnectorSecret()
    {
        StoragePermissions.VerifyCurrentProcessIsProvisioner();
        StoragePermissions.VerifyDirectory(_rootPath, _serviceSid);
        string secretDirectory = Path.Combine(_rootPath, "secrets");
        StoragePermissions.VerifyDirectory(secretDirectory, _serviceSid);
        string path = Path.Combine(secretDirectory, "cloud-connector.dpapi.json");
        if (!File.Exists(path)) return null;
        StoragePermissions.VerifyFile(path, _serviceSid);
        string token = _protector.Unprotect(File.ReadAllText(path, Encoding.UTF8));
        if (!System.Text.RegularExpressions.Regex.IsMatch(token, @"^tnv_conn_[A-Za-z0-9_-]{43}$"))
            throw new InvalidDataException("Protected management connector identity has an invalid format.");
        return token;
    }


    /// <summary>Loads the independent, least-privilege discovery identity for the site collector.</summary>
    public string? LoadCloudCollectorSecret()
    {
        VerifyRuntimeAndDirectory();
        string path = Path.Combine(_rootPath, "secrets", "cloud-collector.dpapi.json");
        if (!File.Exists(path)) return null;
        StoragePermissions.VerifyFile(path, _serviceSid);
        string token = _protector.Unprotect(File.ReadAllText(path));
        if (!System.Text.RegularExpressions.Regex.IsMatch(token, @"^isc_[a-f0-9]{64}$"))
            throw new InvalidDataException("Protected discovery collector identity has an invalid format.");
        return token;
    }

    public IReadOnlyList<RouterCredential> LoadRouterCredentials()
    {
        string path = Path.Combine(_rootPath, "secrets", "router-credentials.dpapi.json");
        if (!File.Exists(path)) return [];
        string json = OpenSecrets().LoadRouterCredential();
        string enrollmentMarker = Path.Combine(_rootPath, "secrets", "site-enrollment.pending");
        if (File.Exists(enrollmentMarker))
            throw new InvalidDataException("Site enrollment is incomplete. Complete recovery before loading router credentials.");
        try
        {
            var routers = JsonSerializer.Deserialize<List<RouterCredential>>(
                json, ConnectorSettings.JsonOptions) ?? throw new InvalidDataException("Router credential envelope is empty.");
            if (routers.Count > 25)
                throw new InvalidDataException("Router credential envelope exceeds the router limit.");
            foreach (var router in routers) router.Validate();
            if (routers.Select(router => router.RouterId).Distinct().Count() != routers.Count)
                throw new InvalidDataException("Router credential envelope contains duplicate router IDs.");

            string connectorSecretPath = Path.Combine(_rootPath, "secrets", "cloud-connector.dpapi.json");
            if (File.Exists(connectorSecretPath))
            {
                string secretDirectory = Path.Combine(_rootPath, "secrets");
                string allowlistPath = Path.Combine(secretDirectory, "router-allowlist.json");
                string scopeRequiredPath = Path.Combine(secretDirectory, "site-scope-required");
                if (!File.Exists(allowlistPath) && File.Exists(scopeRequiredPath))
                    throw new InvalidDataException("The enrolled site's router allowlist is missing. Restore the approved scope or complete explicit recovery.");
                if (File.Exists(allowlistPath))
                {
                    StoragePermissions.VerifyFile(allowlistPath, _serviceSid);
                    var allowlist = JsonSerializer.Deserialize<RouterAllowlistDocument>(
                        File.ReadAllText(allowlistPath, Encoding.UTF8),
                        ConnectorSettings.JsonOptions);
                    if (allowlist is null || allowlist.SiteId == Guid.Empty ||
                        allowlist.RouterIds is null || allowlist.RouterIds.Length is < 1 or > 25)
                        throw new InvalidDataException("The local router allowlist is invalid.");
                    if (routers.Any(router => !allowlist.RouterIds.Contains(router.RouterId)))
                        throw new UnauthorizedAccessException("Local router credentials contain a router outside the approved site scope.");
                }
                // Legacy installs without a scope-required marker retain their
                // existing cloud-authorized operation path. New enrollments
                // persist this marker so deleting the allowlist cannot downgrade
                // them into legacy compatibility mode.
            }

            return routers;
        }
        catch (JsonException ex)
        {
            throw new InvalidDataException("Protected router credential data is invalid.", ex);
        }
    }

    /// <summary>Administrator-only provisioning of one local router allowlist entry.</summary>
    public void ProvisionRouterCredential(RouterCredential credential)
    {
        ArgumentNullException.ThrowIfNull(credential);
        credential.Validate();
        StoragePermissions.VerifyCurrentProcessIsProvisioner();
        StoragePermissions.VerifyDirectory(_rootPath, _serviceSid);
        string secretDirectory = Path.Combine(_rootPath, "secrets");
        StoragePermissions.VerifyDirectory(secretDirectory, _serviceSid);
        string allowlistPath = Path.Combine(secretDirectory, "router-allowlist.json");
        string connectorSecretPath = Path.Combine(secretDirectory, "cloud-connector.dpapi.json");
        if (File.Exists(allowlistPath))
        {
            StoragePermissions.VerifyFile(allowlistPath, _serviceSid);
            RouterAllowlistDocument allowlist;
            try
            {
                allowlist = JsonSerializer.Deserialize<RouterAllowlistDocument>(
                    File.ReadAllText(allowlistPath, Encoding.UTF8),
                    ConnectorSettings.JsonOptions)
                    ?? throw new InvalidDataException("Router allowlist is empty.");
            }
            catch (JsonException ex)
            {
                throw new InvalidDataException("Protected router allowlist is invalid.", ex);
            }

            if (allowlist.SiteId == Guid.Empty || allowlist.RouterIds is null ||
                allowlist.RouterIds.Length is < 1 or > 25 ||
                !allowlist.RouterIds.Contains(credential.RouterId))
                throw new InvalidOperationException("This router is outside the site's approved cloud binding. Select a router included in the setup authorization.");
        }
        else if (File.Exists(connectorSecretPath))
        {
            throw new InvalidOperationException("A management connector has no verified router allowlist. Re-enrol the site before adding router credentials.");
        }

        string path = Path.Combine(secretDirectory, "router-credentials.dpapi.json");

        var routers = new List<RouterCredential>();
        if (File.Exists(path))
        {
            StoragePermissions.VerifyFile(path, _serviceSid);
            string existingJson = _protector.Unprotect(File.ReadAllText(path));
            routers = JsonSerializer.Deserialize<List<RouterCredential>>(
                existingJson, ConnectorSettings.JsonOptions) ?? [];
        }

        routers.RemoveAll(router => router.RouterId == credential.RouterId);
        routers.Add(credential);
        if (routers.Count > 25)
            throw new InvalidOperationException("A connector may provision at most 25 local routers.");

        string protectedEnvelope = _protector.Protect(
            JsonSerializer.Serialize(routers, ConnectorSettings.JsonOptions));
        WriteAtomic(path, protectedEnvelope);
        StoragePermissions.SetProvisionedFileOwnerToAdministrators(path);
        StoragePermissions.VerifyFile(path, _serviceSid);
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

    /// <summary>Stores the independent discovery-only token using the same DPAPI and ACL boundary.</summary>
    public void ProvisionCloudCollectorSecret(string token)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(token);
        if (!System.Text.RegularExpressions.Regex.IsMatch(token, @"^isc_[a-f0-9]{64}$"))
            throw new ArgumentException("The supplied discovery collector token has an invalid format.", nameof(token));

        StoragePermissions.VerifyCurrentProcessIsProvisioner();
        StoragePermissions.VerifyDirectory(_rootPath, _serviceSid);
        string secretDirectory = Path.Combine(_rootPath, "secrets");
        StoragePermissions.VerifyDirectory(secretDirectory, _serviceSid);
        string path = Path.Combine(secretDirectory, "cloud-collector.dpapi.json");
        if (File.Exists(path))
            throw new IOException("A discovery collector identity already exists. Re-enrollment requires explicit credential recovery.");

        WriteAtomic(path, _protector.Protect(token));
        StoragePermissions.SetProvisionedFileOwnerToAdministrators(path);
        StoragePermissions.VerifyFile(path, _serviceSid);
    }

    /// <summary>
    /// Provisions both cloud identities as one recoverable local enrollment.
    /// A non-secret authorization-code hash marker allows the same exchange
    /// to safely resume after a process interruption between the two files.
    /// A different authorization cannot overwrite a partial or existing setup.
    /// </summary>
    public void ProvisionSiteCredentials(string managementToken, string discoveryToken, string authorizationCodeHash, Guid siteId, IReadOnlyCollection<Guid> approvedRouterIds)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(managementToken);
        ArgumentException.ThrowIfNullOrWhiteSpace(discoveryToken);
        if (!System.Text.RegularExpressions.Regex.IsMatch(managementToken, @"^tnv_conn_[A-Za-z0-9_-]{43}$"))
            throw new ArgumentException("The supplied connector token has an invalid format.", nameof(managementToken));
        if (!System.Text.RegularExpressions.Regex.IsMatch(discoveryToken, @"^isc_[a-f0-9]{64}$"))
            throw new ArgumentException("The supplied discovery token has an invalid format.", nameof(discoveryToken));
        if (!System.Text.RegularExpressions.Regex.IsMatch(authorizationCodeHash, @"^[a-f0-9]{64}$"))
            throw new ArgumentException("The setup authorization marker is invalid.", nameof(authorizationCodeHash));
        if (siteId == Guid.Empty)
            throw new ArgumentException("The approved site id is invalid.", nameof(siteId));
        ArgumentNullException.ThrowIfNull(approvedRouterIds);
        Guid[] routerIds = approvedRouterIds.Distinct().Order().ToArray();
        if (routerIds.Length is < 1 or > 25 || routerIds.Any(id => id == Guid.Empty))
            throw new ArgumentException("The approved router allowlist is invalid.", nameof(approvedRouterIds));

        StoragePermissions.VerifyCurrentProcessIsProvisioner();
        StoragePermissions.VerifyDirectory(_rootPath, _serviceSid);
        string secretDirectory = Path.Combine(_rootPath, "secrets");
        StoragePermissions.VerifyDirectory(secretDirectory, _serviceSid);

        string managementPath = Path.Combine(secretDirectory, "cloud-connector.dpapi.json");
        string discoveryPath = Path.Combine(secretDirectory, "cloud-collector.dpapi.json");
        string routerCredentialsPath = Path.Combine(secretDirectory, "router-credentials.dpapi.json");
        string markerPath = Path.Combine(secretDirectory, "site-enrollment.pending");

        if (File.Exists(routerCredentialsPath))
        {
            StoragePermissions.VerifyFile(routerCredentialsPath, _serviceSid);
            string existingJson = _protector.Unprotect(File.ReadAllText(routerCredentialsPath, Encoding.UTF8));
            var existingRouters = JsonSerializer.Deserialize<List<RouterCredential>>(
                existingJson, ConnectorSettings.JsonOptions) ?? [];
            if (existingRouters.Any(router => !routerIds.Contains(router.RouterId)))
                throw new IOException("Existing local router credentials include devices outside the newly approved site scope. Explicit recovery is required before re-enrollment.");
        }

        if (File.Exists(markerPath))
        {
            string existingHash = File.ReadAllText(markerPath, Encoding.UTF8).Trim();
            if (!string.Equals(existingHash, authorizationCodeHash, StringComparison.Ordinal))
                throw new IOException("A different site enrollment is already being recovered. Existing credentials were not changed.");
        }
        else if (File.Exists(managementPath) || File.Exists(discoveryPath))
        {
            throw new IOException("A site identity already exists. Re-enrollment requires explicit credential recovery.");
        }
        else
        {
            WriteAtomic(markerPath, authorizationCodeHash);
        }

        StoragePermissions.SetProvisionedFileOwnerToAdministrators(markerPath);
        StoragePermissions.VerifyFile(markerPath, _serviceSid);

        WriteAtomic(managementPath, _protector.Protect(managementToken));
        StoragePermissions.SetProvisionedFileOwnerToAdministrators(managementPath);
        StoragePermissions.VerifyFile(managementPath, _serviceSid);

        WriteAtomic(discoveryPath, _protector.Protect(discoveryToken));
        StoragePermissions.SetProvisionedFileOwnerToAdministrators(discoveryPath);
        StoragePermissions.VerifyFile(discoveryPath, _serviceSid);

        string scopeRequiredPath = Path.Combine(secretDirectory, "site-scope-required");
        if (!File.Exists(scopeRequiredPath))
        {
            WriteAtomic(scopeRequiredPath, "1");
            StoragePermissions.SetProvisionedFileOwnerToAdministrators(scopeRequiredPath);
        }
        StoragePermissions.VerifyFile(scopeRequiredPath, _serviceSid);

        string allowlistPath = Path.Combine(secretDirectory, "router-allowlist.json");
        WriteAtomic(allowlistPath, JsonSerializer.Serialize(
            new RouterAllowlistDocument(siteId, routerIds),
            ConnectorSettings.JsonOptions));
        StoragePermissions.SetProvisionedFileOwnerToAdministrators(allowlistPath);
        StoragePermissions.VerifyFile(allowlistPath, _serviceSid);

        File.Delete(markerPath);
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
