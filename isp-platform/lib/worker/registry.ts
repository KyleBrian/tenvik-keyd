/**
 * Handler registry.
 *
 * Feature modules register their handlers at import time; the dispatcher
 * looks them up by kind. Registration is explicit rather than magical so a
 * missing handler is a clear error instead of a silently ignored job.
 */

import type { JobHandler } from "./types";

const handlers = new Map<string, JobHandler>();

export function registerJobHandler(kind: string, handler: JobHandler): void {
  handlers.set(kind, handler);
}

export function getJobHandler(kind: string): JobHandler | undefined {
  return handlers.get(kind);
}

export function listJobHandlers(): string[] {
  return [...handlers.keys()].sort();
}
