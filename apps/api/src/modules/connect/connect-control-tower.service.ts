import { createHash } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  AuditRepository,
  computeRequestHash,
  DocumentRepository,
  ExportJobRepository,
  IdempotencyRepository,
  IntegrationHealthRepository,
  OutboxRepository,
  type ControlTowerDataOriginFilter,
  type ExportJob,
} from '@m360/database';
import { sourceSystemWhereForAbility, type AppAbility } from '@m360/permissions';
import type { TenantObjectStorage } from '@m360/storage';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import { TENANT_OBJECT_STORAGE } from '../../infrastructure/storage.module.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import {
  ControlTowerDataOrigin,
  type ConnectReportJobType,
  type ConnectReportsArgs,
  type IntegrationControlTowerDashboardType,
  type IntegrationControlTowerFilterInput,
  type RequestConnectReportInput,
} from './connect-sprint6.types.js';

export interface ConnectStreamEvent {
  seq: string;
  eventType: string;
  objectType: string;
  objectId: string;
  occurredAt: string;
  correlationId: string;
}

const CONNECT_STREAM_ACTION_PREFIXES = [
  'connect.',
  'source_system.',
  'connector.',
  'sync.',
  'schema.',
  'mapping.',
  'reconciliation.',
  'business_rule.',
  'exception.',
  'workflow.',
  'sla.',
  'escalation.',
];

function isConnectStreamAction(action: string): boolean {
  return CONNECT_STREAM_ACTION_PREFIXES.some((prefix) => action.startsWith(prefix));
}

function toConnectReportType(job: ExportJob): ConnectReportJobType {
  return {
    id: job.id,
    dataset: job.dataset,
    format: job.format,
    status: job.status,
    requestedBy: job.requestedBy,
    documentId: job.documentId,
    rowCount: job.rowCount,
    errorSummary: job.errorSummary,
    downloadPath: job.status === 'completed' ? `/api/v1/connect/reports/${job.id}/download` : null,
    createdAt: job.createdAt,
    completedAt: job.completedAt,
  };
}

function toDataOriginEnum(value: ControlTowerDataOriginFilter): ControlTowerDataOrigin {
  if (value === 'live_only') return ControlTowerDataOrigin.live_only;
  if (value === 'synthetic_only') return ControlTowerDataOrigin.synthetic_only;
  return ControlTowerDataOrigin.all;
}

/**
 * Application service for Phase 3 Sprint 6 — Integration Control Tower Dashboard (§25),
 * M360 Connect Operational Assurance Reports (CSV/XLSX via QueueName.Reports + TenantObjectStorage),
 * and authenticated tenant-scoped real-time SSE event delivery.
 */
@Injectable()
export class ConnectControlTowerService {
  private readonly healthRepo = new IntegrationHealthRepository();
  private readonly exportRepo = new ExportJobRepository();
  private readonly docRepo = new DocumentRepository();
  private readonly auditRepo = new AuditRepository();
  private readonly outboxRepo = new OutboxRepository();
  private readonly idempotencyRepo = new IdempotencyRepository();

  constructor(
    private readonly tenancy: TenantContextService,
    @Inject(TENANT_OBJECT_STORAGE) private readonly storage: TenantObjectStorage,
  ) {}

  async getControlTowerDashboard(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    filter?: IntegrationControlTowerFilterInput | null,
  ): Promise<IntegrationControlTowerDashboardType> {
    if (!ability.can('read', 'IntegrationHealth')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'You are not authorised to view the M360 Connect Integration Control Tower.',
      );
    }

    let periodStart: Date | null = null;
    let periodEnd: Date | null = null;
    if (filter?.periodStart) {
      const parsed = new Date(filter.periodStart);
      if (Number.isNaN(parsed.getTime())) {
        throw m360Error(M360ErrorCode.BadUserInput, 'Invalid periodStart timestamp.');
      }
      periodStart = parsed;
    }
    if (filter?.periodEnd) {
      const parsed = new Date(filter.periodEnd);
      if (Number.isNaN(parsed.getTime())) {
        throw m360Error(M360ErrorCode.BadUserInput, 'Invalid periodEnd timestamp.');
      }
      periodEnd = parsed;
    }
    if (periodStart && periodEnd && periodStart.getTime() > periodEnd.getTime()) {
      throw m360Error(M360ErrorCode.BadUserInput, 'periodStart must precede or equal periodEnd.');
    }

    const scopeWhere = sourceSystemWhereForAbility(ability, 'read');
    const dashboard = await this.tenancy.runInTenant(tenant, (tx) =>
      this.healthRepo.getControlTowerDashboard(tx, {
        municipalEntity: filter?.municipalEntity ?? null,
        department: filter?.department ?? null,
        sourceSystemId: filter?.sourceSystemId ?? null,
        businessDomain: filter?.businessDomain ?? null,
        periodStart,
        periodEnd,
        dataOrigin: filter?.dataOrigin ?? 'all',
        sourceSystemScopeWhere: scopeWhere,
      }),
    );

    return {
      ...dashboard,
      dataOriginFilter: toDataOriginEnum(dashboard.dataOriginFilter),
    };
  }

  async listConnectReports(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    args: ConnectReportsArgs,
  ): Promise<Connection<ConnectReportJobType>> {
    if (!ability.can('read', 'IntegrationHealth')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'You are not authorised to view M360 Connect operational reports.',
      );
    }

    let afterCreatedAt: Date | null = null;
    if (args.after) {
      const decoded = decodeCursor(args.after);
      const parsed = decoded ? new Date(decoded) : null;
      if (!parsed || Number.isNaN(parsed.getTime())) {
        throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
      }
      afterCreatedAt = parsed;
    }

    const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.exportRepo.list(tx, {
        requestedBy: ability.can('read', 'AuditEvent') ? null : principal.subject,
        status: args.status ?? null,
        datasetPrefix: 'connect_',
        first: args.first,
        afterCreatedAt,
      }),
    );

    const edges = items.map((e) => ({
      cursor: encodeCursor(e.createdAt.toISOString()),
      node: toConnectReportType(e),
    }));
    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges[edges.length - 1]?.cursor ?? null },
    };
  }

  async requestConnectReport(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: RequestConnectReportInput,
    correlationId: string,
    idempotencyKey?: string,
  ): Promise<ConnectReportJobType> {
    if (!ability.can('read', 'IntegrationHealth')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'You are not authorised to request M360 Connect operational reports.',
      );
    }

    const rawFilter = input.filter ?? {};
    const filterJson: Record<string, unknown> = {
      ...rawFilter,
      includeSynthetic:
        typeof rawFilter['includeSynthetic'] === 'boolean' ? rawFilter['includeSynthetic'] : tenant.isDemo,
    };

    const requestHash = idempotencyKey
      ? computeRequestHash('requestConnectReport', {
          dataset: input.dataset,
          format: input.format,
          filter: filterJson,
        })
      : undefined;

    return this.tenancy.runInTenant(tenant, async (tx) => {
      if (idempotencyKey && requestHash) {
        const decision = await this.idempotencyRepo.begin<ConnectReportJobType>(
          tx,
          idempotencyKey,
          requestHash,
        );
        if (decision.kind === 'conflict') {
          throw m360Error(
            M360ErrorCode.Conflict,
            'Idempotency-Key already used with a different Connect report payload.',
          );
        }
        if (decision.kind === 'replay') {
          return decision.response;
        }
      }

      const job = await this.exportRepo.create(tx, {
        requestedBy: principal.subject,
        dataset: input.dataset,
        format: input.format,
        filterJson,
        correlationId,
      });

      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'connect.report_requested',
        objectType: 'ExportJob',
        objectId: job.id,
        diff: { dataset: job.dataset, format: job.format },
        correlationId,
      });

      await this.outboxRepo.publish(tx, {
        topic: 'export.requested',
        payload: { exportJobId: job.id, dataset: job.dataset, format: job.format },
        correlationId,
      });

      const result = toConnectReportType(job);
      if (idempotencyKey) {
        await this.idempotencyRepo.complete(tx, idempotencyKey, result);
      }
      return result;
    });
  }

  async downloadConnectReport(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    exportJobId: string,
  ): Promise<{ filename: string; contentType: string; sha256: string; bytes: Buffer }> {
    if (!ability.can('read', 'IntegrationHealth')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'You are not authorised to download M360 Connect operational reports.',
      );
    }

    const { job, doc } = await this.tenancy.runInTenant(tenant, async (tx) => {
      const found = await this.exportRepo.findById(tx, exportJobId);
      if (!found || !found.dataset.startsWith('connect_') || !found.documentId) {
        return { job: null, doc: null };
      }
      const d = await this.docRepo.findById(tx, found.documentId);
      return { job: found, doc: d };
    });

    if (!job || job.status !== 'completed' || !doc) {
      throw m360Error(M360ErrorCode.NotFound, 'Connect report artifact is not available yet.');
    }

    const bytes = await this.storage.getBytesByTenantKey(tenant.id, doc.storageKey);
    if (!bytes) {
      throw m360Error(M360ErrorCode.NotFound, 'Connect report payload not found in object storage.');
    }
    const actualSha = createHash('sha256').update(bytes).digest('hex');
    if (actualSha !== doc.sha256) {
      throw m360Error(M360ErrorCode.Internal, 'Connect report integrity verification failed.');
    }
    return {
      filename: doc.filename,
      contentType: doc.contentType,
      sha256: doc.sha256,
      bytes,
    };
  }

  /**
   * Lists strictly tenant-scoped, non-PII operational events for authenticated SSE streaming
   * (integration status changes, import progress, new exceptions, status transitions, SLA breaches).
   */
  async listLiveStreamEvents(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    afterSeq?: bigint | null,
    limit = 25,
  ): Promise<ConnectStreamEvent[]> {
    if (!ability.can('read', 'IntegrationHealth')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'You are not authorised to subscribe to M360 Connect live events.',
      );
    }

    const safeLimit = Math.min(Math.max(1, limit), 50);
    const { items } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.auditRepo.list(tx, { first: safeLimit }),
    );

    return items
      .filter((ev) => isConnectStreamAction(ev.action))
      .filter((ev) => (afterSeq !== null && afterSeq !== undefined ? ev.seq > afterSeq : true))
      .reverse()
      .map((ev) => ({
        seq: ev.seq.toString(),
        eventType: ev.action,
        objectType: ev.objectType,
        objectId: ev.objectId,
        occurredAt: ev.at.toISOString(),
        correlationId: ev.correlationId,
      }));
  }
}
