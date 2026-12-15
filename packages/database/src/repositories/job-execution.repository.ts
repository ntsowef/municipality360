import type { JobExecution, Prisma as TenantPrisma } from '../generated/tenant-prisma/client.js';
import { JobExecutionStatus } from '../generated/tenant-prisma/enums.js';
import type { TenantTx } from '../tenant/tenant-context.js';

export interface RecordJobStartInput {
  queueName: string;
  jobId: string;
  jobName: string;
  attempts: number;
  correlationId: string;
}

export interface ListJobExecutionsOptions {
  queueName?: string | null;
  status?: JobExecutionStatus | null;
  first: number;
  afterStartedAt?: Date | null;
}

/**
 * Tenant-scoped background job execution history repository (`tenant.job_execution`, forced RLS).
 */
export class JobExecutionRepository {
  async recordStart(tx: TenantTx, input: RecordJobStartInput): Promise<JobExecution> {
    return tx.db.jobExecution.create({
      data: {
        municipalityId: tx.tenantId,
        queueName: input.queueName,
        jobId: input.jobId,
        jobName: input.jobName,
        status: JobExecutionStatus.running,
        attempts: Math.max(1, input.attempts),
        startedAt: new Date(),
        correlationId: input.correlationId,
      },
    });
  }

  async recordCompletion(tx: TenantTx, executionId: string, durationMs: number): Promise<void> {
    await tx.db.jobExecution.updateMany({
      where: { id: executionId, municipalityId: tx.tenantId },
      data: {
        status: JobExecutionStatus.completed,
        finishedAt: new Date(),
        durationMs: Math.max(0, Math.round(durationMs)),
        errorSummary: null,
      },
    });
  }

  async recordFailure(
    tx: TenantTx,
    executionId: string,
    durationMs: number,
    errorSummary: string,
  ): Promise<void> {
    await tx.db.jobExecution.updateMany({
      where: { id: executionId, municipalityId: tx.tenantId },
      data: {
        status: JobExecutionStatus.failed,
        finishedAt: new Date(),
        durationMs: Math.max(0, Math.round(durationMs)),
        errorSummary: errorSummary.slice(0, 1000),
      },
    });
  }

  async recordReplayed(
    tx: TenantTx,
    input: { queueName: string; jobId: string; jobName: string; correlationId: string },
  ): Promise<JobExecution> {
    const now = new Date();
    return tx.db.jobExecution.create({
      data: {
        municipalityId: tx.tenantId,
        queueName: input.queueName,
        jobId: input.jobId,
        jobName: input.jobName,
        status: JobExecutionStatus.replayed,
        attempts: 1,
        startedAt: now,
        finishedAt: now,
        durationMs: 0,
        correlationId: input.correlationId,
      },
    });
  }

  async list(
    tx: TenantTx,
    options: ListJobExecutionsOptions,
  ): Promise<{ items: JobExecution[]; hasNextPage: boolean }> {
    const andClauses: TenantPrisma.JobExecutionWhereInput[] = [{ municipalityId: tx.tenantId }];
    if (options.queueName) andClauses.push({ queueName: options.queueName });
    if (options.status) andClauses.push({ status: options.status });
    if (options.afterStartedAt) andClauses.push({ startedAt: { lt: options.afterStartedAt } });

    const rows = await tx.db.jobExecution.findMany({
      where: { AND: andClauses },
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      take: options.first + 1,
    });
    const hasNextPage = rows.length > options.first;
    return { items: hasNextPage ? rows.slice(0, options.first) : rows, hasNextPage };
  }
}
