using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text.Json;
using Tenvik.RouterConnector.Worker.Configuration;
using Tenvik.RouterConnector.Worker.Security;
using Tenvik.RouterConnector.Worker.Storage;
using Xunit;

namespace Tenvik.RouterConnector.Worker.Tests;

public sealed class ProtectedStorageTests
{
    [Fact]
    public void Dpapi_round_trip_and_ciphertext_does_not_contain_plaintext()
    {
        if (!OperatingSystem.IsWindows())
            return;

        var protector = new DpapiSecretProtector();
        const string secret = "connector-secret-value-that-must-not-be-plaintext";
        string encrypted = protector.Protect(secret);

        Assert.DoesNotContain(secret, encrypted, StringComparison.Ordinal);
        Assert.Equal(secret, protector.Unprotect(encrypted));
    }

    [Fact]
    public void Dpapi_rejects_corrupt_and_unsupported_envelopes()
    {
        if (!OperatingSystem.IsWindows())
            return;

        var protector = new DpapiSecretProtector();
        Assert.Throws<InvalidDataException>(() => protector.Unprotect("{not-json"));
        Assert.Throws<InvalidDataException>(() => protector.Unprotect("""{"Version":99,"Ciphertext":"AAAA"}"""));
    }

    [Fact]
    public void Dpapi_rejects_modified_ciphertext()
    {
        if (!OperatingSystem.IsWindows())
            return;

        var protector = new DpapiSecretProtector();
        string encrypted = protector.Protect("secret");
        using JsonDocument document = JsonDocument.Parse(encrypted);
        string ciphertext = document.RootElement.GetProperty("Ciphertext").GetString()!;
        string modified = JsonSerializer.Serialize(new { Version = 1, Ciphertext = ciphertext[..^4] + "AAAA" });

        Assert.ThrowsAny<CryptographicException>(() => protector.Unprotect(modified));
    }

    [Fact]
    public void Elevated_provisioning_creates_initial_settings_once()
    {
        if (!OperatingSystem.IsWindows())
            return;

        using WindowsIdentity identity = WindowsIdentity.GetCurrent();
        if (!new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator))
            return;

        string path = Path.Combine(Path.GetTempPath(), $"tenvik-settings-{Guid.NewGuid():N}");
        var serviceSid = new SecurityIdentifier("S-1-5-80-123456789-123456789-123456789-123456789-123456789");
        try
        {
            StoragePermissions.ProvisionDirectory(path, serviceSid);
            var storage = new ConnectorStorage(path, serviceSid, new DpapiSecretProtector());
            var settings = new ConnectorSettings { PollIntervalSeconds = 20 };

            storage.ProvisionInitialSettings(settings);

            Assert.True(File.Exists(Path.Combine(path, "settings.json")));
            Assert.Throws<IOException>(() => storage.ProvisionInitialSettings(settings));
        }
        finally
        {
            if (Directory.Exists(path))
            {
                try { Directory.Delete(path, recursive: true); }
                catch (UnauthorizedAccessException) { }
            }
        }
    }

    [Fact]
    public void Site_credential_provisioning_resumes_only_for_the_same_authorization()
    {
        if (!OperatingSystem.IsWindows())
            return;

        using WindowsIdentity identity = WindowsIdentity.GetCurrent();
        if (!new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator))
            return;

        string path = Path.Combine(Path.GetTempPath(), $"tenvik-site-credentials-{Guid.NewGuid():N}");
        var serviceSid = new SecurityIdentifier("S-1-5-80-123456789-123456789-123456789-123456789-123456789");
        const string management = "tnv_conn_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        const string discovery = "isc_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        const string authorizationHash = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
        try
        {
            StoragePermissions.ProvisionDirectory(path, serviceSid);
            string secrets = Path.Combine(path, "secrets");
            Directory.CreateDirectory(secrets);
            StoragePermissions.ProvisionDirectory(secrets, serviceSid);
            string marker = Path.Combine(secrets, "site-enrollment.pending");
            string managementPath = Path.Combine(secrets, "cloud-connector.dpapi.json");

            // Simulate interruption after the authorization marker and the
            // first credential file were written.
            File.WriteAllText(marker, authorizationHash);
            File.WriteAllText(managementPath, "partial-write");
            var markerSecurity = new FileInfo(marker).GetAccessControl(AccessControlSections.Owner);
            markerSecurity.SetOwner(new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null));
            new FileInfo(marker).SetAccessControl(markerSecurity);
            StoragePermissions.VerifyFile(marker, serviceSid);
            var managementSecurity = new FileInfo(managementPath).GetAccessControl(AccessControlSections.Owner);
            managementSecurity.SetOwner(new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null));
            new FileInfo(managementPath).SetAccessControl(managementSecurity);
            StoragePermissions.VerifyFile(managementPath, serviceSid);

            var protector = new DpapiSecretProtector();
            var storage = new ConnectorStorage(path, serviceSid, protector);
            Guid siteId = Guid.NewGuid();
            Guid approvedRouterId = Guid.NewGuid();
            storage.ProvisionSiteCredentials(management, discovery, authorizationHash, siteId, [approvedRouterId]);

            Assert.False(File.Exists(marker));
            Assert.Equal(management, protector.Unprotect(File.ReadAllText(managementPath)));
            Assert.Equal(discovery, protector.Unprotect(File.ReadAllText(Path.Combine(secrets, "cloud-collector.dpapi.json"))));
            Assert.True(File.Exists(Path.Combine(secrets, "router-allowlist.json")));

            var allowedCredential = new RouterCredential
            {
                RouterId = approvedRouterId,
                Host = "192.168.50.1",
                Port = 8728,
                Username = "admin",
                Password = "router-password",
                AllowPlaintextApi = true
            };
            storage.ProvisionRouterCredential(allowedCredential);
            storage.VerifyRouterBindingScope(approvedRouterId, siteId);
            Assert.Throws<UnauthorizedAccessException>(() => storage.VerifyRouterBindingScope(approvedRouterId, Guid.NewGuid()));
            Assert.Throws<UnauthorizedAccessException>(() => storage.VerifyRouterBindingScope(Guid.NewGuid(), siteId));

            var unapprovedCredential = allowedCredential with { RouterId = Guid.NewGuid() };
            Assert.Throws<InvalidOperationException>(() => storage.ProvisionRouterCredential(unapprovedCredential));
            Assert.Throws<IOException>(() => storage.ProvisionSiteCredentials(management, discovery, new string('c', 64), siteId, [approvedRouterId]));
        }
        finally
        {
            if (Directory.Exists(path))
            {
                try { Directory.Delete(path, recursive: true); }
                catch (UnauthorizedAccessException) { }
            }
        }
    }

    [Fact]
    public void Directory_acl_is_protected_and_contains_only_approved_principals()
    {
        if (!OperatingSystem.IsWindows())
            return;

        string path = Path.Combine(Path.GetTempPath(), $"tenvik-acl-{Guid.NewGuid():N}");
        var serviceSid = new SecurityIdentifier("S-1-5-80-123456789-123456789-123456789-123456789-123456789");
        try
        {
            StoragePermissions.ProvisionDirectory(path, serviceSid);
            StoragePermissions.VerifyDirectory(path, serviceSid);

            DirectorySecurity unsafeAcl = new DirectoryInfo(path).GetAccessControl(AccessControlSections.Access);
            var usersSid = new SecurityIdentifier(WellKnownSidType.BuiltinUsersSid, null);
            unsafeAcl.AddAccessRule(new FileSystemAccessRule(
                usersSid,
                FileSystemRights.ReadAndExecute,
                InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit,
                PropagationFlags.None,
                AccessControlType.Allow));
            new DirectoryInfo(path).SetAccessControl(unsafeAcl);

            Assert.Throws<UnauthorizedAccessException>(() => StoragePermissions.VerifyDirectory(path, serviceSid));
        }
        finally
        {
            if (Directory.Exists(path))
            {
                try { Directory.Delete(path, recursive: true); }
                catch (UnauthorizedAccessException) { }
            }
        }
    }
}
