using System.Security.AccessControl;
using System.Security.Principal;

namespace Tenvik.RouterConnector.Worker.Storage;

/// <summary>
/// Provisions and verifies a narrow DACL. Provisioning must be performed by an
/// elevated installer; the service itself only verifies and fails closed.
/// </summary>
public static class StoragePermissions
{
    private static readonly SecurityIdentifier SystemSid = new(WellKnownSidType.LocalSystemSid, null);
    private static readonly SecurityIdentifier AdministratorsSid = new(WellKnownSidType.BuiltinAdministratorsSid, null);

    public static SecurityIdentifier ResolveServiceSid()
    {
        EnsureWindows();
        return (SecurityIdentifier)new NTAccount(@"NT SERVICE\Tenvik RouterOS Connector")
            .Translate(typeof(SecurityIdentifier));
    }

    /// <summary>Called by a future elevated installer after registering the service with an unrestricted service SID.</summary>
    public static void ProvisionDirectory(string directoryPath, SecurityIdentifier serviceSid)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(directoryPath);
        ArgumentNullException.ThrowIfNull(serviceSid);
        EnsureWindows();
        VerifyCurrentProcessIsProvisioner();

        if (Directory.Exists(directoryPath))
        {
            if ((new DirectoryInfo(directoryPath).Attributes & FileAttributes.ReparsePoint) != 0)
                throw new UnauthorizedAccessException("Connector storage cannot be provisioned through a reparse point.");

            try
            {
                VerifyDirectory(directoryPath, serviceSid);
                return;
            }
            catch (UnauthorizedAccessException)
            {
                if (Directory.EnumerateFileSystemEntries(directoryPath).Any())
                    throw new UnauthorizedAccessException(
                        "Refusing to replace an unsafe storage DACL while the directory contains data.");
            }
        }
        else
        {
            Directory.CreateDirectory(directoryPath);
        }

        var security = new DirectorySecurity();
        security.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);
        security.SetOwner(AdministratorsSid);
        AddFullControl(security, serviceSid);
        AddFullControl(security, SystemSid);
        AddFullControl(security, AdministratorsSid);
        new DirectoryInfo(directoryPath).SetAccessControl(security);
        VerifyDirectory(directoryPath, serviceSid);
    }

    public static void VerifyDirectory(string directoryPath, SecurityIdentifier serviceSid)
    {
        EnsureWindows();
        if (!Directory.Exists(directoryPath))
            throw new DirectoryNotFoundException("Protected connector storage has not been provisioned.");

        var directory = new DirectoryInfo(directoryPath);
        if ((directory.Attributes & FileAttributes.ReparsePoint) != 0)
            throw new UnauthorizedAccessException("Connector storage cannot be a reparse point.");

        DirectorySecurity security = directory.GetAccessControl(AccessControlSections.Owner | AccessControlSections.Access);
        VerifyOwner(security.GetOwner(typeof(SecurityIdentifier)) as SecurityIdentifier, serviceSid, allowServiceOwner: false);
        if (!security.AreAccessRulesProtected)
            throw new UnauthorizedAccessException("Connector storage DACL must disable inheritance.");

        VerifyRules(security.GetAccessRules(true, true, typeof(SecurityIdentifier)), serviceSid, allowInherited: false);
    }

    internal static void SetProvisionedFileOwnerToAdministrators(string filePath)
    {
        EnsureWindows();
        if (!File.Exists(filePath))
            throw new FileNotFoundException("Provisioned connector file does not exist.", filePath);

        FileSecurity security = new FileInfo(filePath).GetAccessControl(AccessControlSections.Owner);
        security.SetOwner(AdministratorsSid);
        new FileInfo(filePath).SetAccessControl(security);
    }

    public static void VerifyFile(string filePath, SecurityIdentifier serviceSid)
    {
        EnsureWindows();
        if (!File.Exists(filePath))
            throw new FileNotFoundException("Protected connector file does not exist.", filePath);

        var file = new FileInfo(filePath);
        if ((file.Attributes & FileAttributes.ReparsePoint) != 0)
            throw new UnauthorizedAccessException("Protected connector files cannot be reparse points.");

        FileSecurity security = file.GetAccessControl(AccessControlSections.Owner | AccessControlSections.Access);
        VerifyOwner(security.GetOwner(typeof(SecurityIdentifier)) as SecurityIdentifier, serviceSid, allowServiceOwner: true);
        VerifyRules(security.GetAccessRules(true, true, typeof(SecurityIdentifier)), serviceSid, allowInherited: true);
    }

    public static void VerifyCurrentProcessIsService(SecurityIdentifier serviceSid)
    {
        EnsureWindows();
        using WindowsIdentity identity = WindowsIdentity.GetCurrent();
        bool isServiceIdentity = identity.User?.Equals(serviceSid) == true ||
            identity.Groups?.OfType<SecurityIdentifier>().Any(group => group.Equals(serviceSid)) == true;

        if (!isServiceIdentity)
            throw new UnauthorizedAccessException("Connector storage may only be opened by the registered Tenvik service identity.");
    }

    public static void VerifyCurrentProcessIsProvisioner()
    {
        EnsureWindows();
        using WindowsIdentity identity = WindowsIdentity.GetCurrent();
        bool isSystem = identity.User?.Equals(SystemSid) == true;
        bool isAdministrator = new WindowsPrincipal(identity).IsInRole(AdministratorsSid);

        if (!isSystem && !isAdministrator)
            throw new UnauthorizedAccessException("Initial connector provisioning requires an elevated administrator or SYSTEM identity.");
    }

    private static void VerifyOwner(SecurityIdentifier? owner, SecurityIdentifier serviceSid, bool allowServiceOwner)
    {
        bool allowed = owner?.Equals(SystemSid) == true ||
            owner?.Equals(AdministratorsSid) == true ||
            (allowServiceOwner && owner?.Equals(serviceSid) == true);

        if (!allowed)
            throw new UnauthorizedAccessException("Connector storage owner is not an approved service or recovery principal.");
    }

    private static void VerifyRules(AuthorizationRuleCollection rules, SecurityIdentifier serviceSid, bool allowInherited)
    {
        var expected = new HashSet<SecurityIdentifier> { serviceSid, SystemSid, AdministratorsSid };
        var found = new HashSet<SecurityIdentifier>();

        foreach (FileSystemAccessRule rule in rules)
        {
            if (rule.IdentityReference is not SecurityIdentifier sid ||
                !expected.Contains(sid) ||
                rule.AccessControlType != AccessControlType.Allow ||
                (!allowInherited && rule.IsInherited))
                throw new UnauthorizedAccessException("Connector storage contains an unexpected or unsafe ACL entry.");

            if ((rule.FileSystemRights & FileSystemRights.FullControl) != FileSystemRights.FullControl)
                throw new UnauthorizedAccessException("Connector storage principals must have full control.");

            found.Add(sid);
        }

        if (!expected.SetEquals(found))
            throw new UnauthorizedAccessException("Connector storage ACL is missing a required service, SYSTEM, or Administrators entry.");
    }

    private static void AddFullControl(DirectorySecurity security, SecurityIdentifier sid)
    {
        security.AddAccessRule(new FileSystemAccessRule(
            sid,
            FileSystemRights.FullControl,
            InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit,
            PropagationFlags.None,
            AccessControlType.Allow));
    }

    private static void EnsureWindows()
    {
        if (!OperatingSystem.IsWindows())
            throw new PlatformNotSupportedException("Connector ACL operations are supported only on Windows.");
    }
}
