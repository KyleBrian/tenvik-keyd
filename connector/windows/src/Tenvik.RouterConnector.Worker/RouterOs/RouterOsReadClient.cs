using System.Net.Sockets;
using System.Text;
using Tenvik.RouterConnector.Worker.Configuration;

namespace Tenvik.RouterConnector.Worker.RouterOs;

public sealed class RouterOsAuthenticationException(string message) : Exception(message) { }

public interface IRouterOsReadClient
{
    Task<IReadOnlyDictionary<string, string>> ReadSystemResourceAsync(
        RouterCredential router, CancellationToken cancellationToken);
    Task<string> ReadSystemIdentityAsync(
        RouterCredential router, CancellationToken cancellationToken);
}

/// <summary>
/// Minimal RouterOS API client for two fixed, read-only requests. It deliberately
/// exposes no arbitrary command method and permits plaintext only when the
/// local administrator explicitly opted in for a private LAN target.
/// </summary>
public sealed class RouterOsReadClient : IRouterOsReadClient
{
    private const int MaxWordBytes = 1024 * 1024;
    private const int TimeoutMilliseconds = 8000;

    public async Task<IReadOnlyDictionary<string, string>> ReadSystemResourceAsync(
        RouterCredential router, CancellationToken cancellationToken)
    {
        var rows = await ExecuteAsync(router, "/system/resource/print", cancellationToken);
        return rows.FirstOrDefault() ?? new Dictionary<string, string>();
    }

    public async Task<string> ReadSystemIdentityAsync(
        RouterCredential router, CancellationToken cancellationToken)
    {
        var rows = await ExecuteAsync(router, "/system/identity/print", cancellationToken);
        if (rows.Count == 0 || !rows[0].TryGetValue("name", out var name) ||
            string.IsNullOrWhiteSpace(name))
            throw new InvalidDataException("RouterOS identity response did not include a name.");
        return name;
    }

    private static async Task<IReadOnlyList<IReadOnlyDictionary<string, string>>> ExecuteAsync(
        RouterCredential router, string command, CancellationToken cancellationToken)
    {
        router.Validate();
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeoutMilliseconds);
        using var client = new TcpClient();
        await client.ConnectAsync(router.Host, router.Port, timeout.Token);
        await using NetworkStream stream = client.GetStream();

        await WriteSentenceAsync(stream,
            ["/login", $"=name={router.Username}", $"=password={router.Password}"],
            timeout.Token);
        var login = await ReadReplyAsync(stream, timeout.Token);
        if (login.Trap is not null || !login.Done)
            throw new RouterOsAuthenticationException("RouterOS rejected the local connector credentials.");

        await WriteSentenceAsync(stream, [command], timeout.Token);
        var reply = await ReadReplyAsync(stream, timeout.Token);
        if (reply.Trap is not null)
            throw new InvalidOperationException("RouterOS rejected the fixed read-only request.");

        return reply.Rows;
    }

    private sealed record Reply(
        IReadOnlyList<IReadOnlyDictionary<string, string>> Rows,
        bool Done,
        string? Trap);

    private static async Task<Reply> ReadReplyAsync(Stream stream, CancellationToken cancellationToken)
    {
        var rows = new List<IReadOnlyDictionary<string, string>>();
        while (true)
        {
            var words = await ReadSentenceAsync(stream, cancellationToken);
            if (words.Count == 0) continue;
            switch (words[0])
            {
                case "!re":
                    var row = new Dictionary<string, string>(StringComparer.Ordinal);
                    foreach (var word in words.Skip(1))
                    {
                        if (!word.StartsWith('=') || word.Length < 3) continue;
                        int split = word.IndexOf('=', 1);
                        if (split <= 1) continue;
                        row[word[1..split]] = word[(split + 1)..];
                    }
                    rows.Add(row);
                    if (rows.Count > 32)
                        throw new InvalidDataException("RouterOS returned too many rows for a system read.");
                    break;
                case "!done":
                    return new Reply(rows, true, null);
                case "!trap":
                case "!fatal":
                    return new Reply(rows, false, "RouterOS rejected the request.");
            }
        }
    }

    private static async Task WriteSentenceAsync(
        Stream stream, IReadOnlyList<string> words, CancellationToken cancellationToken)
    {
        using var buffer = new MemoryStream();
        foreach (var word in words)
        {
            byte[] bytes = Encoding.UTF8.GetBytes(word);
            WriteLength(buffer, bytes.Length);
            buffer.Write(bytes);
        }
        buffer.WriteByte(0);
        await stream.WriteAsync(buffer.ToArray(), cancellationToken);
        await stream.FlushAsync(cancellationToken);
    }

    private static void WriteLength(Stream stream, int length)
    {
        if (length < 0x80) stream.WriteByte((byte)length);
        else if (length < 0x4000)
        {
            stream.WriteByte((byte)((length >> 8) | 0x80));
            stream.WriteByte((byte)length);
        }
        else if (length < 0x200000)
        {
            stream.WriteByte((byte)((length >> 16) | 0xC0));
            stream.WriteByte((byte)(length >> 8));
            stream.WriteByte((byte)length);
        }
        else if (length < 0x10000000)
        {
            stream.WriteByte((byte)((length >> 24) | 0xE0));
            stream.WriteByte((byte)(length >> 16));
            stream.WriteByte((byte)(length >> 8));
            stream.WriteByte((byte)length);
        }
        else throw new InvalidDataException("RouterOS API word is too large.");
    }

    private static async Task<List<string>> ReadSentenceAsync(Stream stream, CancellationToken cancellationToken)
    {
        var words = new List<string>();
        while (true)
        {
            int first = await ReadByteAsync(stream, cancellationToken);
            if (first == 0) return words;
            int length;
            if ((first & 0x80) == 0) length = first;
            else if ((first & 0xC0) == 0x80)
                length = ((first & 0x3F) << 8) | await ReadByteAsync(stream, cancellationToken);
            else if ((first & 0xE0) == 0xC0)
                length = ((first & 0x1F) << 16) |
                    (await ReadByteAsync(stream, cancellationToken) << 8) |
                    await ReadByteAsync(stream, cancellationToken);
            else if ((first & 0xF0) == 0xE0)
                length = ((first & 0x0F) << 24) |
                    (await ReadByteAsync(stream, cancellationToken) << 16) |
                    (await ReadByteAsync(stream, cancellationToken) << 8) |
                    await ReadByteAsync(stream, cancellationToken);
            else
                throw new InvalidDataException("Unsupported RouterOS API length prefix.");

            if (length is < 0 or > MaxWordBytes)
                throw new InvalidDataException("RouterOS API response word exceeded the size limit.");
            byte[] bytes = new byte[length];
            await stream.ReadExactlyAsync(bytes, cancellationToken);
            words.Add(Encoding.UTF8.GetString(bytes));
            if (words.Count > 128)
                throw new InvalidDataException("RouterOS API response sentence exceeded the word limit.");
        }
    }

    private static async Task<int> ReadByteAsync(Stream stream, CancellationToken cancellationToken)
    {
        byte[] one = new byte[1];
        await stream.ReadExactlyAsync(one, cancellationToken);
        return one[0];
    }
}
