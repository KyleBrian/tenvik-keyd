using System.Text;
using Microsoft.Extensions.Logging;

namespace Tenvik.RouterConnector.Worker.Logging;

/// <summary>
/// A plain text log the operator can open.
/// </summary>
/// <remarks>
/// A Windows service has no console, and until now a failed operation left
/// nothing behind except an error code in the cloud. "The router was
/// unreachable" is a sentence an operator can act on; "router_unavailable" in
/// a database is not. So every log line also goes to
/// <c>%ProgramData%\Tenvik\RouterConnector\logs\connector.log</c>.
///
/// Logging must never break the connector. Every file error is swallowed: a
/// full disk is a reason to lose log lines, not a reason to stop supervising
/// routers. The file rotates once at 2 MB, keeping one previous copy, so it
/// cannot grow without limit.
/// </remarks>
public sealed class ConnectorFileLogProvider : ILoggerProvider
{
    private const long MaxBytes = 2 * 1024 * 1024;
    private static readonly object Gate = new();

    private readonly string _directory;
    private readonly string _path;

    public ConnectorFileLogProvider()
    {
        _directory = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData),
            "Tenvik",
            "RouterConnector",
            "logs");
        _path = Path.Combine(_directory, "connector.log");
    }

    /// <summary>The log file a support engineer should read.</summary>
    public string LogPath => _path;

    public ILogger CreateLogger(string categoryName) =>
        new ConnectorFileLogger(this, categoryName);

    public void Dispose()
    {
    }

    internal void Write(string line)
    {
        try
        {
            lock (Gate)
            {
                Directory.CreateDirectory(_directory);

                var file = new FileInfo(_path);
                if (file.Exists && file.Length > MaxBytes)
                {
                    File.Move(_path, Path.Combine(_directory, "connector.old.log"), overwrite: true);
                }

                File.AppendAllText(_path, line + Environment.NewLine, Encoding.UTF8);
            }
        }
        catch
        {
            // A log that cannot be written must not stop the service.
        }
    }

    private sealed class ConnectorFileLogger(
        ConnectorFileLogProvider provider,
        string category) : ILogger
    {
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => logLevel >= LogLevel.Information;

        public void Log<TState>(
            LogLevel logLevel,
            EventId eventId,
            TState state,
            Exception? exception,
            Func<TState, Exception?, string> formatter)
        {
            if (!IsEnabled(logLevel)) return;

            var builder = new StringBuilder()
                .Append(DateTimeOffset.Now.ToString("yyyy-MM-dd HH:mm:ss zzz"))
                .Append(' ')
                .Append(logLevel switch
                {
                    LogLevel.Warning => "WARN ",
                    LogLevel.Error => "ERROR",
                    LogLevel.Critical => "FATAL",
                    _ => "INFO "
                })
                .Append(' ')
                .Append(ShortCategory(category))
                .Append(": ")
                .Append(formatter(state, exception));

            if (exception is not null)
            {
                builder.Append(" | ").Append(exception.GetType().Name).Append(": ").Append(exception.Message);
            }

            provider.Write(builder.ToString());
        }

        private static string ShortCategory(string category)
        {
            var index = category.LastIndexOf('.');
            return index >= 0 && index + 1 < category.Length ? category[(index + 1)..] : category;
        }
    }
}
