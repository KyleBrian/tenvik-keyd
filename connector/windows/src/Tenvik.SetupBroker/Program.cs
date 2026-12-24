using System.ServiceProcess;
using System.Net.Http.Json;
using System.Net.Http.Headers;
using System.Text.Json;
using System.Security.Cryptography;
using System.Text;
using Tenvik.RouterConnector.Worker.Configuration;
using Tenvik.RouterConnector.Worker.RouterOs;
using Tenvik.RouterConnector.Worker.Security;
using Tenvik.RouterConnector.Worker.Storage;

namespace Tenvik.SetupBroker;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        if (!OperatingSystem.IsWindows())
            return;

        ApplicationConfiguration.Initialize();
        Application.Run(new SetupForm());
    }
}

internal sealed class SetupForm : Form
{
    private const string ServiceName = "Tenvik RouterOS Connector";
    private readonly TextBox _deviceCode = SecretBox();
    private readonly TextBox _routerId = new() { PlaceholderText = "Router UUID", Width = 310 };
    private readonly TextBox _host = new() { PlaceholderText = "Private router IP or .local hostname", Width = 310 };
    private readonly TextBox _port = new() { Text = "8728", Width = 90 };
    private readonly TextBox _username = new() { PlaceholderText = "RouterOS username", Width = 310 };
    private readonly TextBox _password = SecretBox("RouterOS password (leave blank if none is set)");
    private readonly CheckBox _trustedLan = new() { Text = "I understand port 8728 is plaintext and this router is on a trusted, isolated LAN.", AutoSize = true };
    private readonly Label _serviceState = new() { AutoSize = true, ForeColor = Color.LightGreen };
    private readonly Button _enrollButton = new() { Text = "Enroll site", AutoSize = true };
    private readonly Button _routerButton = new() { Text = "Validate and save router", AutoSize = true };
    private readonly Button _restartButton = new() { Text = "Restart service", AutoSize = true };

    public SetupForm()
    {
        Text = "Tenvik Setup Assistant";
        Width = 620;
        Height = 760;
        MinimumSize = new Size(600, 700);
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.FromArgb(15, 20, 18);
        ForeColor = Color.FromArgb(238, 244, 240);
        Font = new Font("Segoe UI", 9F);
        Padding = new Padding(22);

        var root = new FlowLayoutPanel
        {
            Dock = DockStyle.Fill,
            FlowDirection = FlowDirection.TopDown,
            WrapContents = false,
            AutoScroll = true,
            BackColor = BackColor,
            Padding = new Padding(4)
        };
        Controls.Add(root);

        root.Controls.Add(Heading("Tenvik setup assistant"));
        root.Controls.Add(Paragraph("This administrator-approved tool configures the local Windows site service. Credentials are stored directly in the protected local store; they are not sent through the dashboard or command line."));
        root.Controls.Add(Heading("Site enrollment"));
        root.Controls.Add(Paragraph("Create a one-time setup code in the Tenvik dashboard for the selected site and router scope. Enter that short-lived code here. The assistant exchanges it directly with Tenvik and stores the two service identities separately in protected Windows storage."));
        root.Controls.Add(Field("One-time setup code", _deviceCode));
        StyleButton(_enrollButton);
        _enrollButton.Click += async (_, _) => await EnrollSiteAsync();
        root.Controls.Add(_enrollButton);

        root.Controls.Add(Heading("Add a MikroTik router"));
        root.Controls.Add(Paragraph("Use the router UUID assigned to this site in Tenvik. Credentials are validated with a read-only RouterOS identity request before they are saved."));
        root.Controls.Add(Field("Router UUID", _routerId));
        root.Controls.Add(Field("Private IP / .local hostname", _host));
        root.Controls.Add(Field("RouterOS API port", _port));
        root.Controls.Add(Field("RouterOS username", _username));
        root.Controls.Add(Field("RouterOS password", _password));
        _trustedLan.ForeColor = Color.FromArgb(226, 190, 118);
        root.Controls.Add(_trustedLan);
        StyleButton(_routerButton);
        _routerButton.Click += async (_, _) => await ValidateAndSaveRouterAsync();
        root.Controls.Add(_routerButton);

        root.Controls.Add(Heading("Local service"));
        root.Controls.Add(_serviceState);
        StyleButton(_restartButton);
        _restartButton.Click += (_, _) => RestartService();
        root.Controls.Add(_restartButton);

        Shown += (_, _) => RefreshServiceStatus();
    }

    private async Task EnrollSiteAsync()
    {
        string userCode = _deviceCode.Text.Trim().Replace("-", string.Empty).ToUpperInvariant();
        if (!System.Text.RegularExpressions.Regex.IsMatch(userCode, @"^[A-F0-9]{16}$"))
        {
            MessageBox.Show(this, "Enter the 16-character one-time setup code shown in Tenvik.", "Enrollment code invalid", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }

        SetBusy(_enrollButton, true);
        string? management = null;
        string? discovery = null;
        try
        {
            var storage = CreateStorage();

            using var client = new HttpClient { Timeout = TimeSpan.FromSeconds(20) };
            using var response = await client.PostAsJsonAsync(
                "https://v0-tenvikisup.vercel.app/api/network/site-runtime/device-authorizations/exchange",
                new { userCode });

            if (!response.IsSuccessStatusCode)
            {
                string exchangeErrorMessage = response.StatusCode == System.Net.HttpStatusCode.Gone
                    ? "This setup code has expired or has already been used. Create a new code in Tenvik."
                    : "Tenvik could not authorize this setup. Check the internet connection and try again.";
                throw new InvalidOperationException(exchangeErrorMessage);
            }

            using var document = await JsonDocument.ParseAsync(await response.Content.ReadAsStreamAsync());
            management = document.RootElement.GetProperty("managementToken").GetString();
            discovery = document.RootElement.GetProperty("discoveryToken").GetString();
            Guid siteId = Guid.Parse(document.RootElement.GetProperty("siteId").GetString() ?? string.Empty);
            Guid[] approvedRouterIds = document.RootElement.GetProperty("routerIds")
                .EnumerateArray()
                .Select(item => Guid.Parse(item.GetString() ?? string.Empty))
                .Distinct()
                .ToArray();
            if (string.IsNullOrWhiteSpace(management) ||
                string.IsNullOrWhiteSpace(discovery) ||
                !System.Text.RegularExpressions.Regex.IsMatch(management, @"^tnv_conn_[A-Za-z0-9_-]{43}$") ||
                !System.Text.RegularExpressions.Regex.IsMatch(discovery, @"^isc_[a-f0-9]{64}$") ||
                siteId == Guid.Empty ||
                approvedRouterIds.Length is < 1 or > 25)
            {
                throw new InvalidDataException("Tenvik returned an invalid site or router authorization scope. No credentials were stored.");
            }

            string authorizationCodeHash = Convert.ToHexString(
                SHA256.HashData(Encoding.UTF8.GetBytes(userCode))).ToLowerInvariant();
            storage.ProvisionSiteCredentials(management, discovery, authorizationCodeHash, siteId, approvedRouterIds);

            bool cloudConfirmed = false;
            try
            {
                using var confirmation = await client.PostAsJsonAsync(
                    "https://v0-tenvikisup.vercel.app/api/network/site-runtime/device-authorizations/confirm",
                    new { userCode });
                cloudConfirmed = confirmation.IsSuccessStatusCode;
            }
            catch (HttpRequestException)
            {
                // The local credentials are already safely stored. The server
                // retains only an encrypted, time-limited retry copy.
            }

            _deviceCode.Clear();
            bool restarted = RestartService();
            string message = restarted
                ? "Tenvik authorized this computer. The separate management and discovery identities are protected locally, and the service is running."
                : "The identities were stored, but the service did not restart. Use the Local service section to retry.";
            if (!cloudConfirmed)
                message += Environment.NewLine + Environment.NewLine +
                    "Cloud confirmation is still pending. The encrypted recovery copy will expire automatically; check the service status before attempting enrollment again.";
            MessageBox.Show(this, message, "Site enrollment", MessageBoxButtons.OK,
                restarted && cloudConfirmed ? MessageBoxIcon.Information : MessageBoxIcon.Warning);
        }
        catch (HttpRequestException)
        {
            MessageBox.Show(this, "Tenvik could not be reached. Check the internet connection. If the code was already exchanged, create a new code after checking connector status.", "Enrollment connection failed", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
        catch (Exception error)
        {
            MessageBox.Show(this, SafeMessage(error), "Enrollment failed", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
        finally
        {
            userCode = string.Empty;
            management = string.Empty;
            discovery = string.Empty;
            SetBusy(_enrollButton, false);
        }
    }

    private async Task ValidateAndSaveRouterAsync()
    {
        if (!_trustedLan.Checked)
        {
            MessageBox.Show(this, "Confirm that RouterOS API plaintext is restricted to a trusted, isolated LAN.", "Approval required", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }

        if (!Guid.TryParse(_routerId.Text.Trim(), out Guid routerId) ||
            !int.TryParse(_port.Text.Trim(), out int port))
        {
            MessageBox.Show(this, "Enter a valid router UUID and API port.", "Router details invalid", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }

        var credential = new RouterCredential
        {
            RouterId = routerId,
            Host = _host.Text.Trim(),
            Port = port,
            Username = _username.Text.Trim(),
            Password = _password.Text,
            AllowPlaintextApi = true
        };

        try { credential.Validate(); }
        catch (Exception error)
        {
            MessageBox.Show(this, SafeMessage(error), "Router details invalid", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }

        SetBusy(_routerButton, true);
        try
        {
            string identity = await new RouterOsReadClient().ReadSystemIdentityAsync(credential, CancellationToken.None);
            var storage = CreateStorage();
            string managementToken = storage.LoadProvisionerCloudConnectorSecret()
                ?? throw new InvalidOperationException("The management connector identity is unavailable. Complete site enrollment first.");
            var cloudBinding = await VerifyCloudRouterBindingAsync(managementToken, routerId);
            storage.VerifyRouterBindingScope(routerId, cloudBinding.SiteId);
            var approval = MessageBox.Show(this,
                $"Read-only RouterOS authentication succeeded. Local identity: {identity}\n" +
                $"Tenvik confirms router: {cloudBinding.RouterName}\n" +
                $"Approved site: {cloudBinding.SiteName} ({cloudBinding.SiteId})\n\n" +
                "Save this credential? It will be stored only for this approved router.",
                "Confirm router binding", MessageBoxButtons.YesNo, MessageBoxIcon.Question);
            if (approval != DialogResult.Yes) return;

            var finalBinding = await VerifyCloudRouterBindingAsync(managementToken, routerId);
            storage.VerifyRouterBindingScope(routerId, finalBinding.SiteId);
            if (finalBinding.SiteId != cloudBinding.SiteId ||
                !string.Equals(finalBinding.RouterName, cloudBinding.RouterName, StringComparison.Ordinal))
                throw new InvalidOperationException("The cloud router binding changed during confirmation. No local credential was saved.");

            storage.ProvisionRouterCredential(credential);
            _password.Clear();
            bool restarted = RestartService();
            MessageBox.Show(this, restarted
                ? "The router credential was stored in the DPAPI-protected local allowlist. The service is running again."
                : "The router credential was stored, but the service did not restart. Use the Local service section to retry.",
                "Router saved", MessageBoxButtons.OK, restarted ? MessageBoxIcon.Information : MessageBoxIcon.Warning);
        }
        catch (Exception error)
        {
            MessageBox.Show(this, SafeMessage(error), "Router validation failed", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
        finally
        {
            credential = credential with { Password = string.Empty };
            SetBusy(_routerButton, false);
        }
    }

    private static async Task<(string RouterName, string SiteName, Guid SiteId)> VerifyCloudRouterBindingAsync(
        string managementToken,
        Guid routerId)
    {
        using var client = new HttpClient { Timeout = TimeSpan.FromSeconds(20) };
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", managementToken);
        using var response = await client.PostAsJsonAsync(
            "https://v0-tenvikisup.vercel.app/api/network/connectors/bindings/verify",
            new { routerId });

        if (response.StatusCode == System.Net.HttpStatusCode.NotFound)
            throw new InvalidOperationException("Tenvik does not confirm this router as bound to the approved site connector. No local credential was saved.");
        if (!response.IsSuccessStatusCode)
            throw new HttpRequestException("Tenvik could not verify the router's cloud binding. No local credential was saved.");

        using var document = await JsonDocument.ParseAsync(await response.Content.ReadAsStreamAsync());
        if (!document.RootElement.TryGetProperty("bound", out var bound) || !bound.GetBoolean())
            throw new InvalidOperationException("Tenvik did not confirm the router binding. No local credential was saved.");

        var router = document.RootElement.GetProperty("router");
        string name = router.GetProperty("name").GetString() ?? routerId.ToString();
        string siteName = router.GetProperty("siteName").GetString() ?? "Approved site";
        Guid siteId = Guid.Parse(router.GetProperty("siteId").GetString() ?? string.Empty);
        if (siteId == Guid.Empty)
            throw new InvalidDataException("Tenvik returned an invalid site binding.");

        return (name, siteName, siteId);
    }

    private bool RestartService()
    {
        try
        {
            using var service = new ServiceController(ServiceName);
            if (service.Status != ServiceControllerStatus.Stopped)
            {
                service.Stop();
                service.WaitForStatus(ServiceControllerStatus.Stopped, TimeSpan.FromSeconds(30));
            }
            service.Start();
            service.WaitForStatus(ServiceControllerStatus.Running, TimeSpan.FromSeconds(30));
            RefreshServiceStatus();
            return true;
        }
        catch (Exception error)
        {
            _serviceState.Text = "Service restart failed. Check Windows Services.";
            _serviceState.ForeColor = Color.Orange;
            MessageBox.Show(this, SafeMessage(error), "Service restart failed", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return false;
        }
    }

    private void RefreshServiceStatus()
    {
        try
        {
            using var service = new ServiceController(ServiceName);
            _serviceState.Text = $"Service: {service.Status}";
            _serviceState.ForeColor = service.Status == ServiceControllerStatus.Running ? Color.LightGreen : Color.Orange;
        }
        catch
        {
            _serviceState.Text = "Service: not installed or unavailable";
            _serviceState.ForeColor = Color.Orange;
        }
    }

    private static ConnectorStorage CreateStorage() => ConnectorStorage.CreateDefault(new DpapiSecretProtector());
    private static string GetSecretsDirectory() => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "Tenvik", "RouterConnector", "secrets");
    private static string SafeMessage(Exception error) => error is UnauthorizedAccessException
        ? "Administrator approval is required and protected storage must pass its ACL checks."
        : error.Message;

    private static TextBox SecretBox(string placeholder = "") => new() { Width = 430, UseSystemPasswordChar = true, PlaceholderText = placeholder };
    private static Control Heading(string value) => new Label { Text = value, AutoSize = true, Font = new Font("Segoe UI Semibold", 12F), ForeColor = Color.FromArgb(114, 230, 188), Margin = new Padding(0, 18, 0, 6) };
    private static Control Paragraph(string value) => new Label { Text = value, AutoSize = true, MaximumSize = new Size(530, 0), ForeColor = Color.FromArgb(177, 190, 182), Margin = new Padding(0, 0, 0, 10) };
    private static Control Field(string label, Control input)
    {
        var panel = new FlowLayoutPanel { FlowDirection = FlowDirection.TopDown, WrapContents = false, AutoSize = true, Margin = new Padding(0, 4, 0, 6) };
        panel.Controls.Add(new Label { Text = label, AutoSize = true, ForeColor = Color.FromArgb(206, 218, 211) });
        panel.Controls.Add(input);
        return panel;
    }
    private static void StyleButton(Button button)
    {
        button.BackColor = Color.FromArgb(35, 64, 52);
        button.ForeColor = Color.White;
        button.FlatStyle = FlatStyle.Flat;
        button.FlatAppearance.BorderColor = Color.FromArgb(80, 130, 105);
        button.Padding = new Padding(12, 7, 12, 7);
        button.Margin = new Padding(0, 10, 0, 14);
    }
    private void SetBusy(Button button, bool busy)
    {
        button.Enabled = !busy;
        UseWaitCursor = busy;
    }
}
