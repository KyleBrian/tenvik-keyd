namespace Tenvik.RouterConnector.Worker.Security;

public interface ISecretProtector
{
    string Protect(string plaintext);
    string Unprotect(string envelopeJson);
}
