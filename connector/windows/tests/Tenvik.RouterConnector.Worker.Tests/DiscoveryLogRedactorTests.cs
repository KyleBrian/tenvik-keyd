using Tenvik.RouterConnector.Worker;
using Xunit;

namespace Tenvik.RouterConnector.Worker.Tests;

public sealed class DiscoveryLogRedactorTests
{
    private const string CollectorToken = "isc_0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    [Fact]
    public void Redacts_the_exact_enrolled_collector_token()
    {
        string result = DiscoveryLogRedactor.Redact($"request failed with {CollectorToken}", CollectorToken);

        Assert.DoesNotContain(CollectorToken, result);
        Assert.Contains("[REDACTED]", result);
    }

    [Fact]
    public void Redacts_token_shaped_values_even_if_the_value_differs_from_current_secret()
    {
        const string otherToken = "isc_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

        string result = DiscoveryLogRedactor.Redact($"debug token={otherToken}", CollectorToken);

        Assert.DoesNotContain(otherToken, result);
        Assert.Contains("[REDACTED]", result);
    }

    [Fact]
    public void Redacts_bearer_credentials()
    {
        string result = DiscoveryLogRedactor.Redact("Authorization: Bearer secret-value", CollectorToken);

        Assert.DoesNotContain("secret-value", result);
        Assert.Contains("Bearer [REDACTED]", result);
    }

    [Fact]
    public void Handles_null_or_empty_collector_secret_without_skipping_token_shape_redaction()
    {
        string result = DiscoveryLogRedactor.Redact(CollectorToken, null);

        Assert.DoesNotContain(CollectorToken, result);
        Assert.Contains("[REDACTED]", result);
    }
}
