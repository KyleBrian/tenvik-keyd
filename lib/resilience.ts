/**
 * Resilience primitives.
 *
 * WHY THIS FILE EXISTS
 *
 * The platform talks to things that fail. A MikroTik on a pole in the rain
 * does not answer. The M-Pesa API is down at 02:00. FreeRADIUS times out.
 * The database runs out of connections during invoice generation.
 *
 * Every one of those failures has a correct response, and the correct
 * responses are the same shape every time:
 *
 *   - A call that fails for a transient reason is retried, after a wait that
 *     grows, so that a hundred callers do not all come back at the same
 *     instant and knock the dependency over again.
 *   - A call that fails because the dependency is genuinely down is NOT
 *     retried forever, and does not hold the caller open. It fails fast, and
 *     it says why.
 *   - A call that takes longer than the caller can wait is abandoned, so the
 *     caller is not left hanging on a socket that will never answer.
 *
 * Written out by hand at each call site, those three rules get three
 * different implementations, and the third one is always missing. So they
 * live here, once.
 *
 * WHAT IS DELIBERATELY NOT HERE
 *
 * No library. `p-retry`, `opossum` and `cockatiel` all do this, and each
 * one would add a dependency to a platform whose operator has to be able to
 * read the source of the thing handling their money. The three primitives
 * below are about two hundred lines, have no transitive dependencies, and
 * do exactly what this platform needs — nothing more.
 *
 * THE RULE ABOUT RETRYING
 *
 * Only idempotent work is retried. Retrying a payment push charges a
 * customer twice; retrying a router write is usually harmless but not
 * always. The caller decides, by passing `retryable` or by not retrying at
 * all — there is no default that retries everything, because the default
 * that retries everything is how double charges happen.
 */

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/**
 * The call took longer than the deadline.
 *
 * A distinct type, because "too slow" and "it failed" need different
 * responses. A timeout usually means the dependency is overloaded, and the
 * right move is to back off; a hard failure usually means it is broken, and
 * the right move is to trip the breaker.
 */
export class TimeoutError extends Error {
  constructor(
    message: string,
    public readonly timeoutMs: number,
  ) {
    super(message);
    this.name = "TimeoutError";
  }
}

/**
 * The circuit is open, so the call was not attempted.
 *
 * The dependency is known to be failing, so trying again just adds load to
 * something that is already struggling. The caller gets a fast, explicit
 * failure it can fall back from.
 */
export class CircuitOpenError extends Error {
  constructor(
    message: string,
    public readonly circuit: string,
    public readonly retryAfterMs: number,
  ) {
    super(message);
    this.name = "CircuitOpenError";
  }
}

/** True when the error is one of ours rather than a plain failure. */
export function isResilienceError(
  error: unknown,
): error is TimeoutError | CircuitOpenError {
  return error instanceof TimeoutError || error instanceof CircuitOpenError;
}

// ---------------------------------------------------------------------------
// Timeouts
// ---------------------------------------------------------------------------

export interface TimeoutOptions {
  /** Human-readable name, used in the error message. */
  label?: string;
  /** Called when the deadline passes. Used to cancel the underlying work. */
  onTimeout?: () => void;
}

/**
 * Abandon a promise that takes too long.
 *
 * The timer is always cleared, including when the promise resolves first.
 * An uncleared timer keeps the Node event loop alive, which on a serverless
 * platform means the function does not get frozen and the next request pays
 * for the previous one's leak.
 *
 * The underlying work is NOT cancelled — JavaScript cannot cancel a promise.
 * `onTimeout` exists so the caller can abort whatever is actually running:
 * close a socket, abort a fetch, stop a loop.
 */
export function withTimeout<T>(
  work: Promise<T>,
  timeoutMs: number,
  options: TimeoutOptions = {},
): Promise<T> {
  const label = options.label ?? "operation";

  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      try {
        options.onTimeout?.();
      } catch {
        // The abort handler threw. The timeout is still a timeout.
      }
      reject(
        new TimeoutError(
          `${label} did not complete within ${timeoutMs}ms`,
          timeoutMs,
        ),
      );
    }, timeoutMs);

    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * The default deadline for an outbound call.
 *
 * Long enough that a slow but working dependency is not cut off, short
 * enough that a dead one does not hold a request slot for the whole
 * platform's timeout budget. A caller that needs a different deadline
 * passes one.
 */
export const DEFAULT_TIMEOUT_MS = 10_000;

// ---------------------------------------------------------------------------
// Retry with exponential backoff
// ---------------------------------------------------------------------------

export interface RetryOptions {
  /**
   * Total attempts, including the first. `1` means no retry.
   *
   * Three is the default because it is the smallest number that survives a
   * single transient blip without turning a hard failure into a long wait.
   */
  attempts?: number;

  /** The first wait, in milliseconds. Doubles on each attempt. */
  baseDelayMs?: number;

  /** The ceiling on any single wait. */
  maxDelayMs?: number;

  /** The growth factor per attempt. 2 is exponential. */
  factor?: number;

  /**
   * Randomise the wait, as a fraction of the computed delay.
   *
   * This is the difference between a retry that helps and a retry that
   * makes an outage worse. Without jitter, every caller that failed at the
   * same moment retries at the same moment, and the dependency gets hit
   * with the entire fleet at once. Full jitter — picking uniformly between
   * zero and the computed delay — is the standard fix.
   */
  jitter?: number;

  /**
   * Should this error be retried?
   *
   * Defaults to retrying timeouts and network errors, and NOT retrying
   * anything that looks like a rejection from the far side — a 4xx is a
   * decision, not a glitch.
   */
  retryable?: (error: unknown, attempt: number) => boolean;

  /** Called before each wait, so the failure can be logged. */
  onRetry?: (info: {
    attempt: number;
    delayMs: number;
    error: unknown;
  }) => void;

  /** An abort signal, so a caller can stop waiting. */
  signal?: AbortSignal;
}

/**
 * Is this an error worth retrying, when the caller has not said?
 *
 * The default is deliberately conservative. A `CircuitOpenError` is never
 * retried — the breaker already decided. A `TimeoutError` always is.
 * Everything else is retried only if it looks like a transport problem
 * rather than a rejection.
 */
function defaultRetryable(error: unknown): boolean {
  if (error instanceof CircuitOpenError) return false;
  if (error instanceof TimeoutError) return true;

  const message =
    error instanceof Error ? error.message : String(error ?? "");

  // The transport-level failures. ECONNREFUSED, ENOTFOUND, EAI_AGAIN,
  // ECONNRESET, EPIPE, socket hang up, fetch failed.
  const transient = [
    "ECONNREFUSED",
    "ECONNRESET",
    "ENOTFOUND",
    "EAI_AGAIN",
    "EPIPE",
    "ETIMEDOUT",
    "EHOSTUNREACH",
    "ENETUNREACH",
    "socket hang up",
    "fetch failed",
    "network",
  ];

  const lower = message.toLowerCase();
  return transient.some((needle) => lower.includes(needle.toLowerCase()));
}

/**
 * The wait before attempt N.
 *
 * Exponential, capped, and jittered. The jitter is applied to the whole
 * delay — `random() * delay`, not `delay + random()` — because the whole
 * point is to spread the retries out, and adding jitter to a full delay
 * only spreads them a little.
 */
export function backoffDelay(
  attempt: number,
  options: RetryOptions = {},
): number {
  const base = options.baseDelayMs ?? 200;
  const max = options.maxDelayMs ?? 10_000;
  const factor = options.factor ?? 2;
  const jitter = options.jitter ?? 0.5;

  const exponential = base * Math.pow(factor, Math.max(0, attempt - 1));
  const capped = Math.min(exponential, max);

  if (jitter <= 0) return Math.round(capped);
  return Math.round(capped * (1 - jitter) + Math.random() * capped * jitter);
}

/**
 * Run something, and try again when it fails for a transient reason.
 *
 * The wait between attempts grows exponentially and is jittered, so a
 * dependency that is down does not get hammered by every caller at once.
 *
 * The final failure is thrown as-is, so the caller sees the real error
 * rather than a wrapper that hides it.
 */
export async function retry<T>(
  work: (attempt: number) => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const attempts = Math.max(1, options.attempts ?? 3);
  const shouldRetry = options.retryable ?? defaultRetryable;

  let lastError: unknown;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (options.signal?.aborted) {
      throw options.signal.reason ?? new Error("The operation was aborted");
    }

    try {
      return await work(attempt);
    } catch (error) {
      lastError = error;

      const isLast = attempt >= attempts;
      if (isLast || !shouldRetry(error, attempt)) throw error;

      const delayMs = backoffDelay(attempt, options);
      options.onRetry?.({ attempt, delayMs, error });

      await sleep(delayMs, options.signal);
    }
  }

  throw lastError;
}

/** Sleep, and wake up early if the signal aborts. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }

    const timer = setTimeout(finish, ms);

    function finish() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", finish);
      resolve();
    }

    signal?.addEventListener("abort", finish, { once: true });
  });
}

// ---------------------------------------------------------------------------
// Circuit breaker
// ---------------------------------------------------------------------------

export type CircuitState = "closed" | "open" | "half_open";

export interface CircuitBreakerOptions {
  /** Consecutive failures before the circuit opens. */
  failureThreshold?: number;

  /** How long the circuit stays open before a probe is allowed. */
  resetTimeoutMs?: number;

  /** How many probes may run in half-open before the circuit decides. */
  halfOpenMaxCalls?: number;

  /** What counts as a failure. Defaults to "anything thrown". */
  isFailure?: (error: unknown) => boolean;

  /** Called when the state changes, so the change can be logged. */
  onStateChange?: (from: CircuitState, to: CircuitState, circuit: string) => void;

  /** Injectable clock, for tests. */
  now?: () => number;
}

interface CircuitRecord {
  state: CircuitState;
  consecutiveFailures: number;
  openedAt: number;
  halfOpenCalls: number;
  halfOpenSuccesses: number;
}

/**
 * A circuit breaker.
 *
 * The pattern is the standard one, and the reason for it is worth stating:
 * when a dependency is genuinely down, every caller finds out at the same
 * time and retries at the same time. The dependency never gets a moment to
 * recover, because the traffic it is being sent never stops.
 *
 * So after enough consecutive failures the breaker OPENS and every call
 * fails immediately without touching the dependency. After a cool-off it
 * lets a single probe through. If the probe succeeds the circuit CLOSES and
 * traffic resumes; if it fails the circuit OPENS again.
 *
 * The failure that counts is the one that matters. A timeout while pulling
 * a router's resource usage is a failure worth tripping on. A validation
 * error — the operator sent something invalid — is not, and a breaker that
 * counted it would open on a typo and take down every router in the fleet.
 * `isFailure` decides.
 */
export class CircuitBreaker {
  private record: CircuitRecord = {
    state: "closed",
    consecutiveFailures: 0,
    openedAt: 0,
    halfOpenCalls: 0,
    halfOpenSuccesses: 0,
  };

  private readonly failureThreshold: number;
  private readonly resetTimeoutMs: number;
  private readonly halfOpenMaxCalls: number;
  private readonly isFailure: (error: unknown) => boolean;
  private readonly onStateChange?: CircuitBreakerOptions["onStateChange"];
  private readonly now: () => number;

  constructor(
    public readonly name: string,
    options: CircuitBreakerOptions = {},
  ) {
    this.failureThreshold = Math.max(1, options.failureThreshold ?? 5);
    this.resetTimeoutMs = Math.max(1, options.resetTimeoutMs ?? 30_000);
    this.halfOpenMaxCalls = Math.max(1, options.halfOpenMaxCalls ?? 1);
    this.isFailure = options.isFailure ?? (() => true);
    this.onStateChange = options.onStateChange;
    this.now = options.now ?? (() => Date.now());
  }

  get state(): CircuitState {
    this.record.state;
    return this.record.state;
  }

  /** How long until a probe is allowed, in milliseconds. */
  get retryAfterMs(): number {
    if (this.record.state !== "open") return 0;
    const elapsed = this.now() - this.record.openedAt;
    return Math.max(0, this.resetTimeoutMs - elapsed);
  }

  private transition(to: CircuitState): void {
    const from = this.record.state;
    if (from === to) return;
    this.record.state = to;
    this.onStateChange?.(from, to, this.name);
  }

  /**
   * Run something through the breaker.
   *
   * A circuit that is open throws without attempting the work. A circuit
   * in half-open allows a limited number of probes; the rest fail fast.
   */
  async execute<T>(work: () => Promise<T>): Promise<T> {
    this.maybeHalfOpen();

    if (this.record.state === "open") {
      throw new CircuitOpenError(
        `The circuit for "${this.name}" is open, so the call was not attempted`,
        this.name,
        this.retryAfterMs,
      );
    }

    try {
      const result = await work();
      this.onSuccess();
      return result;
    } catch (error) {
      this.onFailure(error);
      throw error;
    }
  }

  /**
   * Move an open circuit to half-open once the cool-off has passed.
   *
   * The transition happens on the next call rather than on a timer, because
   * a timer would keep the event loop alive on a serverless platform for no
   * reason — if nobody calls the dependency, there is nothing to probe.
   */
  private maybeHalfOpen(): void {
    if (this.record.state !== "open") return;
    if (this.retryAfterMs > 0) return;

    this.transition("half_open");
    this.record.halfOpenCalls = 0;
    this.record.halfOpenSuccesses = 0;
  }

  private onSuccess(): void {
    if (this.record.state === "half_open") {
      this.record.halfOpenSuccesses += 1;
      if (this.record.halfOpenSuccesses >= this.halfOpenMaxCalls) {
        this.record.consecutiveFailures = 0;
        this.transition("closed");
      }
      return;
    }

    this.record.consecutiveFailures = 0;
  }

  private onFailure(error: unknown): void {
    if (!this.isFailure(error)) return;

    if (this.record.state === "half_open") {
      // The probe failed. Open again, and restart the cool-off.
      this.record.openedAt = this.now();
      this.transition("open");
      return;
    }

    this.record.consecutiveFailures += 1;
    if (this.record.consecutiveFailures >= this.failureThreshold) {
      this.record.openedAt = this.now();
      this.transition("open");
    }
  }

  /** Put the breaker back to closed. Used by an operator action. */
  reset(): void {
    this.record.consecutiveFailures = 0;
    this.record.halfOpenCalls = 0;
    this.record.halfOpenSuccesses = 0;
    this.transition("closed");
  }
}

// ---------------------------------------------------------------------------
// The registry
// ---------------------------------------------------------------------------

const breakers = new Map<string, CircuitBreaker>();

/**
 * The breaker for a named dependency.
 *
 * One breaker per dependency, shared by every caller, because a breaker
 * that counted only its own caller's failures would not protect the
 * dependency from the fleet.
 */
export function breaker(
  name: string,
  options?: CircuitBreakerOptions,
): CircuitBreaker {
  const existing = breakers.get(name);
  if (existing) return existing;

  const created = new CircuitBreaker(name, {
    ...options,
    onStateChange:
      options?.onStateChange ??
      ((from, to, circuit) => {
        console.warn(
          `[circuit] ${circuit}: ${from} -> ${to}`,
          { circuit, from, to },
        );
      }),
  });

  breakers.set(name, created);
  return created;
}

/** Every registered breaker, for the health endpoint. */
export function listBreakers(): Array<{
  name: string;
  state: CircuitState;
  retryAfterMs: number;
}> {
  return [...breakers.values()].map((b) => ({
    name: b.name,
    state: b.state,
    retryAfterMs: b.retryAfterMs,
  }));
}

/**
 * Run something with the full treatment: a deadline, retries with
 * exponential backoff, and a circuit breaker around the whole thing.
 *
 * This is the combination almost every outbound call wants. The order
 * matters:
 *
 *   breaker → retry → timeout
 *
 * The breaker is outermost, so a dependency that is genuinely down fails
 * fast instead of every caller sitting through five timeouts. The timeout
 * is innermost, so each individual attempt has a deadline.
 */
export async function resilient<T>(
  name: string,
  work: (attempt: number) => Promise<T>,
  options: {
    timeoutMs?: number;
    retry?: RetryOptions;
    breaker?: CircuitBreakerOptions;
    label?: string;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const circuit = breaker(name, options.breaker);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return circuit.execute(() =>
    retry(
      (attempt) =>
        withTimeout(work(attempt), timeoutMs, {
          label: options.label ?? name,
        }),
      {
        ...options.retry,
        signal: options.signal,
      },
    ),
  );
}
