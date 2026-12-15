import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import { AuditRepository, JobExecutionRepository, type JobExecutionStatus } from '@m360/database';
import type { AppAbility } from '@m360/permissions';
import { QueueName } from '@m360/shared-types';
import type { Job, Queue } from 'bullmq';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import { EntitlementService } from '../tenancy/entitlement.service.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import {
  DeadLetterQueue,
  type DeadLetterJobType,
  type JobExecutionRecordType,
  type ReplayDeadLetterResultType,
} from './messaging.types.js';

function extractTenantIdFromJob(job: Job): string | null {
  const data = job.data as Record<string, unknown> | null | undefined;
  const raw = data && typeof data === 'object' ? data['tenantId'] : undefined;
  return typeof raw === 'string' ? raw.toLowerCase() : null;
}

/**
 * Dead-letter inspection, audited replay, and background job execution history service (ADR-0017, E4-6).
 * Enforces M360 Connect product & feature entitlements (`connect` / `connect.connector_health`) on DLQ ops.
 */
@Injectable()
export class MessagingService {
  private readonly auditRepo = new AuditRepository();
  private readonly jobExecutionRepo = new JobExecutionRepository();

  constructor(
    @InjectQueue(QueueName.Platform) private readonly platformQueue: Queue,
    @InjectQueue(QueueName.DomainEvents) private readonly domainEventsQueue: Queue,
    @InjectQueue(QueueName.Notifications) private readonly notificationsQueue: Queue,
    private readonly tenancy: TenantContextService,
    private readonly entitlements: EntitlementService,
  ) {}

  private queueFor(name: DeadLetterQueue): Queue {
    if (name === DeadLetterQueue.platform) return this.platformQueue;
    if (name === DeadLetterQueue.notifications) return this.notificationsQueue;
    return this.domainEventsQueue;
  }

  async listDeadLetters(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    queueName: DeadLetterQueue,
    first: number,
  ): Promise<Connection<DeadLetterJobType>> {
    this.entitlements.assertModuleLicensed(tenant, 'connect');
    this.entitlements.assertFeatureEnabled(tenant, 'connect.connector_health');
    if (!ability.can('read', 'DeadLetter')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view dead-letter jobs.');
    }

    const queue = this.queueFor(queueName);
    const tenantIdLower = tenant.tenantId.toLowerCase();
    const failed = await queue.getJobs(['failed'], 0, 499, true);
    const matching = failed.filter((job) => extractTenantIdFromJob(job) === tenantIdLower);
    const page = matching.slice(0, first);

    const edges = page.map((job) => {
      const id = job.id ?? '';
      return {
        cursor: encodeCursor(id),
        node: {
          id,
          queue: queueName,
          name: job.name,
          attemptsMade: job.attemptsMade,
          failedReason: job.failedReason || null,
          failedAt: job.finishedOn ? new Date(job.finishedOn) : null,
        },
      };
    });

    return {
      edges,
      pageInfo: {
        hasNextPage: matching.length > first,
        endCursor: edges[edges.length - 1]?.cursor ?? null,
      },
    };
  }

  async replayDeadLetter(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    queueName: DeadLetterQueue,
    jobId: string,
    correlationId: string,
  ): Promise<ReplayDeadLetterResultType> {
    this.entitlements.assertModuleLicensed(tenant, 'connect');
    this.entitlements.assertFeatureEnabled(tenant, 'connect.connector_health');
    if (!ability.can('replay', 'DeadLetter')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to replay dead-letter jobs.');
    }

    const queue = this.queueFor(queueName);
    const job = await queue.getJob(jobId);
    const state = job ? await job.getState() : undefined;
    const jobTenantId = job ? extractTenantIdFromJob(job) : null;

    if (!job || state !== 'failed' || jobTenantId !== tenant.tenantId.toLowerCase()) {
      throw m360Error(M360ErrorCode.NotFound, 'Dead-letter job not found.');
    }

    await job.retry('failed');

    await this.tenancy.runInTenant(tenant, async (tx) => {
      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'dead_letter.replay',
        objectType: 'DeadLetter',
        objectId: jobId,
        diff: { queue: queueName, jobName: job.name, previousAttempts: job.attemptsMade },
        correlationId,
      });
      await this.jobExecutionRepo.recordReplayed(tx, {
        queueName,
        jobId,
        jobName: job.name,
        correlationId,
      });
    });

    return { jobId, queue: queueName, replayed: true };
  }

  async listJobExecutions(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    options: {
      queueName?: string | null;
      status?: JobExecutionStatus | null;
      first: number;
      after?: string | null;
    },
  ): Promise<Connection<JobExecutionRecordType>> {
    if (!ability.can('read', 'JobExecution')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to inspect job execution history.');
    }

    let afterStartedAt: Date | null = null;
    if (options.after) {
      const decoded = decodeCursor(options.after);
      const parsed = decoded ? new Date(decoded) : null;
      if (!parsed || Number.isNaN(parsed.getTime())) {
        throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
      }
      afterStartedAt = parsed;
    }

    const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.jobExecutionRepo.list(tx, {
        queueName: options.queueName ?? null,
        status: options.status ?? null,
        first: options.first,
        afterStartedAt,
      }),
    );

    const edges = items.map((row) => ({
      cursor: encodeCursor(row.startedAt.toISOString()),
      node: {
        id: row.id,
        queueName: row.queueName,
        jobId: row.jobId,
        jobName: row.jobName,
        status: row.status,
        attempts: row.attempts,
        startedAt: row.startedAt,
        finishedAt: row.finishedAt,
        durationMs: row.durationMs,
        errorSummary: row.errorSummary,
        correlationId: row.correlationId,
      },
    }));

    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges[edges.length - 1]?.cursor ?? null },
    };
  }
}
