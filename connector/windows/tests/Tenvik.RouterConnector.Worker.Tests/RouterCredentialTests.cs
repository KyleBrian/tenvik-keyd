using Tenvik.RouterConnector.Worker.Configuration;
using Xunit;

namespace Tenvik.RouterConnector.Worker.Tests;

public sealed class RouterCredentialTests
{
    [Fact]
    public void Credential_accepts_a_private_router_address_after_explicit_plaintext_approval()
    {
        var credential = new RouterCredential
        {
            RouterId = Guid.NewGuid(),
            Host = "192.168.50.1",
            Port = 8728,
            Username = "operator",
            Password = "not-a-real-secret",
            AllowPlaintextApi = true
        };

        credential.Validate();
    }

    [Theory]
    [InlineData("8.8.8.8")]
    [InlineData("172.15.1.1")]
    [InlineData("192.167.1.1")]
    [InlineData("router.example.com")]
    public void Credential_rejects_public_or_non_local_targets(string host)
    {
        var credential = new RouterCredential
        {
            RouterId = Guid.NewGuid(),
            Host = host,
            Username = "operator",
            Password = "not-a-real-secret",
            AllowPlaintextApi = true
        };

        Assert.Throws<InvalidDataException>(() => credential.Validate());
    }

    [Fact]
    public void Credential_accepts_an_empty_password_when_router_account_has_no_password_yet()
    {
        var credential = new RouterCredential
        {
            RouterId = Guid.NewGuid(),
            Host = "192.168.50.1",
            Port = 8728,
            Username = "admin",
            Password = string.Empty,
            AllowPlaintextApi = true
        };

        credential.Validate();
    }

    [Fact]
    public void Credential_rejects_api_ssl_until_certificate_validation_is_supported()
    {
        var credential = new RouterCredential
        {
            RouterId = Guid.NewGuid(),
            Host = "192.168.50.1",
            Port = 8729,
            Username = "operator",
            Password = "not-a-real-secret",
            AllowPlaintextApi = true
        };

        Assert.Throws<InvalidDataException>(() => credential.Validate());
    }

    [Fact]
    public void Credential_requires_explicit_plaintext_approval()
    {
        var credential = new RouterCredential
        {
            RouterId = Guid.NewGuid(),
            Host = "192.168.50.1",
            Username = "operator",
            Password = "not-a-real-secret"
        };

        Assert.Throws<InvalidDataException>(() => credential.Validate());
    }
}
