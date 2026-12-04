/**
 * Job worker contract.
 *
 * The queue is a transactional outbox in the same database as the business
 * data, so a job row is committed in the same transaction as the change that
 * caused it. There is no Redis and no dual-write.
 *
 * Handlers are registered by kind rather than switched on in one place, so
 * the dispatcher stays small and each feature owns its own handler.
 */

export interface JobContext {
  jobId: string;
  kind: string;
  tenantId: string;
  payload: Record<string, unknown>;
  attempts: number;
  /** Fencing token for the worker lease; absent in direct test contexts. */
  lockToken?: string;
}

export interface JobResult {
  ok: boolean;
  detail?: string;
}

export type JobHandler = (ctx: JobContext) => Promise<JobResult>;
