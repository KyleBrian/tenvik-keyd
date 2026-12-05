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
