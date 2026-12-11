using System.Security;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Tenvik.RouterConnector.Worker;
using Tenvik.RouterConnector.Worker.Cloud;
using Tenvik.RouterConnector.Worker.Configuration;
using Tenvik.RouterConnector.Worker.Security;
using Tenvik.RouterConnector.Worker.Storage;
using Tenvik.RouterConnector.Worker.RouterOs;
using Tenvik.RouterConnector.Worker.Ipc;
using Tenvik.RouterConnector.Worker.Logging;

if (args.Length == 1 && args[0] == "--provision-settings")
{
    EnsureWindows();
    var storage = ConnectorStorage.CreateDefault(new DpapiSecretProtector());
    var serviceSid = StoragePermissions.ResolveServiceSid();
    StoragePermissions.ProvisionDirectory(storage.RootPath, serviceSid);
    StoragePermissions.ProvisionDirectory(Path.Combine(storage.RootPath, "secrets"), serviceSid);

    string settingsPath = Path.Combine(storage.RootPath, "settings.json");
    if (File.Exists(settingsPath))
        StoragePermissions.VerifyFile(settingsPath, serviceSid);
    else
        storage.ProvisionInitialSettings(new ConnectorSettings());
    return;
}

if (args.Length == 1 && args[0] == "--provision-router")
{
    EnsureWindows();
    var storage = ConnectorStorage.CreateDefault(new DpapiSecretProtector());
    var routerId = Guid.Parse(ReadRequired("Tenvik router ID"));
    var host = ReadRequired("Private router IP or .local hostname");
    Console.Write("RouterOS API port [8728]: ");
    var portText = Console.ReadLine()?.Trim();
    var port = string.IsNullOrWhiteSpace(portText) ? 8728 : int.Parse(portText);
    var username = ReadRequired("RouterOS username");
    Console.WriteLine("WARNING: v1 uses the plaintext RouterOS API. Use only on a trusted, isolated private LAN.");
    if (ReadRequired("Type TRUSTED-LAN to explicitly allow plaintext API") != "TRUSTED-LAN")
        throw new SecurityException("Local plaintext API approval was not supplied.");
    var password = ReadHiddenSecret("RouterOS password (input hidden): ");
    try
    {
        storage.ProvisionRouterCredential(new RouterCredential
        {
            RouterId = routerId,
            Host = host,
            Port = port,
            Username = username,
            Password = password,
            AllowPlaintextApi = true
        });
        Console.WriteLine("Local router binding stored in the DPAPI-protected credential envelope.");
    }
    finally { password = string.Empty; }
    return;
}

if (args.Length == 1 && args[0] == "--enroll-site")
{
    EnsureWindows();
    var storage = ConnectorStorage.CreateDefault(new DpapiSecretProtector());
    string secretsDirectory = Path.Combine(storage.RootPath, "secrets");
    string managementSecretPath = Path.Combine(secretsDirectory, "cloud-connector.dpapi.json");
    string discoverySecretPath = Path.Combine(secretsDirectory, "cloud-collector.dpapi.json");
    if (File.Exists(managementSecretPath) || File.Exists(discoverySecretPath))
        throw new IOException("A site identity already exists. Do not overwrite a partially enrolled site; use the documented credential recovery procedure.");

    string managementToken = ReadHiddenToken();
    string discoveryToken = ReadHiddenCollectorToken();
    try
    {
        try
        {
            storage.ProvisionCloudConnectorSecret(managementToken);
            storage.ProvisionCloudCollectorSecret(discoveryToken);
        }
        catch
        {
            try { File.Delete(managementSecretPath); } catch { }
            try { File.Delete(discoverySecretPath); } catch { }
            throw;
        }
        Console.WriteLine("Tenvik site management and discovery identities were stored separately using DPAPI.");
    }
    finally
    {
        managementToken = string.Empty;
        discoveryToken = string.Empty;
    }
    return;
}

if (args.Length == 1 && args[0] == "--enroll-discovery")
{
    EnsureWindows();
    var storage = ConnectorStorage.CreateDefault(new DpapiSecretProtector());
    string token = ReadHiddenCollectorToken();
    storage.ProvisionCloudCollectorSecret(token);
    token = string.Empty;
    Console.WriteLine("Discovery collector identity stored securely. Restart the Tenvik RouterOS Connector service.");
    return;
}

if (args.Length == 1 && args[0] == "--enroll")
{
    EnsureWindows();
    var storage = ConnectorStorage.CreateDefault(new DpapiSecretProtector());
    string token = ReadHiddenToken();
    try
    {
        storage.ProvisionCloudConnectorSecret(token);
        Console.WriteLine("Cloud connector identity stored securely. Restart the Tenvik RouterOS Connector service.");
    }
    finally
    {
        token = string.Empty;
    }
    return;
}

if (args.Length != 0)
    throw new ArgumentException("Unsupported command-line argument.");

HostApplicationBuilder builder = Host.CreateApplicationBuilder(args);
builder.Services.AddWindowsService(options => options.ServiceName = "Tenvik RouterOS Connector");
builder.Services.AddSingleton<ISecretProtector, DpapiSecretProtector>();
builder.Services.AddSingleton(provider =>
    ConnectorStorage.CreateDefault(provider.GetRequiredService<ISecretProtector>()));
builder.Services.AddSingleton<IConnectorStorage>(provider =>
    provider.GetRequiredService<ConnectorStorage>());
builder.Logging.AddProvider(new ConnectorFileLogProvider());
builder.Services.AddSingleton(new HttpClient { Timeout = TimeSpan.FromSeconds(15) });
builder.Services.AddSingleton<IConnectorCloudClient, ConnectorCloudClient>();
builder.Services.AddSingleton<IRouterOsReadClient, RouterOsReadClient>();
builder.Services.AddHostedService<ConnectorWorker>();
builder.Services.AddHostedService<SiteDiscoveryWorker>();
builder.Services.AddHostedService<LocalIpcHostedService>();
await builder.Build().RunAsync();

static void EnsureWindows()
{
    if (!OperatingSystem.IsWindows())
        throw new PlatformNotSupportedException("Connector provisioning is supported only on Windows.");
}

static string ReadRequired(string label)
{
    Console.Write($"{label}: ");
    return Console.ReadLine()?.Trim() is { Length: > 0 } value
        ? value
        : throw new InvalidOperationException($"{label} is required.");
}

static string ReadHiddenSecret(string label)
{
    if (Console.IsInputRedirected)
        throw new InvalidOperationException("Credential provisioning requires an interactive administrator console.");
    Console.Write(label);
    var buffer = new char[512];
    var length = 0;
    try
    {
        while (true)
        {
            var key = Console.ReadKey(intercept: true);
            if (key.Key == ConsoleKey.Enter) break;
            if (key.Key == ConsoleKey.Backspace)
            {
                if (length > 0) buffer[--length] = '\0';
                continue;
            }
            if (!char.IsControl(key.KeyChar))
            {
                if (length == buffer.Length) throw new InvalidOperationException("Credential is too long.");
                buffer[length++] = key.KeyChar;
            }
        }
        Console.WriteLine();
        return new string(buffer, 0, length);
    }
    finally { Array.Clear(buffer); }
}

static string ReadHiddenCollectorToken()
{
    if (Console.IsInputRedirected)
        throw new InvalidOperationException("Discovery enrollment requires an interactive administrator console; redirected input is not accepted.");

    Console.Write("Paste the Tenvik discovery collector token (input hidden): ");
    var buffer = new char[128];
    var length = 0;
    try
    {
        while (true)
        {
            var key = Console.ReadKey(intercept: true);
            if (key.Key == ConsoleKey.Enter) break;
            if (key.Key == ConsoleKey.Backspace)
            {
                if (length > 0) buffer[--length] = '\0';
                continue;
            }
            if (!char.IsControl(key.KeyChar))
            {
                if (length == buffer.Length) throw new InvalidOperationException("Enrollment token is too long.");
                buffer[length++] = key.KeyChar;
            }
        }
        Console.WriteLine();
        string token = new(buffer, 0, length);
        if (!System.Text.RegularExpressions.Regex.IsMatch(token, @"^isc_[a-f0-9]{64}$"))
            throw new SecurityException("The supplied discovery collector token has an invalid format.");
        return token;
    }
    finally { Array.Clear(buffer); }
}

static string ReadHiddenToken()
{
    if (Console.IsInputRedirected)
        throw new InvalidOperationException("Enrollment requires an interactive administrator console; redirected input is not accepted.");

    Console.Write("Paste the Tenvik connector token (input hidden): ");
    var buffer = new char[128];
    var length = 0;
    try
    {
        while (true)
        {
            var key = Console.ReadKey(intercept: true);
            if (key.Key == ConsoleKey.Enter)
                break;
            if (key.Key == ConsoleKey.Backspace)
            {
                if (length > 0) buffer[--length] = '\0';
                continue;
            }
            if (!char.IsControl(key.KeyChar))
            {
                if (length == buffer.Length)
                    throw new InvalidOperationException("Enrollment token is too long.");
                buffer[length++] = key.KeyChar;
            }
        }

        Console.WriteLine();
        string token = new(buffer, 0, length);
        if (!System.Text.RegularExpressions.Regex.IsMatch(token, @"^tnv_conn_[A-Za-z0-9_-]{43}$"))
            throw new SecurityException("The supplied connector token has an invalid format.");
        return token;
    }
    finally
    {
        Array.Clear(buffer);
    }
}
