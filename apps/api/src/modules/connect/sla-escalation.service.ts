import { Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  AuditRepository,
  OutboxRepository,
  SlaEscalationRepository,
  type EscalationPolicy,
  type EscalationWithPolicy,
  type SlaClockWithDetails,
  type SlaPolicyWithVersions,
} from '@m360/database';
import type { AppAbility } from '@m360/permissions';
import { DomainEvent } from '@m360/shared-types';
import { recordConnectEscalation } from '@m360/telemetry';
import { escalationPolicyConfigSchema, slaPolicyConfigSchema } from '@m360/workflow-engine';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import type {
  AcknowledgeEscalationInput,
  ConfigureEscalationPolicyInput,
  ConfigureSlaPolicyInput,
  EscalationHistoryArgs,
  EscalationPolicyType,
  EscalationRecordType,
  PauseSlaClockInput,
  ResumeSlaClockInput,
  RunSlaMonitoringInput,
  SlaClocksArgs,
  SlaClockType,
  SlaMonitoringTriggerResultType,
  SlaPoliciesArgs,
  SlaPolicyType,
} from './connect-sprint5.types.js';

function mapSlaPolicy(p: SlaPolicyWithVersions): SlaPolicyType {
  return {
    id: p.id,
    code: p.code,
    name: p.name,
    description: p.description,
    category: p.category,
    department: p.department,
    serviceCategory: p.serviceCategory,
    isDemonstrationTarget: p.isDemonstrationTarget,
    isActive: p.isActive,
    version: p.version,
    isSynthetic: p.isSynthetic,
    updatedAt: p.updatedAt,
    versions: p.versions.map((v) => ({
      id: v.id,
      versionNumber: v.versionNumber,
      clockMode: v.clockMode,
      calendarConfigJson: v.calendarConfigJson,
      policyConfigSha256: v.policyConfigSha256,
      effectiveFrom: v.effectiveFrom,
      effectiveTo: v.effectiveTo,
      isActive: v.isActive,
      targets: v.targets.map((t) => ({
        id: t.id,
        severityOrPriority: t.severityOrPriority,
        responseTargetMinutes: t.responseTargetMinutes,
        resolutionTargetMinutes: t.resolutionTargetMinutes,
        warningThresholdPercent: t.warningThresholdPercent,
        syncGracePeriodMinutes: t.syncGracePeriodMinutes,
      })),
    })),
  };
}

function mapSlaClock(c: SlaClockWithDetails): SlaClockType {
  return {
    id: c.id,
    slaPolicyId: c.slaPolicyId,
    slaPolicyCode: c.policy.code,
    slaPolicyName: c.policy.name,
    slaCategory: c.slaCategory,
    entityType: c.entityType,
    entityId: c.entityId,
    entityRef: c.entityRef,
    severityOrPriority: c.severityOrPriority,
    outageGroupKey: c.outageGroupKey,
    status: c.status,
    startedAt: c.startedAt,
    responseDueAt: c.responseDueAt,
    resolutionDueAt: c.resolutionDueAt,
    respondedAt: c.respondedAt,
    resolvedAt: c.resolvedAt,
    pausedAt: c.pausedAt,
    pauseReason: c.pauseReason,
    totalPausedMinutes: c.totalPausedMinutes,
    elapsedMinutes: c.elapsedMinutes,
    percentElapsed: String(c.percentElapsed),
    breachedAt: c.breachedAt,
    isDemonstrationTarget: c.isDemonstrationTarget,
    isSynthetic: c.isSynthetic,
    events: c.events.map((e) => ({
      id: e.id,
      eventType: e.eventType,
      actorSubject: e.actorSubject,
      reason: e.reason,
      occurredAt: e.occurredAt,
    })),
  };
}

function mapEscalationPolicy(p: EscalationPolicy): EscalationPolicyType {
  return {
    id: p.id,
    code: p.code,
    name: p.name,
    description: p.description,
    slaCategory: p.slaCategory,
    levelsConfigJson: p.levelsConfigJson,
    cooldownMinutes: p.cooldownMinutes,
    outageClusterThreshold: p.outageClusterThreshold,
    outageSuppressionWindowMinutes: p.outageSuppressionWindowMinutes,
    isActive: p.isActive,
    version: p.version,
    isSynthetic: p.isSynthetic,
  };
}

function mapEscalation(e: EscalationWithPolicy): EscalationRecordType {
  return {
    id: e.id,
    escalationPolicyId: e.escalationPolicyId,
    escalationPolicyCode: e.policy.code,
    slaClockId: e.slaClockId,
    entityType: e.entityType,
    entityId: e.entityId,
    entityRef: e.entityRef,
    level: e.level,
    triggerType: e.triggerType,
    targetRole: e.targetRole,
    targetGroup: e.targetGroup,
    channels: e.channels,
    outageGroupKey: e.outageGroupKey,
    outageAggregateCount: e.outageAggregateCount,
    status: e.status,
    summary: e.summary,
    notificationId: e.notificationId,
    acknowledgedBy: e.acknowledgedBy,
    acknowledgedAt: e.acknowledgedAt,
    acknowledgementNote: e.acknowledgementNote,
    triggeredAt: e.triggeredAt,
    isSynthetic: e.isSynthetic,
  };
}

/**
 * Application service for 3-category SLA Policies, Clocks, Breaches, Escalations & Outbox triggers
 * (Phase 3 §§19–20). Strictly `TenantTx`-only; never fabricates official municipal targets (C9).
 */
@Injectable()
export class SlaEscalationService {
  private readonly slaRepo = new SlaEscalationRepository();
  private readonly auditRepo = new AuditRepository();
  private readonly outboxRepo = new OutboxRepository();

  constructor(private readonly tenancy: TenantContextService) {}

  async listPolicies(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: SlaPoliciesArgs,
  ): Promise<Connection<SlaPolicyType>> {
    if (!ability.can('read', 'IntegrationHealth')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Not authorised to view SLA policies.');
    }
    const afterId = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterId) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
    }

    const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.slaRepo.listSlaPolicies(tx, {
        ...(args.category ? { category: args.category } : {}),
        ...(args.isActive !== undefined ? { isActive: args.isActive } : {}),
        limit: args.first,
        afterId,
      }),
    );

    const edges = items.map((p) => ({ cursor: encodeCursor(p.id), node: mapSlaPolicy(p) }));
    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges[edges.length - 1]?.cursor ?? null },
    };
  }

  async configurePolicy(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: ConfigureSlaPolicyInput,
    correlationId: string,
  ): Promise<SlaPolicyType> {
    if (!ability.can('manage', 'SourceSystem')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Not authorised to configure SLA policies.');
    }

    const parsed = slaPolicyConfigSchema.safeParse({
      ...input.configJson,
      category: input.category,
    });
    if (!parsed.success) {
      const msg = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
      throw m360Error(M360ErrorCode.BadUserInput, `Invalid SLA policy configuration: ${msg}`);
    }

    const saved = await this.tenancy.runInTenant(tenant, async (tx) => {
      const pol = await this.slaRepo.configureSlaPolicy(tx, {
        code: input.code.trim(),
        name: input.name.trim(),
        description: input.description?.trim() ?? null,
        category: input.category,
        department: input.department?.trim() ?? null,
        serviceCategory: input.serviceCategory?.trim() ?? null,
        config: parsed.data,
        createdBy: principal.subject,
        isSynthetic: tenant.isDemo,
      });

      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'connect.sla_policy.configured',
        objectType: 'sla_policy',
        objectId: pol.id,
        diff: {
          code: pol.code,
          category: pol.category,
          version: pol.version,
          isDemonstrationTarget: pol.isDemonstrationTarget,
        },
        correlationId,
      });

      return pol;
    });

    return mapSlaPolicy(saved);
  }

  async listClocks(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: SlaClocksArgs,
    breachedOnly = false,
  ): Promise<Connection<SlaClockType>> {
    if (!ability.can('read', 'IntegrationHealth')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Not authorised to view SLA clocks.');
    }
    const afterId = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterId) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
    }

    const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.slaRepo.listClocks(tx, {
        ...(args.slaCategory ? { slaCategory: args.slaCategory } : {}),
        ...(args.status ? { status: args.status } : {}),
        breachedOnly,
        limit: args.first,
        afterId,
      }),
    );

    const edges = items.map((c) => ({ cursor: encodeCursor(c.id), node: mapSlaClock(c) }));
    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges[edges.length - 1]?.cursor ?? null },
    };
  }

  async pauseClock(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: PauseSlaClockInput,
    correlationId: string,
  ): Promise<SlaClockType> {
    if (!ability.can('create', 'SyncExecution')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Not authorised to pause SLA clocks.');
    }

    try {
      const updated = await this.tenancy.runInTenant(tenant, async (tx) => {
        const paused = await this.slaRepo.pauseClock(tx, {
          clockId: input.slaClockId,
          actorSubject: principal.subject,
          reason: input.reason.trim(),
        });
        if (!paused) {
          throw m360Error(M360ErrorCode.NotFound, 'SLA clock not found.');
        }

        await this.auditRepo.append(tx, {
          actor: principal.subject,
          action: 'connect.sla_clock.paused',
          objectType: 'sla_clock',
          objectId: paused.id,
          diff: { status: paused.status, pauseReason: paused.pauseReason },
          correlationId,
        });
        return paused;
      });
      return mapSlaClock(updated);
    } catch (err) {
      if (err instanceof Error && err.message.includes('completed')) {
        throw m360Error(M360ErrorCode.Conflict, err.message);
      }
      throw err;
    }
  }

  async resumeClock(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: ResumeSlaClockInput,
    correlationId: string,
  ): Promise<SlaClockType> {
    if (!ability.can('create', 'SyncExecution')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Not authorised to resume SLA clocks.');
    }

    const updated = await this.tenancy.runInTenant(tenant, async (tx) => {
      const resumed = await this.slaRepo.resumeClock(tx, {
        clockId: input.slaClockId,
        actorSubject: principal.subject,
        ...(input.reason ? { reason: input.reason.trim() } : {}),
      });
      if (!resumed) {
        throw m360Error(M360ErrorCode.NotFound, 'SLA clock not found.');
      }

      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'connect.sla_clock.resumed',
        objectType: 'sla_clock',
        objectId: resumed.id,
        diff: {
          status: resumed.status,
          totalPausedMinutes: resumed.totalPausedMinutes,
          resolutionDueAt: resumed.resolutionDueAt.toISOString(),
        },
        correlationId,
      });
      return resumed;
    });
    return mapSlaClock(updated);
  }

  async configureEscalationPolicy(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: ConfigureEscalationPolicyInput,
    correlationId: string,
  ): Promise<EscalationPolicyType> {
    if (!ability.can('manage', 'SourceSystem')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Not authorised to configure escalation policies.');
    }

    const parsed = escalationPolicyConfigSchema.safeParse({
      ...input.configJson,
      slaCategory: input.slaCategory,
    });
    if (!parsed.success) {
      const msg = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
      throw m360Error(M360ErrorCode.BadUserInput, `Invalid escalation policy configuration: ${msg}`);
    }

    const saved = await this.tenancy.runInTenant(tenant, async (tx) => {
      const pol = await this.slaRepo.configureEscalationPolicy(tx, {
        code: input.code.trim(),
        name: input.name.trim(),
        description: input.description?.trim() ?? null,
        slaCategory: input.slaCategory,
        config: parsed.data,
        createdBy: principal.subject,
        isSynthetic: tenant.isDemo,
      });

      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'connect.escalation_policy.configured',
        objectType: 'escalation_policy',
        objectId: pol.id,
        diff: {
          code: pol.code,
          slaCategory: pol.slaCategory,
          version: pol.version,
          outageClusterThreshold: pol.outageClusterThreshold,
        },
        correlationId,
      });
      return pol;
    });

    return mapEscalationPolicy(saved);
  }

  async listEscalations(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: EscalationHistoryArgs,
  ): Promise<Connection<EscalationRecordType>> {
    if (!ability.can('read', 'IntegrationHealth')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Not authorised to view escalation history.');
    }
    const afterId = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterId) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
    }

    const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.slaRepo.listEscalations(tx, {
        ...(args.status ? { status: args.status } : {}),
        ...(args.outageGroupKey ? { outageGroupKey: args.outageGroupKey } : {}),
        ...(args.slaClockId ? { slaClockId: args.slaClockId } : {}),
        limit: args.first,
        afterId,
      }),
    );

    const edges = items.map((e) => ({ cursor: encodeCursor(e.id), node: mapEscalation(e) }));
    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges[edges.length - 1]?.cursor ?? null },
    };
  }

  async triggerSlaMonitoringPass(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: RunSlaMonitoringInput,
    correlationId: string,
  ): Promise<SlaMonitoringTriggerResultType> {
    if (!ability.can('create', 'SyncExecution')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Not authorised to trigger SLA monitoring passes.');
    }

    const outbox = await this.tenancy.runInTenant(tenant, async (tx) => {
      const ev = await this.outboxRepo.publish(tx, {
        topic: DomainEvent.SLA_EVALUATION_REQUESTED,
        correlationId,
        payload: {
          eventVersion: 1,
          ...(input.slaCategory ? { slaCategory: input.slaCategory } : {}),
          triggeredBy: principal.subject,
          ...(input.evaluationTimeIso ? { evaluationTimeIso: input.evaluationTimeIso } : {}),
        },
      });

      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'connect.sla_monitoring.requested',
        objectType: 'sla_monitoring',
        objectId: ev.id,
        diff: {
          slaCategory: input.slaCategory ?? 'all',
          outboxEventId: ev.id,
        },
        correlationId,
      });

      return ev;
    });

    return {
      queued: true,
      outboxEventId: outbox.id,
      correlationId,
      message: 'SLA clock & escalation monitoring pass queued via transactional outbox.',
    };
  }

  async acknowledgeEscalation(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: AcknowledgeEscalationInput,
    correlationId: string,
  ): Promise<EscalationRecordType> {
    if (!ability.can('create', 'SyncExecution')) {
      throw m360Error(M360ErrorCode.Forbidden, 'Not authorised to acknowledge escalations.');
    }

    const updated = await this.tenancy.runInTenant(tenant, async (tx) => {
      const acked = await this.slaRepo.acknowledgeEscalation(tx, {
        escalationId: input.escalationId,
        acknowledgedBy: principal.subject,
        note: input.note.trim(),
        resolve: input.resolve ?? false,
      });
      if (!acked) {
        throw m360Error(M360ErrorCode.NotFound, 'Escalation record not found.');
      }

      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'connect.escalation.acknowledged',
        objectType: 'escalation',
        objectId: acked.id,
        diff: {
          status: acked.status,
          level: acked.level,
          acknowledgedBy: principal.subject,
        },
        correlationId,
      });
      return acked;
    });

    recordConnectEscalation({ level: updated.level, outcome: 'acknowledged' });
    return mapEscalation(updated);
  }
}
