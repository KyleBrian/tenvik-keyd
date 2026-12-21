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
public sealed class RouterOsAccessAccountConflictException(string message) : Exception(message) { }
public sealed class RouterOsAccessAccountReadbackException(string message) : Exception(message) { }
public sealed class RouterOsWiringReadbackException(string message) : Exception(message) { }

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

public sealed record RouterOsHotspotSetupChange(string Step, string Action, string? Detail);

/// <summary>The plan profile an account points at, as the platform asked for it.</summary>
public sealed record RouterOsAccessProfileDesired(
    string Name, string RateLimit, int SessionTimeoutSeconds, int SharedUsers);

/// <summary>The profile RouterOS reported after reconciliation.</summary>
public sealed record RouterOsAccessProfile(
    string Name, string RateLimit, int SessionTimeoutSeconds, int SharedUsers);

/// <summary>The account row RouterOS reported after reconciliation.</summary>
public sealed record RouterOsAccessAccountReadback(string Username, bool Disabled, string Comment);

public sealed record RouterOsAccessAccountReconcileResult(
    RouterOsAccessProfile? Profile, RouterOsAccessAccountReadback? Account);

/// <summary>One account row read from /ppp secret or /ip hotspot user.</summary>
public sealed record RouterOsAccessAccountRow(
    string InternalId, string Name, string Profile, bool Disabled, string Comment);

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
    Task<RouterOsAccessAccountReconcileResult> ReconcileAccessAccountAsync(
        RouterCredential router, Guid tenantId, Guid subscriptionId,
        string accessType, RouterOsAccessProfileDesired? profile,
        string username, string state, string? password,
        CancellationToken cancellationToken);
    Task<IReadOnlyList<string>> WireRadiusAsync(
        RouterCredential router, string serverIp, string secret, int coaPort,
        IReadOnlyList<string> services, CancellationToken cancellationToken);
    Task<IReadOnlyList<string>> WireHotspotPortalAsync(
        RouterCredential router, string portalUrl, IReadOnlyList<string> walledGardenHosts,
        CancellationToken cancellationToken);
    Task<IReadOnlyList<RouterOsHotspotSetupChange>> ConfigureHotspotServerAsync(
        RouterCredential router, Guid tenantId, string serverName, string interfaceName,
        string addressCidr, string poolName, string poolRange, string profileName,
        CancellationToken cancellationToken);
}

/// <summary>
/// RouterOS API client for fixed reads and narrowly typed configuration
/// operations. It exposes no arbitrary command method and permits plaintext
/// only on an explicitly approved private LAN target.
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

    /// <summary>
    /// Reconcile one plan profile and one subscriber account on the router.
    ///
    /// Ownership is proven by the exact comment marker; an account that
    /// carries any other comment is never changed or removed. Every write is
    /// followed by a read-back of the same row, and a mismatch is a failure.
    /// </summary>
    public async Task<RouterOsAccessAccountReconcileResult> ReconcileAccessAccountAsync(
        RouterCredential router,
        Guid tenantId,
        Guid subscriptionId,
        string accessType,
        RouterOsAccessProfileDesired? profile,
        string username,
        string state,
        string? password,
        CancellationToken cancellationToken)
    {
        if (tenantId == Guid.Empty || subscriptionId == Guid.Empty)
            throw new InvalidDataException("Access-account ownership identifiers are invalid.");
        if (accessType is not ("pppoe" or "hotspot"))
            throw new InvalidDataException("Access-account type is invalid.");
        if (string.IsNullOrWhiteSpace(username) || username.Length > 128 ||
            !Regex.IsMatch(username, @"^[A-Za-z0-9@._+-]+$", RegexOptions.CultureInvariant))
            throw new InvalidDataException("Access-account username is invalid.");
        if (state is not ("present" or "disabled" or "absent"))
            throw new InvalidDataException("Access-account desired state is invalid.");
        if (state == "present" &&
            (string.IsNullOrEmpty(password) || password.Length > 128 ||
             password.Any(char.IsControl)))
            throw new InvalidDataException("A live access account requires its subscriber password.");
        if (state == "present" && profile is null)
            throw new InvalidDataException("Creating or re-enabling an account requires a plan profile.");

        bool hotspot = accessType == "hotspot";
        string accountPath = hotspot ? "/ip/hotspot/user" : "/ppp/secret";
        string ownershipComment = $"tenvik:sub:{tenantId:D}:{subscriptionId:D}";

        RouterOsAccessProfile? profileReadback = profile is null
            ? null
            : await ReconcileAccessProfileAsync(router, hotspot, profile, cancellationToken);

        var before = await ReadAccessAccountsAsync(router, accountPath, cancellationToken);
        var existing = before.FirstOrDefault(row => row.Name == username);
        if (existing is not null && existing.Comment != ownershipComment)
            throw new RouterOsAccessAccountConflictException(
                $"Account {username} exists on the router but is not owned by this subscription.");

        if (state == "absent")
        {
            if (existing is not null)
                await ExecuteWordsAsync(router,
                    [$"{accountPath}/remove", $"=.id={existing.InternalId}"],
                    cancellationToken, maxRows: 4);
        }
        else
        {
            var words = new List<string>();
            if (existing is null)
            {
                words.Add($"{accountPath}/add");
                words.Add($"=name={username}");
            }
            else
            {
                words.Add($"{accountPath}/set");
                words.Add($"=.id={existing.InternalId}");
            }
            if (profile is not null) words.Add($"=profile={profile.Name}");
            words.Add($"=comment={ownershipComment}");
            words.Add($"=disabled={(state == "disabled" ? "yes" : "no")}");
            if (state == "present") words.Add($"=password={password}");
            await ExecuteWordsAsync(router, words, cancellationToken, maxRows: 4);
        }

        var after = await ReadAccessAccountsAsync(router, accountPath, cancellationToken);
        var final = after.FirstOrDefault(row => row.Name == username);

        if (state == "absent")
        {
            if (final is not null)
                throw new RouterOsAccessAccountReadbackException(
                    "The access account still exists after it was removed.");
            return new RouterOsAccessAccountReconcileResult(profileReadback, null);
        }

        // Disabling an account the router does not have is nothing to do,
        // and matches the direct path's behaviour for a suspended
        // subscriber who was never provisioned locally.
        if (final is null && state == "disabled")
            return new RouterOsAccessAccountReconcileResult(profileReadback, null);

        if (final is null ||
            final.Comment != ownershipComment ||
            (profile is not null && final.Profile != profile.Name) ||
            final.Disabled != (state == "disabled"))
            throw new RouterOsAccessAccountReadbackException(
                "The access account did not match its desired state after read-back.");

        return new RouterOsAccessAccountReconcileResult(
            profileReadback,
            new RouterOsAccessAccountReadback(final.Name, final.Disabled, final.Comment));
    }

    public async Task<IReadOnlyList<string>> WireRadiusAsync(
        RouterCredential router, string serverIp, string secret, int coaPort,
        IReadOnlyList<string> services, CancellationToken cancellationToken)
    {
        var changes = new List<string>();
        var serviceList = services.Distinct().ToList();
        if (serviceList.Count == 0) serviceList = new List<string> { "ppp", "hotspot" };
        const int interimSeconds = 300;

        // radius client
        try
        {
            var clients = await ExecuteWordsAsync(router, ["/radius/print"], cancellationToken);
            var existing = clients.FirstOrDefault(r => r.TryGetValue("address", out var a) && a == serverIp);
            var existingServices = existing != null && existing.TryGetValue("service", out var s)
                ? s.Split(',').Select(x => x.Trim()).Where(x => x.Length > 0).ToList()
                : new List<string>();
            var configured = existingServices.Union(serviceList).Distinct().ToList();
            var serviceValue = string.Join(",", configured);
            if (existing != null && existing.TryGetValue(".id", out var id))
            {
                await ExecuteWordsAsync(router, ["/radius/set", $"=.id={id}", $"=secret={secret}", $"=service={serviceValue}", "=disabled=no"], cancellationToken);
                changes.Add($"radius client: updated {serverIp} services={serviceValue}");
            }
            else
            {
                await ExecuteWordsAsync(router, ["/radius/add", $"=address={serverIp}", $"=secret={secret}", $"=service={serviceValue}"], cancellationToken);
                changes.Add($"radius client: created {serverIp} services={serviceValue}");
            }
        }
        catch (Exception ex) { changes.Add($"radius client: failed {ex.Message}"); }

        if (serviceList.Contains("ppp"))
        {
            try
            {
                await ExecuteWordsAsync(router, ["/ppp/aaa/set", "=use-radius=yes", "=accounting=yes", $"=interim-update={interimSeconds}s"], cancellationToken);
                changes.Add("ppp authentication and accounting: updated");
            }
            catch (Exception ex) { changes.Add($"ppp: failed {ex.Message}"); }
        }

        if (serviceList.Contains("hotspot"))
        {
            try
            {
                var servers = await ExecuteWordsAsync(router, ["/ip/hotspot/server/print"], cancellationToken);
                var profileNames = servers
                    .Select(s => s.TryGetValue("profile", out var p) ? p : null)
                    .Where(p => !string.IsNullOrEmpty(p))
                    .Distinct()
                    .ToList();
                var profiles = await ExecuteWordsAsync(router, ["/ip/hotspot/profile/print"], cancellationToken);
                foreach (var name in profileNames)
                {
                    var profile = profiles.FirstOrDefault(p => p.TryGetValue("name", out var n) && n == name);
                    if (profile != null && profile.TryGetValue(".id", out var pid))
                    {
                        await ExecuteWordsAsync(router, ["/ip/hotspot/profile/set", $"=.id={pid}", "=use-radius=yes", "=radius-accounting=yes", "=radius-interim-update=received"], cancellationToken);
                        changes.Add($"hotspot profile {name}: updated");
                    }
                }
            }
            catch (Exception ex) { changes.Add($"hotspot: failed {ex.Message}"); }
        }

        if (serviceList.Count > 0)
        {
            try
            {
                await ExecuteWordsAsync(router, ["/radius/incoming/set", "=accept=yes", $"=port={coaPort}"], cancellationToken);
                changes.Add($"coa incoming: accept=yes port={coaPort}");
            }
            catch (Exception ex) { changes.Add($"coa: failed {ex.Message}"); }
        }

        // firewall CoA accept
        try
        {
            var rules = await ExecuteWordsAsync(router, ["/ip/firewall/filter/print"], cancellationToken);
            var existing = rules.FirstOrDefault(r =>
                (r.TryGetValue("comment", out var c) && c == "tenvik-coa") ||
                (r.TryGetValue("chain", out var ch) && ch == "input" &&
                 r.TryGetValue("dst-port", out var dp) && dp == coaPort.ToString() &&
                 r.TryGetValue("src-address", out var sa) && sa == serverIp));
            if (existing != null && existing.TryGetValue(".id", out var rid))
            {
                await ExecuteWordsAsync(router, ["/ip/firewall/filter/set", $"=.id={rid}", "=action=accept", "=disabled=no"], cancellationToken);
                changes.Add("firewall CoA accept: updated");
            }
            else
            {
                await ExecuteWordsAsync(router, ["/ip/firewall/filter/add", "=chain=input", "=protocol=tcp", $"=dst-port={coaPort}", $"=src-address={serverIp}", "=action=accept", "=comment=tenvik-coa"], cancellationToken);
                changes.Add("firewall CoA accept: created");
            }
        }
        catch (Exception ex) { changes.Add($"firewall: failed {ex.Message}"); }

        // NAT masquerade
        try
        {
            var servers = await ExecuteWordsAsync(router, ["/ip/hotspot/print"], cancellationToken);
            var server = servers.FirstOrDefault();
            string? poolName = server != null && server.TryGetValue("address-pool", out var pn) ? pn : null;
            if (!string.IsNullOrEmpty(poolName) && poolName != "none")
            {
                string? srcAddress = null;
                string? iface = server != null && server.TryGetValue("interface", out var fi) ? fi : null;
                if (!string.IsNullOrEmpty(iface))
                {
                    var addresses = await ExecuteWordsAsync(router, ["/ip/address/print"], cancellationToken);
                    var addrRow = addresses.FirstOrDefault(r => r.TryGetValue("interface", out var i) && i == iface);
                    if (addrRow != null && addrRow.TryGetValue("address", out var cidr))
                        srcAddress = CidrToNetwork(cidr);
                }
                if (srcAddress == null)
                {
                    var pools = await ExecuteWordsAsync(router, ["/ip/pool/print"], cancellationToken);
                    var pool = pools.FirstOrDefault(p => p.TryGetValue("name", out var n) && n == poolName);
                    if (pool != null && pool.TryGetValue("ranges", out var range))
                    {
                        var firstRange = range.Split(',')[0].Trim();
                        var ip = firstRange;
                        if (firstRange.Contains("-")) ip = firstRange.Split('-')[0].Trim();
                        srcAddress = firstRange.Contains("/") ? CidrToNetwork(ip) : CidrToNetwork(ip + "/24");
                    }
                }
                if (!string.IsNullOrEmpty(srcAddress))
                {
                    var natRules = await ExecuteWordsAsync(router, ["/ip/firewall/nat/print"], cancellationToken);
                    var existing = natRules.FirstOrDefault(r =>
                        (r.TryGetValue("comment", out var c) && c == "tenvik-nat") ||
                        (r.TryGetValue("chain", out var ch) && ch == "srcnat" &&
                         r.TryGetValue("src-address", out var sa) && sa == srcAddress));
                    if (existing != null && existing.TryGetValue(".id", out var nid))
                    {
                        await ExecuteWordsAsync(router, ["/ip/firewall/nat/set", $"=.id={nid}", "=action=masquerade", "=disabled=no"], cancellationToken);
                        changes.Add($"hotspot NAT masquerade: updated {srcAddress}");
                    }
                    else
                    {
                        await ExecuteWordsAsync(router, ["/ip/firewall/nat/add", "=chain=srcnat", $"=src-address={srcAddress}", "=action=masquerade", "=comment=tenvik-nat"], cancellationToken);
                        changes.Add($"hotspot NAT masquerade: created {srcAddress}");
                    }
                }
            }
        }
        catch (Exception ex) { changes.Add($"nat: failed {ex.Message}"); }

        // A successful API write is not proof that RouterOS retained the
        // requested RADIUS configuration. Read the relevant menus back and
        // fail the operation if any required setting is absent.
        var radiusRows = await ExecuteWordsAsync(router, ["/radius/print"], cancellationToken);
        var radiusClient = radiusRows.FirstOrDefault(row =>
            row.TryGetValue("address", out var address) && address == serverIp);
        var configuredServices = radiusClient is not null && radiusClient.TryGetValue("service", out var radiusServiceValue)
            ? radiusServiceValue.Split(',').Select(value => value.Trim()).ToHashSet(StringComparer.Ordinal)
            : new HashSet<string>(StringComparer.Ordinal);
        if (radiusClient is null ||
            IsRouterOsYes(radiusClient, "disabled") ||
            serviceList.Any(service => !configuredServices.Contains(service)))
            throw new RouterOsWiringReadbackException("RouterOS did not confirm the required RADIUS client and services.");

        if (serviceList.Contains("ppp"))
        {
            var pppRows = await ExecuteWordsAsync(router, ["/ppp/aaa/print"], cancellationToken);
            var ppp = pppRows.FirstOrDefault();
            var interim = ppp is not null && ppp.TryGetValue("interim-update", out var interimValue)
                ? ParseRouterOsTimeSeconds(interimValue)
                : 0;
            if (ppp is null ||
                !IsRouterOsYes(ppp, "use-radius") ||
                !IsRouterOsYes(ppp, "accounting") ||
                interim < interimSeconds)
                throw new RouterOsWiringReadbackException("RouterOS did not confirm PPP RADIUS authentication and interim accounting.");
        }

        if (serviceList.Contains("hotspot"))
        {
            var servers = await ExecuteWordsAsync(router, ["/ip/hotspot/server/print"], cancellationToken);
            var profileNames = servers
                .Select(row => row.TryGetValue("profile", out var name) ? name : null)
                .Where(name => !string.IsNullOrWhiteSpace(name))
                .Distinct(StringComparer.Ordinal)
                .ToArray();
            if (profileNames.Length == 0)
                throw new RouterOsWiringReadbackException("No active HotSpot server profile was available for RADIUS verification.");

            var profiles = await ExecuteWordsAsync(router, ["/ip/hotspot/profile/print"], cancellationToken);
            foreach (var profileName in profileNames)
            {
                var profile = profiles.FirstOrDefault(row =>
                    row.TryGetValue("name", out var name) && name == profileName);
                if (profile is null ||
                    !IsRouterOsYes(profile, "use-radius") ||
                    !IsRouterOsYes(profile, "radius-accounting") ||
                    !profile.TryGetValue("radius-interim-update", out var update) ||
                    update != "received")
                    throw new RouterOsWiringReadbackException("RouterOS did not confirm HotSpot RADIUS authentication and accounting.");
            }
        }

        var incomingRows = await ExecuteWordsAsync(router, ["/radius/incoming/print"], cancellationToken);
        var incoming = incomingRows.FirstOrDefault();
        if (incoming is null ||
            !IsRouterOsYes(incoming, "accept") ||
            !incoming.TryGetValue("port", out var incomingPort) ||
            incomingPort != coaPort.ToString())
            throw new RouterOsWiringReadbackException("RouterOS did not confirm the configured CoA listener.");

        return changes;
    }

    public async Task<IReadOnlyList<string>> WireHotspotPortalAsync(
        RouterCredential router, string portalUrl, IReadOnlyList<string> walledGardenHosts,
        CancellationToken cancellationToken)
    {
        var changes = new List<string>();
        // build login html
        var loginHtml = BuildRouterOsLoginHtml(portalUrl, ""); // routerId unknown here; cloud passes via input? input only has portalUrl
        // Actually routerId needed. The cloud hotspot-portal route passes routerId? No, input has tenantId, portalUrl, walledGardenHosts only.
        // We'll leave routerId empty for now; better to include routerId in input. But protocol input doesn't have routerId.
        // The .NET connector knows router.RouterId (Guid). Use that.
        loginHtml = BuildRouterOsLoginHtml(portalUrl, router.RouterId.ToString());

        var hotspotServers = await ExecuteWordsAsync(router, ["/ip/hotspot/print"], cancellationToken);
        if (hotspotServers.Count == 0)
            throw new RouterOsWiringReadbackException("No HotSpot server is configured on this router.");

        var files = await ExecuteWordsAsync(router, ["/file/print"], cancellationToken);
        var hasFlash = files.Any(r => r.TryGetValue("name", out var n) && n == "flash");
        var directory = hasFlash ? "flash/tenvik-portal" : "hotspot";
        var directoryExists = files.Any(r => r.TryGetValue("name", out var n) && n == directory);
        if (!directoryExists && hasFlash)
        {
            try
            {
                await ExecuteWordsAsync(router, ["/file/add", $"=name={directory}", "=type=directory"], cancellationToken);
                changes.Add($"portal directory: created {directory}");
            }
            catch
            {
                directory = "hotspot";
                changes.Add($"portal directory: unchanged {directory}");
            }
        }
        else
        {
            changes.Add($"portal directory: unchanged {directory}");
        }

        var loginFileName = $"{directory}/login.html";
        var currentFiles = await ExecuteWordsAsync(router, ["/file/print"], cancellationToken);
        var loginFile = currentFiles.FirstOrDefault(r => r.TryGetValue("name", out var n) && n == loginFileName);
        if (loginFile != null && loginFile.TryGetValue(".id", out var fid))
        {
            await ExecuteWordsAsync(router, ["/file/set", $"=.id={fid}", $"=contents={loginHtml}"], cancellationToken);
            changes.Add($"portal login page: updated {loginFileName}");
        }
        else
        {
            await ExecuteWordsAsync(router, ["/file/add", $"=name={loginFileName}", $"=contents={loginHtml}", "=type=file"], cancellationToken);
            changes.Add($"portal login page: created {loginFileName}");
        }

        // walled garden
        var garden = await ExecuteWordsAsync(router, ["/ip/hotspot/walled-garden/print"], cancellationToken);
        foreach (var host in walledGardenHosts)
        {
            var already = garden.Any(r => r.TryGetValue("dst-host", out var dh) && dh == host);
            if (already)
            {
                changes.Add($"walled garden: unchanged {host}");
                continue;
            }
            await ExecuteWordsAsync(router, ["/ip/hotspot/walled-garden/add", $"=dst-host={host}"], cancellationToken);
            changes.Add($"walled garden: created {host}");
        }

        // profiles
        var profiles = await ExecuteWordsAsync(router, ["/ip/hotspot/profile/print"], cancellationToken);
        var profileNames = hotspotServers
            .Select(s => s.TryGetValue("profile", out var p) ? p.Trim() : "")
            .Where(p => p.Length > 0)
            .Distinct()
            .ToList();
        if (profileNames.Count == 0) profileNames.Add("default");

        foreach (var profileName in profileNames)
        {
            var profile = profiles.FirstOrDefault(p => p.TryGetValue("name", out var n) && n == profileName);
            if (profile == null || !profile.TryGetValue(".id", out var pid))
                throw new RouterOsWiringReadbackException("An active HotSpot server references a missing profile.");
            var loginMethods = new HashSet<string>(
                (profile.TryGetValue("login-by", out var lb) ? lb : "")
                    .Split(',')
                    .Select(x => x.Trim())
                    .Where(x => x.Length > 0));
            foreach (var m in new[] { "mac-cookie", "cookie", "http-chap" }) loginMethods.Add(m);
            var wanted = new Dictionary<string, string>
            {
                ["login-by"] = string.Join(",", loginMethods),
                ["http-cookie-lifetime"] = "72h",
                ["html-directory-override"] = directory,
            };
            if (profile.ContainsKey("add-mac-cookie")) wanted["add-mac-cookie"] = "yes";
            if (profile.ContainsKey("mac-cookie-timeout")) wanted["mac-cookie-timeout"] = "72h";
            var differences = wanted.Where(kv =>
                !profile.TryGetValue(kv.Key, out var cur) || cur != kv.Value).ToList();
            if (differences.Count == 0)
            {
                changes.Add($"hotspot profile: unchanged {profileName}");
                continue;
            }
            var words = new List<string> { "/ip/hotspot/profile/set", $"=.id={pid}" };
            foreach (var kv in differences) words.Add($"={kv.Key}={kv.Value}");
            await ExecuteWordsAsync(router, words, cancellationToken);
            changes.Add($"hotspot profile: updated {profileName}");
        }

        // Confirm the local login page, every requested walled-garden host,
        // and every active HotSpot profile after the writes have completed.
        var finalFiles = await ExecuteWordsAsync(router, ["/file/print"], cancellationToken);
        if (!finalFiles.Any(row => row.TryGetValue("name", out var name) && name == loginFileName))
            throw new RouterOsWiringReadbackException("RouterOS did not confirm the local Tenvik login page.");

        var finalGarden = await ExecuteWordsAsync(router, ["/ip/hotspot/walled-garden/print"], cancellationToken);
        var finalHosts = finalGarden
            .Where(row => row.TryGetValue("dst-host", out _))
            .Select(row => row["dst-host"])
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
        if (walledGardenHosts.Any(host => !finalHosts.Contains(host)))
            throw new RouterOsWiringReadbackException("RouterOS did not confirm every required walled-garden host.");

        var finalProfiles = await ExecuteWordsAsync(router, ["/ip/hotspot/profile/print"], cancellationToken);
        foreach (var profileName in profileNames)
        {
            var profile = finalProfiles.FirstOrDefault(row =>
                row.TryGetValue("name", out var name) && name == profileName);
            var loginMethods = profile is not null && profile.TryGetValue("login-by", out var methods)
                ? methods.Split(',').Select(value => value.Trim()).ToHashSet(StringComparer.Ordinal)
                : new HashSet<string>(StringComparer.Ordinal);
            if (profile is null ||
                !loginMethods.Contains("mac-cookie") ||
                !loginMethods.Contains("cookie") ||
                !loginMethods.Contains("http-chap") ||
                !profile.TryGetValue("html-directory-override", out var htmlDirectory) ||
                htmlDirectory != directory ||
                !profile.TryGetValue("http-cookie-lifetime", out var cookieLifetime) ||
                ParseRouterOsTimeSeconds(cookieLifetime) < 72 * 60 * 60)
                throw new RouterOsWiringReadbackException("RouterOS did not confirm the Tenvik HotSpot profile settings.");
        }

        return changes;
    }

    private static bool IsRouterOsYes(IReadOnlyDictionary<string, string> row, string key) =>
        row.TryGetValue(key, out var value) &&
        (string.Equals(value, "yes", StringComparison.OrdinalIgnoreCase) ||
         string.Equals(value, "true", StringComparison.OrdinalIgnoreCase));

    private static int ParseRouterOsTimeSeconds(string value)
    {
        if (int.TryParse(value, out var seconds)) return Math.Max(0, seconds);
        if (TimeSpan.TryParse(value, System.Globalization.CultureInfo.InvariantCulture, out var duration))
            return Math.Max(0, (int)duration.TotalSeconds);
        int total = 0;
        foreach (Match match in Regex.Matches(value, @"(\d+)([wdhms])", RegexOptions.CultureInvariant))
        {
            int amount = int.Parse(match.Groups[1].Value, System.Globalization.CultureInfo.InvariantCulture);
            total += amount * (match.Groups[2].Value[0] switch
            {
                'w' => 7 * 24 * 60 * 60,
                'd' => 24 * 60 * 60,
                'h' => 60 * 60,
                'm' => 60,
                's' => 1,
                _ => 0
            });
        }
        return total;
    }

    private static string CidrToNetwork(string cidr)
    {
        var trimmed = cidr.Trim();
        var slash = trimmed.IndexOf('/');
        if (slash < 0) return null!;
        var ip = trimmed[..slash];
        if (!int.TryParse(trimmed[(slash + 1)..], out var prefix)) return null!;
        if (prefix < 0 || prefix > 32) return null!;
        var octets = ip.Split('.');
        if (octets.Length != 4) return null!;
        var nums = new int[4];
        for (int i = 0; i < 4; i++)
        {
            if (!int.TryParse(octets[i], out nums[i]) || nums[i] < 0 || nums[i] > 255) return null!;
        }
        uint value = ((uint)nums[0] << 24) | ((uint)nums[1] << 16) | ((uint)nums[2] << 8) | (uint)nums[3];
        uint mask = prefix == 0 ? 0 : (0xFFFFFFFFu << (32 - prefix));
        uint network = value & mask;
        return $"{(network >> 24) & 0xFF}.{(network >> 16) & 0xFF}.{(network >> 8) & 0xFF}.{network & 0xFF}/{prefix}";
    }

    private static string BuildRouterOsLoginHtml(string portalUrl, string routerId)
    {
        return $"<!doctype html>\n<html lang=\"en\">\n<head>\n  <meta charset=\"utf-8\">\n  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n  <title>Connecting to WiFi</title>\n</head>\n<body>\n  <p>Connecting to your WiFi provider…</p>\n  <form name=\"redirect\" action=\"{portalUrl}\" method=\"get\">\n    <input type=\"hidden\" name=\"routerId\" value=\"{routerId}\">\n    <input type=\"hidden\" name=\"link-login\" value=\"$(link-login-only-esc)\">\n    <input type=\"hidden\" name=\"link-orig\" value=\"$(link-orig-esc)\">\n    <input type=\"hidden\" name=\"chap-id\" value=\"$(chap-id-esc)\">\n    <input type=\"hidden\" name=\"chap-challenge\" value=\"$(chap-challenge-esc)\">\n    <input type=\"hidden\" name=\"mac\" value=\"$(mac-esc)\">\n    <input type=\"hidden\" name=\"ip\" value=\"$(ip-esc)\">\n    <input type=\"hidden\" name=\"username\" value=\"$(username-esc)\">\n  </form>\n  <noscript><p>Enable JavaScript and reload to continue.</p></noscript>\n  <script>document.forms.redirect.submit();</script>\n</body>\n</html>";
    }

    private static async Task<RouterOsAccessProfile> ReconcileAccessProfileAsync(
        RouterCredential router,
        bool hotspot,
        RouterOsAccessProfileDesired desired,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(desired.Name) || desired.Name.Length > 64 ||
            !Regex.IsMatch(desired.Name, @"^[A-Za-z0-9 ._:-]+$", RegexOptions.CultureInvariant))
            throw new InvalidDataException("Plan profile name is invalid.");
        if (!Regex.IsMatch(desired.RateLimit,
                @"^(?:0|[1-9][0-9]{0,5})(?:k|M)/(?:0|[1-9][0-9]{0,5})(?:k|M)$",
                RegexOptions.CultureInvariant))
            throw new InvalidDataException("Plan profile rate limit is invalid.");
        if (desired.SessionTimeoutSeconds is < 0 or > 86400 || desired.SharedUsers is < 1 or > 64)
            throw new InvalidDataException("Plan profile timeout or shared-user count is invalid.");

        string path = hotspot ? "/ip/hotspot/user/profile" : "/ppp/profile";
        string properties = hotspot
            ? "=.proplist=.id,name,rate-limit,session-timeout,shared-users"
            : "=.proplist=.id,name,rate-limit,idle-timeout";

        var rows = await ExecuteAsync(router, $"{path}/print", cancellationToken,
            maxRows: 256, propertyList: properties);
        var existing = rows.FirstOrDefault(row =>
            row.TryGetValue("name", out var name) && name == desired.Name);

        var words = new List<string>();
        if (existing is null)
        {
            words.Add($"{path}/add");
            words.Add($"=name={desired.Name}");
        }
        else
        {
            if (!existing.TryGetValue(".id", out var id) || string.IsNullOrWhiteSpace(id))
                throw new RouterOsAccessAccountReadbackException(
                    "RouterOS returned a plan profile without an id.");
            words.Add($"{path}/set");
            words.Add($"=.id={id}");
        }
        words.Add($"=rate-limit={desired.RateLimit}");
        if (hotspot)
        {
            words.Add($"=session-timeout={desired.SessionTimeoutSeconds}s");
            words.Add($"=shared-users={desired.SharedUsers}");
        }
        else
        {
            words.Add($"=idle-timeout={desired.SessionTimeoutSeconds}s");
            words.Add("=only-one=yes");
        }
        await ExecuteWordsAsync(router, words, cancellationToken, maxRows: 4);

        var after = await ExecuteAsync(router, $"{path}/print", cancellationToken,
            maxRows: 256, propertyList: properties);
        var row = after.FirstOrDefault(candidate =>
            candidate.TryGetValue("name", out var name) && name == desired.Name);

        if (row is null ||
            !row.TryGetValue("rate-limit", out var rate) ||
            rate != desired.RateLimit)
            throw new RouterOsAccessAccountReadbackException(
                "The plan profile rate limit did not match after read-back.");

        string timeoutProperty = hotspot ? "session-timeout" : "idle-timeout";
        int timeout = 0;
        if (row.TryGetValue(timeoutProperty, out var timeoutValue))
        {
            if (!TryParseRouterOsDuration(timeoutValue, out timeout))
                throw new RouterOsAccessAccountReadbackException(
                    "The plan profile timeout could not be read back.");
        }
        else if (desired.SessionTimeoutSeconds != 0)
        {
            throw new RouterOsAccessAccountReadbackException(
                "The plan profile timeout was missing from the read-back.");
        }

        if (timeout != desired.SessionTimeoutSeconds)
            throw new RouterOsAccessAccountReadbackException(
                "The plan profile timeout did not match after read-back.");

        int sharedUsers = desired.SharedUsers;
        if (hotspot)
        {
            // RouterOS omits properties left at their default, so a missing
            // shared-users means one device rather than a missing read-back.
            if (row.TryGetValue("shared-users", out var shared) && !int.TryParse(shared, out sharedUsers))
                throw new RouterOsAccessAccountReadbackException(
                    "The hotspot shared-user count could not be read back.");
            if (sharedUsers != desired.SharedUsers)
                throw new RouterOsAccessAccountReadbackException(
                    "The hotspot shared-user count did not match after read-back.");
        }

        return new RouterOsAccessProfile(
            desired.Name, rate, desired.SessionTimeoutSeconds, sharedUsers);
    }

    private static async Task<IReadOnlyList<RouterOsAccessAccountRow>> ReadAccessAccountsAsync(
        RouterCredential router, string accountPath, CancellationToken cancellationToken)
    {
        var rows = await ExecuteAsync(router, $"{accountPath}/print", cancellationToken,
            maxRows: 256,
            propertyList: "=.proplist=.id,name,profile,disabled,comment");

        return rows.Select(row => new RouterOsAccessAccountRow(
            Required(row, ".id", 128),
            Required(row, "name", 128),
            Optional(row, "profile", 64) ?? "default",
            string.Equals(Optional(row, "disabled", 8) ?? "no", "yes", StringComparison.OrdinalIgnoreCase),
            Optional(row, "comment", 256) ?? "")).ToArray();
    }

    /// <summary>
    /// RouterOS echoes durations as combinations of w/d/h/m/s, or as a bare
    /// number of seconds. Anything else is not a duration this connector can
    /// verify, and verification is the point of the read-back.
    /// </summary>
    private static bool TryParseRouterOsDuration(string value, out int seconds)
    {
        seconds = 0;
        string trimmed = value.Trim();
        if (trimmed.Length == 0 || trimmed.Equals("none", StringComparison.OrdinalIgnoreCase))
            return true;

        int total = 0;
        int number = 0;
        bool hasNumber = false;
        foreach (char ch in trimmed)
        {
            if (char.IsAsciiDigit(ch))
            {
                number = number * 10 + (ch - '0');
                if (number > 10_000_000) return false;
                hasNumber = true;
                continue;
            }

            if (!hasNumber) return false;
            int multiplier = char.ToLowerInvariant(ch) switch
            {
                's' => 1,
                'm' => 60,
                'h' => 3600,
                'd' => 86400,
                'w' => 604800,
                _ => 0
            };
            if (multiplier == 0) return false;
            total += number * multiplier;
            number = 0;
            hasNumber = false;
        }

        if (hasNumber) total += number;
        seconds = total;
        return true;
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

    public async Task<IReadOnlyList<RouterOsHotspotSetupChange>> ConfigureHotspotServerAsync(
        RouterCredential router, Guid tenantId, string serverName, string interfaceName,
        string addressCidr, string poolName, string poolRange, string profileName,
        CancellationToken cancellationToken)
    {
        static bool ValidName(string value) => value.Length is > 0 and <= 48 &&
            value.All(ch => char.IsAsciiLetterOrDigit(ch) || ch is '.' or '_' or '-');
        if (tenantId == Guid.Empty || !ValidName(serverName) || !ValidName(interfaceName) ||
            !ValidName(poolName) || !ValidName(profileName))
            throw new InvalidDataException("HotSpot setup names or tenant identity are invalid.");
        var cidr = addressCidr.Split('/');
        var range = poolRange.Split('-');
        if (cidr.Length != 2 || cidr[1] != "24" || range.Length != 2 ||
            !IPAddress.TryParse(cidr[0], out var gatewayIp) || gatewayIp.AddressFamily != System.Net.Sockets.AddressFamily.InterNetwork ||
            !IPAddress.TryParse(range[0], out var startIp) || startIp.AddressFamily != System.Net.Sockets.AddressFamily.InterNetwork ||
            !IPAddress.TryParse(range[1], out var endIp) || endIp.AddressFamily != System.Net.Sockets.AddressFamily.InterNetwork)
            throw new InvalidDataException("HotSpot gateway and pool must be valid IPv4 /24 values.");
        var gatewayBytes = gatewayIp.GetAddressBytes();
        var startBytes = startIp.GetAddressBytes();
        var endBytes = endIp.GetAddressBytes();
        if (!gatewayBytes.Take(3).SequenceEqual(startBytes.Take(3)) ||
            !gatewayBytes.Take(3).SequenceEqual(endBytes.Take(3)) ||
            startBytes.AsSpan().SequenceCompareTo(endBytes) > 0)
            throw new InvalidDataException("HotSpot customer range must be ordered and inside the gateway /24 subnet.");
        var networkCidr = $"{gatewayBytes[0]}.{gatewayBytes[1]}.{gatewayBytes[2]}.0/24";
        var gateway = cidr[0];
        var changes = new List<RouterOsHotspotSetupChange>();
        void AddChange(string step, string action, string? detail = null) =>
            changes.Add(new RouterOsHotspotSetupChange(step, action, detail));

        var interfaces = await ExecuteAsync(router, "/interface/print", cancellationToken,
            propertyList: "=.proplist=name,type");
        var iface = interfaces.FirstOrDefault(row => Optional(row, "name", 48) == interfaceName);
        if (iface is null || Optional(iface, "type", 32)?.Equals("bridge", StringComparison.OrdinalIgnoreCase) != true)
            throw new RouterOsWiringReadbackException("The selected HotSpot interface is missing or is not a bridge.");

        var addresses = await ExecuteAsync(router, "/ip/address/print", cancellationToken, 512,
            "=.proplist=.id,address,interface,comment");
        if (addresses.Any(row => Optional(row, "interface", 48) == interfaceName &&
            Optional(row, "address", 64)?.Split('/')[0] == router.Host.Trim()))
            throw new RouterOsWiringReadbackException("The selected bridge already carries the connector management address.");
        var address = addresses.FirstOrDefault(row => Optional(row, "address", 64) == addressCidr);
        if (address is not null && Optional(address, "interface", 48) != interfaceName)
            throw new RouterOsWiringReadbackException("The requested gateway address is already assigned to another interface.");
        if (address is null)
        {
            await ExecuteWordsAsync(router, ["/ip/address/add", $"=address={addressCidr}", $"=interface={interfaceName}", "=comment=Tenvik HotSpot gateway"], cancellationToken);
            AddChange("gateway address", "created", $"{addressCidr} on {interfaceName}");
        }
        else AddChange("gateway address", "unchanged", addressCidr);

        var pools = await ExecuteAsync(router, "/ip/pool/print", cancellationToken, 256,
            "=.proplist=.id,name,ranges,comment");
        var pool = pools.FirstOrDefault(row => Optional(row, "name", 48) == poolName);
        if (pool is not null && Optional(pool, "ranges", 128) != poolRange)
            throw new RouterOsWiringReadbackException($"IP pool {poolName} already exists with a different range; it was not changed.");
        if (pool is null)
        {
            await ExecuteWordsAsync(router, ["/ip/pool/add", $"=name={poolName}", $"=ranges={poolRange}", "=comment=Tenvik HotSpot customers"], cancellationToken);
            AddChange("address pool", "created", $"{poolName} — {poolRange}");
        }
        else AddChange("address pool", "unchanged", poolName);

        var dhcpServers = await ExecuteAsync(router, "/ip/dhcp-server/print", cancellationToken, 256,
            "=.proplist=.id,name,interface,address-pool,disabled");
        var dhcp = dhcpServers.FirstOrDefault(row => Optional(row, "interface", 48) == interfaceName);
        if (dhcp is not null && Optional(dhcp, "address-pool", 48) != poolName)
            throw new RouterOsWiringReadbackException("A DHCP server already exists on this bridge with a different address pool; it was not changed.");
        if (dhcp is null)
        {
            await ExecuteWordsAsync(router, ["/ip/dhcp-server/add", $"=name={serverName}-dhcp", $"=interface={interfaceName}", $"=address-pool={poolName}", "=disabled=no"], cancellationToken);
            AddChange("DHCP server", "created", $"{serverName}-dhcp on {interfaceName}");
        }
        else if (Optional(dhcp, "disabled", 8) is "yes" or "true")
            throw new RouterOsWiringReadbackException("The existing DHCP server on this bridge is disabled; it was not enabled automatically.");
        else AddChange("DHCP server", "unchanged", $"{serverName}-dhcp on {interfaceName}");

        var dhcpNetworks = await ExecuteAsync(router, "/ip/dhcp-server/network/print", cancellationToken, 256,
            "=.proplist=.id,address,gateway,dns-server");
        var dhcpNetwork = dhcpNetworks.FirstOrDefault(row => Optional(row, "address", 64) == networkCidr);
        if (dhcpNetwork is not null && (Optional(dhcpNetwork, "gateway", 64) != gateway || Optional(dhcpNetwork, "dns-server", 128) != gateway))
            throw new RouterOsWiringReadbackException("The DHCP network already exists with a different gateway or DNS server; it was not changed.");
        if (dhcpNetwork is null)
        {
            await ExecuteWordsAsync(router, ["/ip/dhcp-server/network/add", $"=address={networkCidr}", $"=gateway={gateway}", $"=dns-server={gateway}"], cancellationToken);
            AddChange("DHCP network", "created", $"{networkCidr} gateway {gateway}");
        }
        else AddChange("DHCP network", "unchanged", networkCidr);

        var profiles = await ExecuteAsync(router, "/ip/hotspot/profile/print", cancellationToken, 256,
            "=.proplist=.id,name,hotspot-address,dns-name,login-by,use-radius,radius-accounting");
        var profile = profiles.FirstOrDefault(row => Optional(row, "name", 48) == profileName);
        var radiusRows = await ExecuteAsync(router, "/radius/print", cancellationToken, 64,
            "=.proplist=.id,disabled,service");
        var useRadius = radiusRows.Any(row => Optional(row, "disabled", 8) is not ("yes" or "true"));
        if (profile is null)
        {
            await ExecuteWordsAsync(router, ["/ip/hotspot/profile/add", $"=name={profileName}", $"=hotspot-address={gateway}", "=dns-name=wifi.local", "=login-by=http-chap,cookie,mac-cookie", $"=use-radius={(useRadius ? "yes" : "no")}", $"=radius-accounting={(useRadius ? "yes" : "no")}"], cancellationToken);
            AddChange("HotSpot server profile", "created", profileName);
        }
        else if (Optional(profile, "hotspot-address", 64) != gateway)
            throw new RouterOsWiringReadbackException($"HotSpot profile {profileName} already exists with a different gateway address; it was not changed.");
        else AddChange("HotSpot server profile", "unchanged", profileName);

        var servers = await ExecuteAsync(router, "/ip/hotspot/print", cancellationToken, 256,
            "=.proplist=.id,name,interface,address-pool,profile,disabled");
        var server = servers.FirstOrDefault(row => Optional(row, "name", 48) == serverName);
        if (server is not null && (Optional(server, "interface", 48) != interfaceName ||
            Optional(server, "address-pool", 48) != poolName || Optional(server, "profile", 48) != profileName))
            throw new RouterOsWiringReadbackException($"HotSpot server {serverName} exists with different settings; it was not changed.");
        if (server is null)
        {
            await ExecuteWordsAsync(router, ["/ip/hotspot/add", $"=name={serverName}", $"=interface={interfaceName}", $"=address-pool={poolName}", $"=profile={profileName}", "=disabled=no", $"=comment=tenvik:hotspot:{tenantId:D}"], cancellationToken);
            AddChange("HotSpot server", "created", $"{serverName} on {interfaceName}, pool {poolName}, profile {profileName}");
        }
        else if (Optional(server, "disabled", 8) is "yes" or "true")
            throw new RouterOsWiringReadbackException("The existing HotSpot server is disabled; it was not enabled automatically.");
        else AddChange("HotSpot server", "unchanged", $"{serverName} on {interfaceName}");

        var finalServers = await ExecuteAsync(router, "/ip/hotspot/print", cancellationToken, 256,
            "=.proplist=name,interface,address-pool,profile,disabled");
        var finalServer = finalServers.FirstOrDefault(row => Optional(row, "name", 48) == serverName);
        if (finalServer is null || Optional(finalServer, "interface", 48) != interfaceName ||
            Optional(finalServer, "address-pool", 48) != poolName || Optional(finalServer, "profile", 48) != profileName ||
            Optional(finalServer, "disabled", 8) is "yes" or "true")
            throw new RouterOsWiringReadbackException("RouterOS did not confirm the complete enabled HotSpot server configuration.");

        var finalAddress = (await ExecuteAsync(router, "/ip/address/print", cancellationToken, 512,
            "=.proplist=address,interface")).FirstOrDefault(row => Optional(row, "address", 64) == addressCidr);
        var finalPool = (await ExecuteAsync(router, "/ip/pool/print", cancellationToken, 256,
            "=.proplist=name,ranges")).FirstOrDefault(row => Optional(row, "name", 48) == poolName);
        var finalDhcp = (await ExecuteAsync(router, "/ip/dhcp-server/print", cancellationToken, 256,
            "=.proplist=name,interface,address-pool,disabled")).FirstOrDefault(row => Optional(row, "interface", 48) == interfaceName);
        var finalNetwork = (await ExecuteAsync(router, "/ip/dhcp-server/network/print", cancellationToken, 256,
            "=.proplist=address,gateway,dns-server")).FirstOrDefault(row => Optional(row, "address", 64) == networkCidr);
        var finalProfile = (await ExecuteAsync(router, "/ip/hotspot/profile/print", cancellationToken, 256,
            "=.proplist=name,hotspot-address,dns-name,login-by,use-radius,radius-accounting")).FirstOrDefault(row => Optional(row, "name", 48) == profileName);
        var loginMethods = (Optional(finalProfile ?? new Dictionary<string, string>(), "login-by", 128) ?? "")
            .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        if (finalAddress is null || Optional(finalAddress, "interface", 48) != interfaceName ||
            finalPool is null || Optional(finalPool, "ranges", 128) != poolRange ||
            finalDhcp is null || Optional(finalDhcp, "address-pool", 48) != poolName ||
            Optional(finalDhcp, "disabled", 8) is "yes" or "true" ||
            finalNetwork is null || Optional(finalNetwork, "gateway", 64) != gateway ||
            Optional(finalNetwork, "dns-server", 128) != gateway ||
            finalProfile is null || Optional(finalProfile, "hotspot-address", 64) != gateway ||
            Optional(finalProfile, "dns-name", 128) != "wifi.local" ||
            !loginMethods.Contains("http-chap", StringComparer.Ordinal) ||
            !loginMethods.Contains("cookie", StringComparer.Ordinal) ||
            !loginMethods.Contains("mac-cookie", StringComparer.Ordinal) ||
            (Optional(finalProfile, "use-radius", 8) is "yes" or "true") != useRadius ||
            (Optional(finalProfile, "radius-accounting", 8) is "yes" or "true") != useRadius)
            throw new RouterOsWiringReadbackException("RouterOS did not confirm the complete gateway, pool, DHCP, profile and enabled HotSpot server configuration.");

        AddChange("read back", "unchanged", "gateway, pool, DHCP server/network, HotSpot profile and server match the requested configuration");
        return changes;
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
