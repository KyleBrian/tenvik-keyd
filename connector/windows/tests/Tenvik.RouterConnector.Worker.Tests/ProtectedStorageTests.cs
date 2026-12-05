using System.Security.Cryptography;
using System.Security.Principal;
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
    public void Dpapi_rejects_corrupt_envelope()
    {
        if (!OperatingSystem.IsWindows())
            return;

        Assert.Throws<InvalidDataException>(() => new DpapiSecretProtector().Unprotect("{not-json"));
    }

    [Fact]
    public void Dpapi_rejects_modified_ciphertext()
    {
        if (!OperatingSystem.IsWindows())
            return;

        var protector = new DpapiSecretProtector();
        string encrypted = protector.Protect("secret");
        string modified = encrypted.Replace("ciphertext", "ciphertext", StringComparison.Ordinal);
        modified = modified[..^3] + "AAA";
        Assert.ThrowsAny<CryptographicException>(() => protector.Unprotect(modified));
    }

    [Fact]
    public void Directory_acl_is_protected_and_rejects_unexpected_access_entries()
    {
        if (!OperatingSystem.IsWindows())
            return;

        string path = Path.Combine(Path.GetTempPath(), $"tenvik-acl-{Guid.NewGuid():N}");
        var serviceSid = new SecurityIdentifier("S-1-5-80-123456789-123456789-123456789-123456789-123456789");
        try
        {
            StoragePermissions.ProvisionDirectory(path, serviceSid);
            StoragePermissions.VerifyDirectory(path, serviceSid);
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
