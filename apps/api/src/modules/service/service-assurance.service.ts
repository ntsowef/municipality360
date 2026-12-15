import { Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  AuditRepository,
  computeRequestHash,
  IdempotencyRepository,
  OutboxRepository,
  ServiceAssuranceRepository,
  type CanonicalWorkOrderWithRelations,
  type EscalationWithPolicy,
  type ServiceBacklogSnapshot,
  type SlaClockWithDetails,
} from '@m360/database';
import type { AppAbility } from '@m360/permissions';
import {
  generateSyntheticServiceWorkOrders,
  SERVICE_METRO_CODES,
  type ServiceMetroCode,
} from '@m360/service-engine';
import { DomainEvent } from '@m360/shared-types';
import { recordServiceAssurancePass, recordServiceOperation } from '@m360/telemetry';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import type {
  AcknowledgeServiceEscalationInput,
  CaptureServiceBacklogSnapshotInput,
  ImportSyntheticServiceWorkOrdersInput,
  RunServiceSlaAndEscalationPassInput,
  ServiceAssuranceTriggerResultType,
  ServiceBacklogSnapshotsArgs,
  ServiceBacklogSnapshotType,
  ServiceEscalationsArgs,
  ServiceEscalationSummaryType,
  ServiceSlaAndEscalationPassResultType,
  ServiceSlaClocksArgs,
  ServiceSlaClockSummaryType,
  ServiceSyntheticWorkOrdersImportResultType,
  ServiceWorkOrderReconciliationArgs,
  ServiceWorkOrderReconciliationReportType,
  ServiceWorkOrderRecordType,
  ServiceWorkOrdersArgs,
  TriggerServiceAssuranceJobInput,
} from './service-sprint5.types.js';

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function mapWorkOrder(row: CanonicalWorkOrderWithRelations): ServiceWorkOrderRecordType {
  return {
    id: row.id,
    externalWorkOrderRef: row.externalWorkOrderRef,
    sourceSystemCode: row.sourceSystem.code,
    sourceSystemName: row.sourceSystem.name,
    serviceRequestId: row.serviceRequestId,
    serviceRequestRef: row.serviceRequest?.externalReference ?? null,
    serviceRequestStatus: row.serviceRequest?.normalisedStatus ?? null,
    relatedServiceRequestRefs: row.relatedServiceRequestRefs,
    orgUnitCode: row.orgUnit?.code ?? null,
    responsibleDepartment: row.responsibleDepartment,
    assignedTeamRef: row.assignedTeamRef,
    workCategory: row.workCategory,
    priority: row.priority,
    normalisedStatus: row.normalisedStatus,
    originalSourceStatus: row.originalSourceStatus,
    scheduledAt: row.scheduledAt,
    startedAt: row.startedAt,
    completedAt: row.completedAt,
    lastSourceEventAt: row.lastSourceEventAt,
    resolutionSummary: row.resolutionSummary,
    completionEvidenceRefs: row.completionEvidenceRefs,
    completionEvidenceCount: row.completionEvidenceRefs.length,
    isSynthetic: row.isSynthetic,
  };
}

function mapSnapshot(row: ServiceBacklogSnapshot): ServiceBacklogSnapshotType {
  return {
    id: row.id,
    snapshotDate: isoDate(row.snapshotDate),
    scopeType: row.scopeType,
    scopeKey: row.scopeKey,
    scopeLabel: row.scopeLabel,
    serviceCategoryId: row.serviceCategoryId,
    totalOpenCount: row.totalOpenCount,
    lt24hCount: row.lt24hCount,
    h24To72hCount: row.h24To72hCount,
    d3To7dCount: row.d3To7dCount,
    d7To30dCount: row.d7To30dCount,
    gt30dCount: row.gt30dCount,
    missingWorkOrderCount: row.missingWorkOrderCount,
    overdueCount: row.overdueCount,
    staleCount: row.staleCount,
    reopenedCount: row.reopenedCount,
    breachedSlaCount: row.breachedSlaCount,
    approachingSlaCount: row.approachingSlaCount,
    escalatedCount: row.escalatedCount,
    isDemonstrationStandards: row.isDemonstrationStandards,
    isSynthetic: row.isSynthetic,
    capturedBy: row.capturedBy,
    capturedAt: row.capturedAt,
  };
}

function mapSlaClock(row: SlaClockWithDetails): ServiceSlaClockSummaryType {
  return {
    id: row.id,
    policyCode: row.policy.code,
    policyName: row.policy.name,
    clockMode: row.policyVersion.clockMode,
    entityType: row.entityType,
    entityId: row.entityId,
    entityRef: row.entityRef,
    severityOrPriority: row.severityOrPriority,
    outageGroupKey: row.outageGroupKey,
    status: row.status,
    elapsedMinutes: row.elapsedMinutes,
    totalPausedMinutes: row.totalPausedMinutes,
    percentElapsed: Number(row.percentElapsed.toString()),
    startedAt: row.startedAt,
    responseDueAt: row.responseDueAt,
    resolutionDueAt: row.resolutionDueAt,
    breachedAt: row.breachedAt,
    resolvedAt: row.resolvedAt,
    isDemonstrationTarget: row.isDemonstrationTarget,
    isSynthetic: row.isSynthetic,
  };
}

function mapEscalation(row: EscalationWithPolicy): ServiceEscalationSummaryType {
  return {
    id: row.id,
    policyCode: row.policy.code,
    slaClockId: row.slaClockId,
    entityType: row.entityType,
    entityId: row.entityId,
    entityRef: row.entityRef,
    level: row.level,
    triggerType: row.triggerType,
    targetRole: row.targetRole,
    targetGroup: row.targetGroup,
    channels: row.channels,
    outageGroupKey: row.outageGroupKey,
    outageAggregateCount: row.outageAggregateCount,
    status: row.status,
    summary: row.summary,
    acknowledgedBy: row.acknowledgedBy,
    acknowledgedAt: row.acknowledgedAt,
    acknowledgementNote: row.acknowledgementNote,
    triggeredAt: row.triggeredAt,
    isSynthetic: row.isSynthetic,
  };
}

@Injectable()
export class ServiceAssuranceService {
  private readonly repo = new ServiceAssuranceRepository();
  private readonly audit = new AuditRepository();
  private readonly idempotency = new IdempotencyRepository();
  private readonly outbox = new OutboxRepository();

  constructor(private readonly tenancy: TenantContextService) {}

  async listWorkOrders(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: ServiceWorkOrdersArgs,
  ): Promise<Connection<ServiceWorkOrderRecordType>> {
    if (!ability.can('read', 'ServiceRequest')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view municipal work orders.');
    }
    const start = Date.now();
    const afterWorkOrderRef = args.after ? decodeCursor(args.after) : null;
    const { rows, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listWorkOrders(tx, {
        first: args.first,
        afterWorkOrderRef,
        search: args.search ?? null,
        status: args.status ?? null,
        priority: args.priority ?? null,
        department: args.department ?? null,
        openOnly: args.openOnly,
      }),
    );
    const edges = rows.map((row) => ({
      cursor: encodeCursor(row.externalWorkOrderRef),
      node: mapWorkOrder(row),
    }));
    const endCursor = edges.length > 0 ? (edges[edges.length - 1]?.cursor ?? null) : null;
    recordServiceOperation({ operation: 'list_work_orders', outcome: 'ok', durationMs: Date.now() - start });
    return { edges, pageInfo: { hasNextPage, endCursor } };
  }

  async getWorkOrderReconciliation(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: ServiceWorkOrderReconciliationArgs,
  ): Promise<ServiceWorkOrderReconciliationReportType> {
    if (!ability.can('read', 'ServiceRequest')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to run work order reconciliation.');
    }
    const start = Date.now();
    try {
      const report = await this.tenancy.runInTenant(tenant, (tx) =>
        this.repo.reconcileWorkOrders(tx, {
          asOfIso: args.asOf ?? null,
          syncGracePeriodMinutes: args.syncGracePeriodMinutes,
          serviceCategory: args.serviceCategory ?? null,
          limit: args.limit,
        }),
      );
      recordServiceAssurancePass({
        outcome: 'completed',
        durationMs: Date.now() - start,
        findingCounts: {
          missing_work_order: report.missingWorkOrderCount,
          duplicate_work_order: report.duplicateWorkOrderCount,
          status_inconsistency: report.statusInconsistencyCount,
          stale_work_order: report.staleWorkOrderCount,
          orphan_work_order: report.orphanWorkOrderCount,
          missing_completion_evidence: report.missingCompletionEvidenceCount,
        },
      });
      return report;
    } catch (err) {
      recordServiceAssurancePass({ outcome: 'failed', durationMs: Date.now() - start });
      throw err;
    }
  }

  async listBacklogSnapshots(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: ServiceBacklogSnapshotsArgs,
  ): Promise<ServiceBacklogSnapshotType[]> {
    if (!ability.can('read', 'ServiceRequest')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view backlog snapshots.');
    }
    const start = Date.now();
    const rows = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listBacklogSnapshots(tx, {
        scopeType: args.scopeType ?? null,
        snapshotDateFrom: args.snapshotDateFrom ?? null,
        snapshotDateTo: args.snapshotDateTo ?? null,
        serviceCategoryId: args.serviceCategoryId ?? null,
        limit: args.limit,
      }),
    );
    recordServiceOperation({
      operation: 'list_backlog_snapshots',
      outcome: 'ok',
      durationMs: Date.now() - start,
    });
    return rows.map(mapSnapshot);
  }

  async listSlaClocks(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: ServiceSlaClocksArgs,
  ): Promise<ServiceSlaClockSummaryType[]> {
    if (!ability.can('read', 'ServiceRequest')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view service SLA clocks.');
    }
    const start = Date.now();
    const rows = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listServiceSlaClocks(tx, {
        status: args.status ?? null,
        breachedOnly: args.breachedOnly,
        limit: args.limit,
      }),
    );
    recordServiceOperation({ operation: 'list_sla_clocks', outcome: 'ok', durationMs: Date.now() - start });
    return rows.map(mapSlaClock);
  }

  async listEscalations(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: ServiceEscalationsArgs,
  ): Promise<ServiceEscalationSummaryType[]> {
    if (!ability.can('read', 'ServiceRequest')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view service escalations.');
    }
    const start = Date.now();
    const rows = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listServiceEscalations(tx, {
        status: args.status ?? null,
        limit: args.limit,
      }),
    );
    recordServiceOperation({ operation: 'list_escalations', outcome: 'ok', durationMs: Date.now() - start });
    return rows.map(mapEscalation);
  }

  async captureBacklogSnapshot(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: CaptureServiceBacklogSnapshotInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<ServiceBacklogSnapshotType[]> {
    if (!ability.can('manage', 'ServiceStandard')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'You are not authorised to capture service backlog snapshots.',
      );
    }
    const start = Date.now();
    const plainPayload = {
      asOf: input.asOf ?? null,
      syncGracePeriodMinutes: input.syncGracePeriodMinutes,
    };

    const saved = await this.tenancy.runInTenant(tenant, async (tx) => {
      if (idempotencyKey) {
        const requestHash = computeRequestHash('captureServiceBacklogSnapshot', plainPayload);
        const decision = await this.idempotency.begin(tx, idempotencyKey, requestHash);
        if (decision.kind === 'conflict') {
          throw m360Error(
            M360ErrorCode.Conflict,
            'Idempotency-Key was previously used with a different request payload.',
          );
        }
        if (decision.kind === 'replay') {
          const cached = decision.response as Array<Record<string, unknown>>;
          return cached.map(
            (row) =>
              ({
                ...row,
                capturedAt: new Date(String(row['capturedAt'])),
              }) as unknown as ServiceBacklogSnapshotType,
          );
        }
      }

      const rows = await this.repo.captureBacklogSnapshots(tx, {
        asOfIso: input.asOf ?? null,
        actorSubject: principal.subject,
        syncGracePeriodMinutes: input.syncGracePeriodMinutes,
      });
      const mapped = rows.map(mapSnapshot);

      await this.audit.append(tx, {
        actor: principal.subject,
        action: 'service.backlog_snapshot.capture',
        objectType: 'ServiceBacklogSnapshot',
        objectId: tx.tenantId,
        correlationId: correlationId ?? 'service-backlog-capture',
        diff: {
          snapshotCount: mapped.length,
          snapshotDate: mapped[0]?.snapshotDate ?? null,
          municipalityOpenCount: mapped.find((s) => s.scopeKey === 'municipality:all')?.totalOpenCount ?? 0,
        },
      });

      if (idempotencyKey) {
        await this.idempotency.complete(tx, idempotencyKey, mapped);
      }
      return mapped;
    });

    recordServiceOperation({
      operation: 'capture_backlog_snapshot',
      outcome: 'ok',
      durationMs: Date.now() - start,
    });
    return saved;
  }

  async runSlaAndEscalationPass(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: RunServiceSlaAndEscalationPassInput,
    correlationId?: string,
  ): Promise<ServiceSlaAndEscalationPassResultType> {
    if (!ability.can('manage', 'ServiceStandard')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'You are not authorised to execute service SLA & escalation passes.',
      );
    }
    const start = Date.now();
    const corrId = correlationId ?? 'service-sla-escalation-pass';
    const summary = await this.tenancy.runInTenant(tenant, async (tx) => {
      const res = await this.repo.runServiceSlaAndEscalationPass(tx, {
        asOfIso: input.asOf ?? null,
        actorSubject: principal.subject,
        correlationId: corrId,
        isSynthetic: tenant.isDemo,
      });
      await this.audit.append(tx, {
        actor: principal.subject,
        action: 'service.sla_escalation.run',
        objectType: 'SLAClock',
        objectId: tx.tenantId,
        correlationId: corrId,
        diff: {
          asOf: res.asOf,
          clocksEnrolled: res.clocksEnrolled,
          clocksEvaluated: res.clocksEvaluated,
          newlyBreached: res.newlyBreached,
          escalationsCreated: res.escalationsCreated,
          escalationsSuppressedFlood: res.escalationsSuppressedFlood,
          usesDemonstrationStandards: res.usesDemonstrationStandards,
        },
      });
      return res;
    });

    recordServiceOperation({
      operation: 'run_sla_escalation_pass',
      outcome: 'ok',
      durationMs: Date.now() - start,
    });
    return summary;
  }

  async triggerAssuranceJob(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: TriggerServiceAssuranceJobInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<ServiceAssuranceTriggerResultType> {
    if (!ability.can('manage', 'ServiceStandard')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'You are not authorised to trigger background service assurance jobs.',
      );
    }
    const start = Date.now();
    const asOf = input.asOf ?? new Date().toISOString();
    const plainPayload = {
      asOf,
      captureBacklogSnapshot: input.captureBacklogSnapshot,
      evaluateSlasAndEscalations: input.evaluateSlasAndEscalations,
      syncGracePeriodMinutes: input.syncGracePeriodMinutes,
    };

    const result = await this.tenancy.runInTenant(tenant, async (tx) => {
      if (idempotencyKey) {
        const requestHash = computeRequestHash('triggerServiceAssuranceJob', plainPayload);
        const decision = await this.idempotency.begin(tx, idempotencyKey, requestHash);
        if (decision.kind === 'conflict') {
          throw m360Error(
            M360ErrorCode.Conflict,
            'Idempotency-Key was previously used with a different request payload.',
          );
        }
        if (decision.kind === 'replay') {
          return decision.response as ServiceAssuranceTriggerResultType;
        }
      }

      const evt = await this.outbox.publish(tx, {
        topic: DomainEvent.SERVICE_ASSURANCE_REQUESTED,
        correlationId: correlationId ?? 'service-assurance-trigger',
        payload: {
          eventVersion: 1,
          asOfIso: asOf,
          captureBacklogSnapshot: input.captureBacklogSnapshot,
          evaluateSlasAndEscalations: input.evaluateSlasAndEscalations,
          syncGracePeriodMinutes: input.syncGracePeriodMinutes,
          triggeredBy: principal.subject,
        },
      });

      await this.audit.append(tx, {
        actor: principal.subject,
        action: 'service.assurance_job.trigger',
        objectType: 'OutboxEvent',
        objectId: evt.id,
        correlationId: correlationId ?? 'service-assurance-trigger',
        diff: {
          topic: DomainEvent.SERVICE_ASSURANCE_REQUESTED,
          asOf,
          captureBacklogSnapshot: input.captureBacklogSnapshot,
          evaluateSlasAndEscalations: input.evaluateSlasAndEscalations,
        },
      });

      const out: ServiceAssuranceTriggerResultType = {
        outboxEventId: evt.id,
        topic: DomainEvent.SERVICE_ASSURANCE_REQUESTED,
        queued: true,
        asOf,
      };
      if (idempotencyKey) {
        await this.idempotency.complete(tx, idempotencyKey, out);
      }
      return out;
    });

    recordServiceOperation({
      operation: 'trigger_assurance_job',
      outcome: 'ok',
      durationMs: Date.now() - start,
    });
    return result;
  }

  async importSyntheticWorkOrders(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: ImportSyntheticServiceWorkOrdersInput,
    correlationId?: string,
  ): Promise<ServiceSyntheticWorkOrdersImportResultType> {
    if (!ability.can('manage', 'ServiceCategory')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to import synthetic work orders.');
    }
    if (process.env.M360_ENVIRONMENT === 'production' || !tenant.isDemo) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Synthetic data import is strictly prohibited in production or non-demo tenants (AGENTS.md C7).',
      );
    }

    const rawMetro = (input.metroCode ?? tenant.demarcationCode).trim().toUpperCase();
    const metroCode: ServiceMetroCode = (SERVICE_METRO_CODES as readonly string[]).includes(rawMetro)
      ? (rawMetro as ServiceMetroCode)
      : 'NMA';

    const start = Date.now();
    const dataset = generateSyntheticServiceWorkOrders(metroCode, input.asOf ?? undefined);
    const summary = await this.tenancy.runInTenant(tenant, async (tx) => {
      const res = await this.repo.importSyntheticServiceWorkOrders(tx, dataset);
      await this.audit.append(tx, {
        actor: principal.subject,
        action: 'service.synthetic_work_orders.import',
        objectType: 'CanonicalWorkOrder',
        objectId: tx.tenantId,
        correlationId: correlationId ?? 'service-import-synthetic-wo',
        diff: {
          metroCode,
          workOrdersImported: res.workOrdersImported,
          linkedToRequests: res.linkedToRequests,
          orphanWorkOrders: res.orphanWorkOrders,
          isSynthetic: true,
        },
      });
      return res;
    });

    recordServiceOperation({
      operation: 'import_synthetic_work_orders',
      outcome: 'ok',
      durationMs: Date.now() - start,
    });
    return { metroCode, ...summary, isSynthetic: true };
  }

  async acknowledgeEscalation(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: AcknowledgeServiceEscalationInput,
    correlationId?: string,
  ): Promise<ServiceEscalationSummaryType> {
    if (!ability.can('manage', 'ServiceStandard')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to acknowledge service escalations.');
    }
    const start = Date.now();
    const updated = await this.tenancy.runInTenant(tenant, async (tx) => {
      const row = await this.repo.acknowledgeServiceEscalation(tx, {
        escalationId: input.escalationId,
        acknowledgedBy: principal.subject,
        note: input.note,
        resolve: input.resolve,
      });
      if (!row) {
        throw m360Error(
          M360ErrorCode.NotFound,
          `Service-delivery escalation '${input.escalationId}' was not found in this tenant.`,
        );
      }
      await this.audit.append(tx, {
        actor: principal.subject,
        action: 'service.escalation.acknowledge',
        objectType: 'Escalation',
        objectId: row.id,
        correlationId: correlationId ?? 'service-escalation-ack',
        diff: {
          status: row.status,
          entityRef: row.entityRef,
          level: row.level,
          resolve: input.resolve,
        },
      });
      return mapEscalation(row);
    });
    recordServiceOperation({
      operation: 'acknowledge_escalation',
      outcome: 'ok',
      durationMs: Date.now() - start,
    });
    return updated;
  }
}
