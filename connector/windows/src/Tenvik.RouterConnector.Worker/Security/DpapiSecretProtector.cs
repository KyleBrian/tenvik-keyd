using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Tenvik.RouterConnector.Worker.Security;

/// <summary>Protects secret payloads with Windows DPAPI machine scope.</summary>
public sealed class DpapiSecretProtector : ISecretProtector
{
    private const int CurrentEnvelopeVersion = 1;
    private static readonly byte[] Entropy = Encoding.UTF8.GetBytes("Tenvik.RouterConnector.SecretStore.v1");

    public string Protect(string plaintext)
    {
        ArgumentNullException.ThrowIfNull(plaintext);
        EnsureWindows();

        byte[] clearBytes = Encoding.UTF8.GetBytes(plaintext);
        try
        {
            byte[] protectedBytes = ProtectedData.Protect(clearBytes, Entropy, DataProtectionScope.LocalMachine);
            try
            {
                return JsonSerializer.Serialize(new Envelope(
                    CurrentEnvelopeVersion,
                    Convert.ToBase64String(protectedBytes)));
            }
            finally
            {
                CryptographicOperations.ZeroMemory(protectedBytes);
            }
        }
        finally
        {
            CryptographicOperations.ZeroMemory(clearBytes);
        }
    }

    public string Unprotect(string envelopeJson)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(envelopeJson);
        EnsureWindows();

        Envelope? envelope;
        try
        {
            envelope = JsonSerializer.Deserialize<Envelope>(envelopeJson);
        }
        catch (JsonException ex)
        {
            throw new InvalidDataException("Protected secret envelope is invalid.", ex);
        }

        if (envelope is null || envelope.Version != CurrentEnvelopeVersion ||
            string.IsNullOrWhiteSpace(envelope.Ciphertext))
            throw new InvalidDataException("Protected secret envelope has an unsupported or missing version.");

        byte[] protectedBytes;
        try
        {
            protectedBytes = Convert.FromBase64String(envelope.Ciphertext);
        }
        catch (FormatException ex)
        {
            throw new InvalidDataException("Protected secret ciphertext is malformed.", ex);
        }

        try
        {
            byte[] clearBytes = ProtectedData.Unprotect(protectedBytes, Entropy, DataProtectionScope.LocalMachine);
            try
            {
                return new UTF8Encoding(false, true).GetString(clearBytes);
            }
            finally
            {
                CryptographicOperations.ZeroMemory(clearBytes);
            }
        }
        catch (CryptographicException ex)
        {
            throw new CryptographicException("The protected secret could not be decrypted on this Windows machine.", ex);
        }
        finally
        {
            CryptographicOperations.ZeroMemory(protectedBytes);
        }
    }

    private static void EnsureWindows()
    {
        if (!OperatingSystem.IsWindows())
            throw new PlatformNotSupportedException("DPAPI secret protection is supported only on Windows.");
    }

    private sealed record Envelope(int Version, string Ciphertext);
}
