import {
  addSlaMinutes,
  computeSlaPolicyConfigHash,
  escalationPolicyConfigSchema,
  slaCalendarConfigSchema,
  slaPolicyConfigSchema,
  type EscalationPolicyConfig,
  type SlaPauseInterval,
  type SlaPolicyConfig,
} from '@m360/workflow-engine';

import type {
  Escalation,
  EscalationPolicy,
  Prisma as TenantPrisma,
  SLAClock,
  SLAEvent,
  SLAPolicy,
  SLAPolicyVersion,
  SLATarget,
} from '../generated/tenant-prisma/client.js';
import {
  EscalationStatus,
  SlaCategory,
  SlaClockMode,
  SlaClockStatus,
  SlaEventType,
} from '../generated/tenant-prisma/enums.js';
import type { TenantTx } from './tenant-context.js';

export type SlaPolicyVersionWithTargets = SLAPolicyVersion & {
  targets: SLATarget[];
};

export type SlaPolicyWithVersions = SLAPolicy & {
  versions: SlaPolicyVersionWithTargets[];
};

export type SlaClockWithDetails = SLAClock & {
  policy: SLAPolicy;
  policyVersion: SLAPolicyVersion;
  target: SLATarget;
  events: SLAEvent[];
};

export type EscalationWithPolicy = Escalation & {
  policy: EscalationPolicy;
};

export interface ConfigureSlaPolicyInput {
  code: string;
  name: string;
  description?: string | null;
  category: SlaCategory;
  department?: string | null;
  serviceCategory?: string | null;
  config: SlaPolicyConfig;
  createdBy: string;
  isSynthetic?: boolean;
}

export interface UpsertSlaClockInput {
  slaPolicyId: string;
  slaPolicyVersionId: string;
  slaTargetId: string;
  slaCategory: SlaCategory;
  entityType: string;
  entityId: string;
  entityRef: string;
  severityOrPriority: string;
  outageGroupKey?: string;
  startedAt: Date;
  responseDueAt: Date;
  resolutionDueAt: Date;
  isDemonstrationTarget: boolean;
  actorSubject: string;
  isSynthetic?: boolean;
}

export interface ConfigureEscalationPolicyInput {
  code: string;
  name: string;
  description?: string | null;
  slaCategory: SlaCategory;
  config: EscalationPolicyConfig;
  createdBy: string;
  isSynthetic?: boolean;
}

export interface RecordEscalationInput {
  escalationPolicyId: string;
  slaClockId?: string | null;
  entityType: string;
  entityId: string;
  entityRef: string;
  level: number;
  triggerType: string;
  targetRole: string;
  targetGroup: string;
  channels: string[];
  outageGroupKey: string;
  outageAggregateCount: number;
  dedupeKey: string;
  suppressedByOutageFlood: boolean;
  summary: string;
  notificationId?: string | null;
  triggeredAt?: Date;
  isSynthetic?: boolean;
}

function parsePauseIntervals(raw: unknown): SlaPauseInterval[] {
  if (!Array.isArray(raw)) return [];
  const out: SlaPauseInterval[] = [];
  for (const item of raw) {
    if (
      item &&
      typeof item === 'object' &&
      typeof (item as Record<string, unknown>)['pausedAt'] === 'string'
    ) {
      const rec = item as Record<string, unknown>;
      out.push({
        pausedAt: String(rec['pausedAt']),
        resumedAt: typeof rec['resumedAt'] === 'string' ? rec['resumedAt'] : null,
        ...(typeof rec['reason'] === 'string' ? { reason: rec['reason'] } : {}),
      });
    }
  }
  return out;
}

/**
 * Tenant-scoped repository for the 3-category SLA Engine & Multi-Level Escalations
 * (Phase 3 §§19–20). Strictly `TenantTx`-only.
 */
export class SlaEscalationRepository {
  async listSlaPolicies(
    tx: TenantTx,
    opts: { category?: SlaCategory; isActive?: boolean; limit: number; afterId?: string | null },
  ): Promise<{ items: SlaPolicyWithVersions[]; hasNextPage: boolean }> {
    const rows = await tx.db.sLAPolicy.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(opts.category ? { category: opts.category } : {}),
        ...(opts.isActive !== undefined ? { isActive: opts.isActive } : {}),
        ...(opts.afterId ? { id: { lt: opts.afterId } } : {}),
      },
      include: {
        versions: {
          orderBy: { versionNumber: 'desc' },
          take: 5,
          include: { targets: { orderBy: { resolutionTargetMinutes: 'asc' } } },
        },
      },
      orderBy: [{ category: 'asc' }, { code: 'asc' }],
      take: opts.limit + 1,
    });
    const hasNextPage = rows.length > opts.limit;
    return { items: hasNextPage ? rows.slice(0, opts.limit) : rows, hasNextPage };
  }

  async findSlaPolicyById(tx: TenantTx, id: string): Promise<SlaPolicyWithVersions | null> {
    return tx.db.sLAPolicy.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id } },
      include: {
        versions: {
          orderBy: { versionNumber: 'desc' },
          include: { targets: { orderBy: { resolutionTargetMinutes: 'asc' } } },
        },
      },
    });
  }

  async configureSlaPolicy(tx: TenantTx, input: ConfigureSlaPolicyInput): Promise<SlaPolicyWithVersions> {
    const validated = slaPolicyConfigSchema.parse(input.config);
    const hash = computeSlaPolicyConfigHash(validated);
    const now = new Date();
    const isSynthetic = input.isSynthetic ?? false;

    const existing = await tx.db.sLAPolicy.findUnique({
      where: { municipalityId_code: { municipalityId: tx.tenantId, code: input.code } },
      include: { versions: { orderBy: { versionNumber: 'desc' }, take: 1 } },
    });

    let policyId: string;
    let nextVersion = 1;

    if (existing) {
      policyId = existing.id;
      nextVersion = (existing.versions[0]?.versionNumber ?? 0) + 1;
      await tx.db.sLAPolicy.update({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: existing.id } },
        data: {
          name: input.name,
          description: input.description ?? existing.description,
          department: input.department ?? existing.department,
          serviceCategory: input.serviceCategory ?? existing.serviceCategory,
          isDemonstrationTarget: validated.isDemonstrationTarget,
          version: { increment: 1 },
        },
      });
      await tx.db.sLAPolicyVersion.updateMany({
        where: { municipalityId: tx.tenantId, slaPolicyId: existing.id, isActive: true },
        data: { isActive: false, effectiveTo: now },
      });
    } else {
      const created = await tx.db.sLAPolicy.create({
        data: {
          municipalityId: tx.tenantId,
          code: input.code,
          name: input.name,
          description: input.description ?? null,
          category: input.category,
          department: input.department ?? null,
          serviceCategory: input.serviceCategory ?? null,
          isDemonstrationTarget: validated.isDemonstrationTarget,
          isActive: true,
          isSynthetic,
          createdBy: input.createdBy,
        },
      });
      policyId = created.id;
    }

    const ver = await tx.db.sLAPolicyVersion.create({
      data: {
        municipalityId: tx.tenantId,
        slaPolicyId: policyId,
        versionNumber: nextVersion,
        clockMode:
          validated.clockMode === 'calendar_hours'
            ? SlaClockMode.calendar_hours
            : SlaClockMode.business_hours,
        calendarConfigJson: validated.calendar,
        policyConfigSha256: hash,
        effectiveFrom: now,
        isActive: true,
        createdBy: input.createdBy,
        isSynthetic,
      },
    });

    await tx.db.sLATarget.createMany({
      data: validated.targets.map((t) => ({
        municipalityId: tx.tenantId,
        slaPolicyVersionId: ver.id,
        severityOrPriority: t.severityOrPriority.toLowerCase(),
        responseTargetMinutes: t.responseTargetMinutes,
        resolutionTargetMinutes: t.resolutionTargetMinutes,
        warningThresholdPercent: t.warningThresholdPercent,
        syncGracePeriodMinutes: t.syncGracePeriodMinutes,
        isSynthetic,
      })),
    });

    const loaded = await this.findSlaPolicyById(tx, policyId);
    if (!loaded) throw new Error('Failed to reload configured SLAPolicy.');
    return loaded;
  }

  /**
   * Idempotently ensures an SLA clock exists for (slaCategory, entityType, entityId).
   */
  async ensureSlaClock(
    tx: TenantTx,
    input: UpsertSlaClockInput,
  ): Promise<{ clock: SLAClock; created: boolean }> {
    const existing = await tx.db.sLAClock.findUnique({
      where: {
        municipalityId_slaCategory_entityType_entityId: {
          municipalityId: tx.tenantId,
          slaCategory: input.slaCategory,
          entityType: input.entityType,
          entityId: input.entityId,
        },
      },
    });
    if (existing) {
      return { clock: existing, created: false };
    }

    const created = await tx.db.sLAClock.create({
      data: {
        municipalityId: tx.tenantId,
        slaPolicyId: input.slaPolicyId,
        slaPolicyVersionId: input.slaPolicyVersionId,
        slaTargetId: input.slaTargetId,
        slaCategory: input.slaCategory,
        entityType: input.entityType,
        entityId: input.entityId,
        entityRef: input.entityRef,
        severityOrPriority: input.severityOrPriority.toLowerCase(),
        outageGroupKey: input.outageGroupKey ?? 'default',
        status: SlaClockStatus.running,
        startedAt: input.startedAt,
        responseDueAt: input.responseDueAt,
        resolutionDueAt: input.resolutionDueAt,
        pauseIntervalsJson: [],
        isDemonstrationTarget: input.isDemonstrationTarget,
        isSynthetic: input.isSynthetic ?? false,
      },
    });

    await tx.db.sLAEvent.create({
      data: {
        municipalityId: tx.tenantId,
        slaClockId: created.id,
        eventType: SlaEventType.clock_started,
        actorSubject: input.actorSubject,
        reason: `SLA clock started for ${input.entityRef} (${input.slaCategory})`,
        occurredAt: input.startedAt,
        isSynthetic: input.isSynthetic ?? false,
      },
    });

    return { clock: created, created: true };
  }

  async findClockById(tx: TenantTx, id: string): Promise<SlaClockWithDetails | null> {
    return tx.db.sLAClock.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id } },
      include: {
        policy: true,
        policyVersion: true,
        target: true,
        events: { orderBy: { occurredAt: 'asc' }, take: 50 },
      },
    });
  }

  async findClockByEntity(
    tx: TenantTx,
    slaCategory: SlaCategory,
    entityType: string,
    entityId: string,
  ): Promise<SlaClockWithDetails | null> {
    const found = await tx.db.sLAClock.findUnique({
      where: {
        municipalityId_slaCategory_entityType_entityId: {
          municipalityId: tx.tenantId,
          slaCategory,
          entityType,
          entityId,
        },
      },
    });
    if (!found) return null;
    return this.findClockById(tx, found.id);
  }

  async listClocks(
    tx: TenantTx,
    opts: {
      slaCategory?: SlaCategory;
      status?: SlaClockStatus;
      breachedOnly?: boolean;
      limit: number;
      afterId?: string | null;
    },
  ): Promise<{ items: SlaClockWithDetails[]; hasNextPage: boolean }> {
    const rows = await tx.db.sLAClock.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(opts.slaCategory ? { slaCategory: opts.slaCategory } : {}),
        ...(opts.breachedOnly
          ? { status: SlaClockStatus.breached }
          : opts.status
            ? { status: opts.status }
            : {}),
        ...(opts.afterId ? { id: { lt: opts.afterId } } : {}),
      },
      include: {
        policy: true,
        policyVersion: true,
        target: true,
        events: { orderBy: { occurredAt: 'desc' }, take: 10 },
      },
      orderBy: [{ resolutionDueAt: 'asc' }, { id: 'desc' }],
      take: opts.limit + 1,
    });
    const hasNextPage = rows.length > opts.limit;
    return { items: hasNextPage ? rows.slice(0, opts.limit) : rows, hasNextPage };
  }

  async listActiveClocksForEvaluation(tx: TenantTx, limit = 500): Promise<SlaClockWithDetails[]> {
    return tx.db.sLAClock.findMany({
      where: {
        municipalityId: tx.tenantId,
        resolvedAt: null,
      },
      include: {
        policy: true,
        policyVersion: true,
        target: true,
        events: { orderBy: { occurredAt: 'desc' }, take: 5 },
      },
      orderBy: { resolutionDueAt: 'asc' },
      take: limit,
    });
  }

  async pauseClock(
    tx: TenantTx,
    input: { clockId: string; actorSubject: string; reason: string; now?: Date },
  ): Promise<SlaClockWithDetails | null> {
    const existing = await this.findClockById(tx, input.clockId);
    if (!existing) return null;
    if (existing.resolvedAt) {
      throw new Error('Cannot pause a completed SLA clock.');
    }
    if (existing.pausedAt) {
      return existing;
    }

    const now = input.now ?? new Date();
    const intervals = parsePauseIntervals(existing.pauseIntervalsJson);
    intervals.push({ pausedAt: now.toISOString(), resumedAt: null, reason: input.reason });

    await tx.db.sLAClock.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: existing.id } },
      data: {
        status: SlaClockStatus.paused,
        pausedAt: now,
        pauseReason: input.reason.slice(0, 240),
        pauseIntervalsJson: intervals,
      },
    });

    await tx.db.sLAEvent.create({
      data: {
        municipalityId: tx.tenantId,
        slaClockId: existing.id,
        eventType: SlaEventType.clock_paused,
        actorSubject: input.actorSubject,
        reason: input.reason,
        occurredAt: now,
        isSynthetic: existing.isSynthetic,
      },
    });

    return this.findClockById(tx, existing.id);
  }

  async resumeClock(
    tx: TenantTx,
    input: { clockId: string; actorSubject: string; reason?: string; now?: Date },
  ): Promise<SlaClockWithDetails | null> {
    const existing = await this.findClockById(tx, input.clockId);
    if (!existing) return null;
    if (!existing.pausedAt) return existing;

    const now = input.now ?? new Date();
    const intervals = parsePauseIntervals(existing.pauseIntervalsJson);
    const openIdx = intervals.findIndex((i) => i.resumedAt === null);
    let addedMinutes = 0;
    if (openIdx >= 0) {
      const openItem = intervals[openIdx];
      if (openItem) {
        openItem.resumedAt = now.toISOString();
        addedMinutes = Math.max(
          0,
          Math.round((now.getTime() - new Date(openItem.pausedAt).getTime()) / 60_000),
        );
      }
    }

    const nextTotalPaused = existing.totalPausedMinutes + addedMinutes;
    const calendar = slaCalendarConfigSchema.parse(existing.policyVersion.calendarConfigJson);
    const mode = existing.policyVersion.clockMode;
    const nextResponseDueAt = addSlaMinutes(
      existing.startedAt,
      existing.target.responseTargetMinutes + nextTotalPaused,
      mode,
      calendar,
    );
    const nextResolutionDueAt = addSlaMinutes(
      existing.startedAt,
      existing.target.resolutionTargetMinutes + nextTotalPaused,
      mode,
      calendar,
    );

    await tx.db.sLAClock.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: existing.id } },
      data: {
        status: existing.breachedAt ? SlaClockStatus.breached : SlaClockStatus.running,
        pausedAt: null,
        pauseReason: null,
        totalPausedMinutes: nextTotalPaused,
        pauseIntervalsJson: intervals,
        responseDueAt: nextResponseDueAt,
        resolutionDueAt: nextResolutionDueAt,
      },
    });

    await tx.db.sLAEvent.create({
      data: {
        municipalityId: tx.tenantId,
        slaClockId: existing.id,
        eventType: SlaEventType.clock_resumed,
        actorSubject: input.actorSubject,
        reason: input.reason ?? 'SLA clock resumed',
        metadataJson: { addedPausedMinutes: addedMinutes },
        occurredAt: now,
        isSynthetic: existing.isSynthetic,
      },
    });

    return this.findClockById(tx, existing.id);
  }

  async updateClockEvaluation(
    tx: TenantTx,
    input: {
      clockId: string;
      status: SlaClockStatus;
      elapsedMinutes: number;
      pausedMinutes: number;
      percentElapsed: number;
      responseDueAt: Date;
      resolutionDueAt: Date;
      respondedAt?: Date | null;
      resolvedAt?: Date | null;
      markApproachingNotifiedAt?: Date | null;
      markBreachNotifiedAt?: Date | null;
      evaluatedAt: Date;
      eventsToAppend?: Array<{
        eventType: SlaEventType;
        actorSubject: string;
        reason: string;
        metadataJson?: TenantPrisma.InputJsonValue;
      }>;
      isSynthetic: boolean;
    },
  ): Promise<SLAClock> {
    const updated = await tx.db.sLAClock.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.clockId } },
      data: {
        status: input.status,
        elapsedMinutes: Math.max(0, Math.round(input.elapsedMinutes)),
        totalPausedMinutes: Math.max(0, Math.round(input.pausedMinutes)),
        percentElapsed: input.percentElapsed.toFixed(2),
        responseDueAt: input.responseDueAt,
        resolutionDueAt: input.resolutionDueAt,
        ...(input.respondedAt !== undefined ? { respondedAt: input.respondedAt } : {}),
        ...(input.resolvedAt !== undefined ? { resolvedAt: input.resolvedAt } : {}),
        ...(input.markApproachingNotifiedAt
          ? { approachingNotifiedAt: input.markApproachingNotifiedAt }
          : {}),
        ...(input.markBreachNotifiedAt
          ? { breachNotifiedAt: input.markBreachNotifiedAt, breachedAt: input.markBreachNotifiedAt }
          : {}),
        lastEvaluatedAt: input.evaluatedAt,
      },
    });

    for (const ev of input.eventsToAppend ?? []) {
      await tx.db.sLAEvent.create({
        data: {
          municipalityId: tx.tenantId,
          slaClockId: input.clockId,
          eventType: ev.eventType,
          actorSubject: ev.actorSubject,
          reason: ev.reason,
          ...(ev.metadataJson !== undefined ? { metadataJson: ev.metadataJson } : {}),
          occurredAt: input.evaluatedAt,
          isSynthetic: input.isSynthetic,
        },
      });
    }

    return updated;
  }

  async configureEscalationPolicy(
    tx: TenantTx,
    input: ConfigureEscalationPolicyInput,
  ): Promise<EscalationPolicy> {
    const validated = escalationPolicyConfigSchema.parse(input.config);
    const existing = await tx.db.escalationPolicy.findUnique({
      where: { municipalityId_code: { municipalityId: tx.tenantId, code: input.code } },
    });

    if (existing) {
      return tx.db.escalationPolicy.update({
        where: { municipalityId_id: { municipalityId: tx.tenantId, id: existing.id } },
        data: {
          name: input.name,
          description: input.description ?? existing.description,
          slaCategory: input.slaCategory,
          levelsConfigJson: validated,
          cooldownMinutes: validated.cooldownMinutes,
          outageClusterThreshold: validated.outageClusterThreshold,
          outageSuppressionWindowMinutes: validated.outageSuppressionWindowMinutes,
          version: { increment: 1 },
        },
      });
    }

    return tx.db.escalationPolicy.create({
      data: {
        municipalityId: tx.tenantId,
        code: input.code,
        name: input.name,
        description: input.description ?? null,
        slaCategory: input.slaCategory,
        levelsConfigJson: validated,
        cooldownMinutes: validated.cooldownMinutes,
        outageClusterThreshold: validated.outageClusterThreshold,
        outageSuppressionWindowMinutes: validated.outageSuppressionWindowMinutes,
        isActive: true,
        isSynthetic: input.isSynthetic ?? false,
        createdBy: input.createdBy,
      },
    });
  }

  async listEscalationPolicies(
    tx: TenantTx,
    opts?: { slaCategory?: SlaCategory; activeOnly?: boolean },
  ): Promise<EscalationPolicy[]> {
    return tx.db.escalationPolicy.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(opts?.slaCategory ? { slaCategory: opts.slaCategory } : {}),
        ...(opts?.activeOnly ? { isActive: true } : {}),
      },
      orderBy: [{ slaCategory: 'asc' }, { code: 'asc' }],
      take: 100,
    });
  }

  async listExistingEscalationDedupeKeys(tx: TenantTx, dedupeKeys: string[]): Promise<Set<string>> {
    if (dedupeKeys.length === 0) return new Set<string>();
    const rows = await tx.db.escalation.findMany({
      where: { municipalityId: tx.tenantId, dedupeKey: { in: dedupeKeys } },
      select: { dedupeKey: true },
    });
    return new Set(rows.map((r) => r.dedupeKey));
  }

  async countRecentEscalationsByOutageGroup(tx: TenantTx, since: Date): Promise<Record<string, number>> {
    const rows = await tx.db.escalation.findMany({
      where: { municipalityId: tx.tenantId, triggeredAt: { gte: since } },
      select: { outageGroupKey: true },
      take: 5_000,
    });
    const counts: Record<string, number> = {};
    for (const r of rows) {
      counts[r.outageGroupKey] = (counts[r.outageGroupKey] ?? 0) + 1;
    }
    return counts;
  }

  async recordEscalationIdempotent(
    tx: TenantTx,
    input: RecordEscalationInput,
  ): Promise<{ escalation: Escalation; created: boolean }> {
    const existing = await tx.db.escalation.findUnique({
      where: {
        municipalityId_dedupeKey: {
          municipalityId: tx.tenantId,
          dedupeKey: input.dedupeKey,
        },
      },
    });
    if (existing) {
      return { escalation: existing, created: false };
    }

    const now = input.triggeredAt ?? new Date();
    const created = await tx.db.escalation.create({
      data: {
        municipalityId: tx.tenantId,
        escalationPolicyId: input.escalationPolicyId,
        slaClockId: input.slaClockId ?? null,
        entityType: input.entityType,
        entityId: input.entityId,
        entityRef: input.entityRef,
        level: input.level,
        triggerType: input.triggerType,
        targetRole: input.targetRole,
        targetGroup: input.targetGroup,
        channels: input.channels,
        outageGroupKey: input.outageGroupKey,
        outageAggregateCount: input.outageAggregateCount,
        dedupeKey: input.dedupeKey,
        status: input.suppressedByOutageFlood
          ? EscalationStatus.suppressed_outage_flood
          : EscalationStatus.triggered,
        summary: input.summary,
        notificationId: input.notificationId ?? null,
        triggeredAt: now,
        isSynthetic: input.isSynthetic ?? false,
      },
    });

    if (input.slaClockId) {
      await tx.db.sLAEvent.create({
        data: {
          municipalityId: tx.tenantId,
          slaClockId: input.slaClockId,
          eventType: SlaEventType.escalation_triggered,
          actorSubject: 'sla-escalation-engine',
          reason: input.suppressedByOutageFlood
            ? `Level ${input.level} escalation recorded as outage flood-suppressed (${input.outageAggregateCount} clustered events)`
            : `Level ${input.level} escalation dispatched to ${input.targetGroup} (${input.targetRole})`,
          metadataJson: { escalationId: created.id, level: input.level },
          occurredAt: now,
          isSynthetic: input.isSynthetic ?? false,
        },
      });
    }

    return { escalation: created, created: true };
  }

  async listEscalations(
    tx: TenantTx,
    opts: {
      status?: EscalationStatus;
      outageGroupKey?: string;
      slaClockId?: string;
      limit: number;
      afterId?: string | null;
    },
  ): Promise<{ items: EscalationWithPolicy[]; hasNextPage: boolean }> {
    const rows = await tx.db.escalation.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(opts.status ? { status: opts.status } : {}),
        ...(opts.outageGroupKey ? { outageGroupKey: opts.outageGroupKey } : {}),
        ...(opts.slaClockId ? { slaClockId: opts.slaClockId } : {}),
        ...(opts.afterId ? { id: { lt: opts.afterId } } : {}),
      },
      include: { policy: true },
      orderBy: [{ triggeredAt: 'desc' }, { id: 'desc' }],
      take: opts.limit + 1,
    });
    const hasNextPage = rows.length > opts.limit;
    return { items: hasNextPage ? rows.slice(0, opts.limit) : rows, hasNextPage };
  }

  async acknowledgeEscalation(
    tx: TenantTx,
    input: { escalationId: string; acknowledgedBy: string; note: string; resolve?: boolean },
  ): Promise<EscalationWithPolicy | null> {
    const existing = await tx.db.escalation.findUnique({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: input.escalationId } },
    });
    if (!existing) return null;

    const now = new Date();
    return tx.db.escalation.update({
      where: { municipalityId_id: { municipalityId: tx.tenantId, id: existing.id } },
      data: {
        status: input.resolve ? EscalationStatus.resolved : EscalationStatus.acknowledged,
        acknowledgedBy: input.acknowledgedBy,
        acknowledgedAt: now,
        acknowledgementNote: input.note,
      },
      include: { policy: true },
    });
  }
}
