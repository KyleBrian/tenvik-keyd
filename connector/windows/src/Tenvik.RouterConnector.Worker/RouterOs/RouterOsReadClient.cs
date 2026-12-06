using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;
using System.Security.Cryptography;
using Tenvik.RouterConnector.Worker.Configuration;

namespace Tenvik.RouterConnector.Worker.RouterOs;

public sealed class RouterOsAuthenticationException(string message) : Exception(message) { }
public sealed class RouterOsResponseLimitException(string message) : Exception(message) { }
public sealed class RouterOsQueueConflictException(string message) : Exception(message) { }
public sealed class RouterOsQueueReadbackException(string message) : Exception(message) { }

public sealed record RouterOsActiveSession(
    string SessionKey,
    string Username,
    string Uptime,
    string BytesIn,
    string BytesOut,
    string? MacAddress,
    string? IpAddress);

public sealed record RouterOsSimpleQueueDesired(
    string Name, string Target, string MaxLimit, string Comment);

public sealed record RouterOsSimpleQueue(
    string Name, string Target, string MaxLimit, string Comment, string InternalId);

public sealed record RouterOsQueueReconcileResult(
    IReadOnlyList<RouterOsSimpleQueue> Queues, int Removed);

public sealed record RouterOsQueueCleanupResult(int Removed, int RemainingOrphans);

public interface IRouterOsReadClient
{
    Task<IReadOnlyDictionary<string, string>> ReadSystemResourceAsync(
        RouterCredential router, CancellationToken cancellationToken);
    Task<string> ReadSystemIdentityAsync(
        RouterCredential router, CancellationToken cancellationToken);
    Task<IReadOnlyList<RouterOsActiveSession>> ReadActivePppSessionsAsync(
        RouterCredential router, CancellationToken cancellationToken);
    Task<IReadOnlyList<RouterOsActiveSession>> ReadActiveHotspotSessionsAsync(
        RouterCredential router, CancellationToken cancellationToken);
    Task<RouterOsQueueReconcileResult> ReconcileSimpleQueuesAsync(
        RouterCredential router, Guid tenantId, string username,
        IReadOnlyList<RouterOsSimpleQueueDesired> desired,
        CancellationToken cancellationToken);
    Task<RouterOsQueueCleanupResult> CleanupOrphanFairUseQueuesAsync(
        RouterCredential router, Guid tenantId, IReadOnlyList<string> activeOwnerHashes,
        CancellationToken cancellationToken);
}

/// <summary>
/// Minimal RouterOS API client for fixed reads and one typed, ownership-checked
/// simple-queue reconciliation operation. It exposes no arbitrary command method
/// and permits plaintext only on an explicitly approved private LAN target.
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

    public async Task<IReadOnlyList<RouterOsActiveSession>> ReadActivePppSessionsAsync(
        RouterCredential router, CancellationToken cancellationToken)
    {
        var rows = await ExecuteAsync(
            router,
            "/ppp/active/print",
            cancellationToken,
            maxRows: 100,
            propertyList: "=.proplist=.id,name,uptime,bytes,caller-id,address");

        return rows.Select(row =>
        {
            var (bytesIn, bytesOut) = ParseBytePair(Required(row, "bytes"));
            return new RouterOsActiveSession(
                Required(row, ".id"),
                Required(row, "name"),
                Required(row, "uptime", 64),
                bytesIn,
                bytesOut,
                Optional(row, "caller-id", 64),
                Optional(row, "address", 64));
        }).ToArray();
    }

    public async Task<IReadOnlyList<RouterOsActiveSession>> ReadActiveHotspotSessionsAsync(
        RouterCredential router, CancellationToken cancellationToken)
    {
        var rows = await ExecuteAsync(
            router,
            "/ip/hotspot/active/print",
            cancellationToken,
            maxRows: 100,
            propertyList: "=.proplist=.id,user,uptime,bytes-in,bytes-out,mac-address,address");

        return rows.Select(row => new RouterOsActiveSession(
            Required(row, ".id"),
            Required(row, "user"),
            Required(row, "uptime", 64),
            ParseCounter(Required(row, "bytes-in")),
            ParseCounter(Required(row, "bytes-out")),
            Optional(row, "mac-address", 64),
            Optional(row, "address", 64))).ToArray();
    }

    public async Task<RouterOsQueueReconcileResult> ReconcileSimpleQueuesAsync(
        RouterCredential router,
        Guid tenantId,
        string username,
        IReadOnlyList<RouterOsSimpleQueueDesired> desired,
        CancellationToken cancellationToken)
    {
        if (tenantId == Guid.Empty || string.IsNullOrWhiteSpace(username) || username.Length > 128)
            throw new InvalidDataException("Fair-use queue owner identity is invalid.");
        if (desired.Count > 10)
            throw new InvalidDataException("Fair-use queue target count exceeded its limit.");

        string encodedUsername = Uri.EscapeDataString(username)
            .Replace("%21", "!", StringComparison.OrdinalIgnoreCase)
            .Replace("%27", "'", StringComparison.OrdinalIgnoreCase)
            .Replace("%28", "(", StringComparison.OrdinalIgnoreCase)
            .Replace("%29", ")", StringComparison.OrdinalIgnoreCase)
            .Replace("%2A", "*", StringComparison.OrdinalIgnoreCase);
        string ownershipPrefix = $"tenvik:fup:{tenantId:D}:v2:{encodedUsername}:";
        string legacyOwnershipComment = $"tenvik:fup:{tenantId:D}:{username}";
        var names = new HashSet<string>(StringComparer.Ordinal);
        var targets = new HashSet<string>(StringComparer.Ordinal);
        var comments = new HashSet<string>(StringComparer.Ordinal);
        foreach (var queue in desired)
        {
            ValidateDesiredQueue(queue, ownershipPrefix);
            if (!names.Add(queue.Name) || !targets.Add(queue.Target) || !comments.Add(queue.Comment))
                throw new InvalidDataException("Fair-use queue desired state contains duplicate names, targets or ownership comments.");
        }

        var before = await ReadSimpleQueuesAsync(router, cancellationToken);
        foreach (var item in desired)
        {
            var existingName = before.FirstOrDefault(queue => queue.Name == item.Name);
            if (existingName is not null && existingName.Comment != item.Comment)
                throw new RouterOsQueueConflictException($"Queue name {item.Name} is owned by another configuration.");
            var targetOwner = before.FirstOrDefault(queue =>
                queue.Target == item.Target &&
                queue.Comment != legacyOwnershipComment &&
                (queue.Comment != item.Comment || queue.Name != item.Name));
            if (targetOwner is not null)
                throw new RouterOsQueueConflictException($"Target {item.Target} is already assigned to another simple queue.");
        }

        foreach (var item in desired)
        {
            var existing = before.FirstOrDefault(queue => queue.Name == item.Name);
            if (existing is null)
            {
                await ExecuteWordsAsync(router, [
                    "/queue/simple/add",
                    $"=name={item.Name}",
                    $"=target={item.Target}",
                    $"=max-limit={item.MaxLimit}",
                    $"=comment={item.Comment}",
                    "=place-before=0"
                ], cancellationToken, maxRows: 4);
            }
            else if (existing.Target != item.Target || existing.MaxLimit != item.MaxLimit)
            {
                await ExecuteWordsAsync(router, [
                    "/queue/simple/set",
                    $"=.id={existing.InternalId}",
                    $"=target={item.Target}",
                    $"=max-limit={item.MaxLimit}"
                ], cancellationToken, maxRows: 4);
            }
        }

        var afterApply = await ReadSimpleQueuesAsync(router, cancellationToken);
        foreach (var item in desired)
        {
            var actual = afterApply.FirstOrDefault(queue => queue.Name == item.Name);
            if (actual is null || actual.Comment != item.Comment ||
                actual.Target != item.Target || actual.MaxLimit != item.MaxLimit)
                throw new RouterOsQueueReadbackException($"Queue {item.Name} did not match its desired state after read-back.");
        }

        var expectedComments = desired.Select(queue => queue.Comment).ToHashSet(StringComparer.Ordinal);
        var obsolete = afterApply.Where(queue =>
            (queue.Comment.StartsWith(ownershipPrefix, StringComparison.Ordinal) ||
             queue.Comment == legacyOwnershipComment) &&
            !expectedComments.Contains(queue.Comment)).ToArray();
        foreach (var queue in obsolete)
        {
            await ExecuteWordsAsync(router, [
                "/queue/simple/remove",
                $"=.id={queue.InternalId}"
            ], cancellationToken, maxRows: 4);
        }

        var final = await ReadSimpleQueuesAsync(router, cancellationToken);
        var ownedFinal = final.Where(queue =>
            queue.Comment.StartsWith(ownershipPrefix, StringComparison.Ordinal) ||
            queue.Comment == legacyOwnershipComment).ToArray();
        if (ownedFinal.Length != desired.Count ||
            desired.Any(item => !ownedFinal.Any(actual =>
                actual.Name == item.Name && actual.Comment == item.Comment &&
                actual.Target == item.Target && actual.MaxLimit == item.MaxLimit)))
            throw new RouterOsQueueReadbackException("Final Tenvik fair-use queue set did not match the complete desired state.");

        return new RouterOsQueueReconcileResult(ownedFinal, obsolete.Length);
    }

    public async Task<RouterOsQueueCleanupResult> CleanupOrphanFairUseQueuesAsync(
        RouterCredential router,
        Guid tenantId,
        IReadOnlyList<string> activeOwnerHashes,
        CancellationToken cancellationToken)
    {
        if (tenantId == Guid.Empty || activeOwnerHashes.Count > 6000 ||
            activeOwnerHashes.Any(hash => !Regex.IsMatch(hash, @"^[A-Za-z0-9_-]{16}$", RegexOptions.CultureInvariant)) ||
            activeOwnerHashes.Distinct(StringComparer.Ordinal).Count() != activeOwnerHashes.Count)
            throw new InvalidDataException("Fair-use orphan cleanup owner set is invalid.");

        string ownershipPrefix = $"tenvik:fup:{tenantId:D}:";
        var active = activeOwnerHashes.ToHashSet(StringComparer.Ordinal);
        var before = await ReadSimpleQueuesAsync(router, cancellationToken);
        int removed = 0;
        foreach (var queue in before)
        {
            if (!queue.Comment.StartsWith(ownershipPrefix, StringComparison.Ordinal))
                continue;
            if (!TryGetFairUseOwner(queue.Comment, ownershipPrefix, out var owner) || active.Contains(HashFairUseOwner(owner)))
                continue;

            await ExecuteWordsAsync(router, [
                "/queue/simple/remove",
                $"=.id={queue.InternalId}"
            ], cancellationToken, maxRows: 4);
            removed++;
        }

        var after = await ReadSimpleQueuesAsync(router, cancellationToken);
        int remainingOrphans = after.Count(queue =>
            queue.Comment.StartsWith(ownershipPrefix, StringComparison.Ordinal) &&
            (!TryGetFairUseOwner(queue.Comment, ownershipPrefix, out var owner) || !active.Contains(HashFairUseOwner(owner))));
        return new RouterOsQueueCleanupResult(removed, remainingOrphans);
    }

    private static string HashFairUseOwner(string username)
    {
        var digest = Convert.ToBase64String(SHA256.HashData(Encoding.UTF8.GetBytes(username)))
            .Replace('+', '-')
            .Replace('/', '_')
            .TrimEnd('=');
        return digest[..16];
    }

    private static bool TryGetFairUseOwner(
        string comment, string ownershipPrefix, out string owner)
    {
        owner = "";
        if (!comment.StartsWith(ownershipPrefix, StringComparison.Ordinal))
            return false;

        var remainder = comment[ownershipPrefix.Length..];
        if (remainder.StartsWith("v2:", StringComparison.Ordinal))
        {
            var encoded = remainder[3..].Split(':', 2)[0];
            if (encoded.Length == 0) return false;
            try { owner = Uri.UnescapeDataString(encoded); }
            catch (UriFormatException) { return false; }
            return owner.Length > 0;
        }

        if (remainder.Length == 0) return false;
        owner = remainder; // Legacy comments contain only the full username.
        return true;
    }

    private static void ValidateDesiredQueue(RouterOsSimpleQueueDesired queue, string ownershipPrefix)
    {
        if (string.IsNullOrWhiteSpace(queue.Name) || queue.Name.Length > 64 ||
            !Regex.IsMatch(queue.Name, @"^[A-Za-z0-9_.:-]+$", RegexOptions.CultureInvariant))
            throw new InvalidDataException("Fair-use queue name is invalid.");
        var parts = queue.Target.Split('/');
        if (parts.Length != 2 || !IPAddress.TryParse(parts[0], out var address) ||
            (address.AddressFamily == System.Net.Sockets.AddressFamily.InterNetwork && parts[1] != "32") ||
            (address.AddressFamily == System.Net.Sockets.AddressFamily.InterNetworkV6 && parts[1] != "128") ||
            (address.AddressFamily is not (System.Net.Sockets.AddressFamily.InterNetwork or System.Net.Sockets.AddressFamily.InterNetworkV6)))
            throw new InvalidDataException("Fair-use queue target must be a single IPv4 /32 or IPv6 /128 host.");
        if (!Regex.IsMatch(queue.MaxLimit, @"^(?:0|[1-9][0-9]{0,5})(?:k|M)/(?:0|[1-9][0-9]{0,5})(?:k|M)$", RegexOptions.CultureInvariant))
            throw new InvalidDataException("Fair-use queue max-limit is invalid.");
        if (queue.Comment.Length is < 1 or > 256 ||
            !queue.Comment.StartsWith(ownershipPrefix, StringComparison.Ordinal) ||
            !queue.Comment.EndsWith(queue.Target, StringComparison.Ordinal))
            throw new InvalidDataException("Fair-use queue ownership comment does not match the tenant, subscriber and target.");
    }

    private static async Task<IReadOnlyList<RouterOsSimpleQueue>> ReadSimpleQueuesAsync(
        RouterCredential router, CancellationToken cancellationToken)
    {
        var rows = await ExecuteAsync(
            router,
            "/queue/simple/print",
            cancellationToken,
            maxRows: 256,
            propertyList: "=.proplist=.id,name,target,max-limit,comment");
        return rows.Select(row => new RouterOsSimpleQueue(
            Required(row, "name", 64),
            Required(row, "target", 64),
            Required(row, "max-limit", 32),
            Optional(row, "comment", 256) ?? "",
            Required(row, ".id", 64))).ToArray();
    }

    private static string Required(
        IReadOnlyDictionary<string, string> row, string key, int maxLength = 128)
    {
        if (!row.TryGetValue(key, out var value) ||
            string.IsNullOrWhiteSpace(value) || value.Length > maxLength)
            throw new InvalidDataException($"RouterOS active-session response is missing a valid {key} value.");
        return value;
    }

    private static string? Optional(
        IReadOnlyDictionary<string, string> row, string key, int maxLength = 128)
    {
        if (!row.TryGetValue(key, out var value) || string.IsNullOrWhiteSpace(value))
            return null;
        return value.Length <= maxLength ? value : throw new InvalidDataException($"RouterOS {key} value exceeded its size limit.");
    }

    private static string ParseCounter(string value)
    {
        if (value.Length > 32 || !value.All(char.IsAsciiDigit))
            throw new InvalidDataException("RouterOS returned an invalid active-session byte counter.");
        return value;
    }

    private static (string BytesIn, string BytesOut) ParseBytePair(string value)
    {
        var parts = value.Split('/');
        if (parts.Length != 2)
            throw new InvalidDataException("RouterOS PPP active session is missing its bytes-in/bytes-out pair.");
        return (ParseCounter(parts[0]), ParseCounter(parts[1]));
    }

    private static Task<IReadOnlyList<IReadOnlyDictionary<string, string>>> ExecuteAsync(
        RouterCredential router,
        string command,
        CancellationToken cancellationToken,
        int maxRows = 32,
        string? propertyList = null) =>
        ExecuteWordsAsync(
            router,
            propertyList is null ? [command] : [command, propertyList],
            cancellationToken,
            maxRows);

    private static async Task<IReadOnlyList<IReadOnlyDictionary<string, string>>> ExecuteWordsAsync(
        RouterCredential router,
        IReadOnlyList<string> words,
        CancellationToken cancellationToken,
        int maxRows = 32)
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
        var login = await ReadReplyAsync(stream, timeout.Token, 32);
        if (login.Trap is not null || !login.Done)
            throw new RouterOsAuthenticationException("RouterOS rejected the local connector credentials.");

        await WriteSentenceAsync(stream, words, timeout.Token);
        var reply = await ReadReplyAsync(stream, timeout.Token, maxRows);
        if (reply.Trap is not null)
            throw new InvalidOperationException("RouterOS rejected the fixed connector request.");

        return reply.Rows;
    }

    private sealed record Reply(
        IReadOnlyList<IReadOnlyDictionary<string, string>> Rows,
        bool Done,
        string? Trap);

    private static async Task<Reply> ReadReplyAsync(
        Stream stream, CancellationToken cancellationToken, int maxRows)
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
                    if (rows.Count > maxRows)
                        throw new RouterOsResponseLimitException("RouterOS active-session snapshot exceeded the bounded row limit.");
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
