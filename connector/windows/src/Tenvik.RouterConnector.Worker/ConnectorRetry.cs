namespace Tenvik.RouterConnector.Worker;

/// <summary>
/// How long to wait before trying a router again.
/// </summary>
/// <remarks>
/// The delays are short, fixed and grow: a reboot is over in under a minute,
/// so two attempts after 5 and 15 seconds cover it, and a third at 30 seconds
/// covers a slower start. Null means "stop asking". Nothing here is random,
/// because an operator reading the log should be able to follow one attempt to
/// the next without guessing.
/// </remarks>
public static class ConnectorRetry
{
    /// <summary>The wait before attempt <paramref name="attempt"/> + 1, or null to give up.</summary>
    public static TimeSpan? DelayFor(int attempt) => attempt switch
    {
        1 => TimeSpan.FromSeconds(5),
        2 => TimeSpan.FromSeconds(15),
        3 => TimeSpan.FromSeconds(30),
        _ => null
    };
}
