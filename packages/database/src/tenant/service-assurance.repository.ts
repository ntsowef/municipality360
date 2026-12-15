import { randomUUID } from 'node:crypto';

import {
  computeServiceBacklogSnapshots,
  reconcileServiceWorkOrders,
  resolveEffectiveServiceStandard,
  resolveServiceCategory,
  type ServiceCategoryRecord,
  type ServiceRequestIntelligenceInput,
  type ServiceStandardRecord,
  type ServiceWorkOrderInput,
  type SyntheticServiceWorkOrdersDataset,
  type WorkOrderReconciliationReport,
} from '@m360/service-engine';
import {
  addSlaMinutes,
  computeEscalationDedupeKey,
  DEFAULT_ESCALATION_POLICY_TEMPLATES,
  DEFAULT_SLA_POLICY_TEMPLATES,
  escalationPolicyConfigSchema,
  evaluateSlaClock,
  planEscalationsWithFloodSuppression,
  slaCalendarConfigSchema,
  type EscalationCandidate,
  type SlaPauseInterval,
} from '@m360/workflow-engine';

import {
  Prisma,
  type CanonicalServiceRequest,
  type CanonicalWorkOrder,
  type OrgUnit,
  type ServiceBacklogSnapshot,
  type SourceSystem,
} from '../generated/tenant-prisma/client.js';
import {
  CanonicalPriority,
  DataClassification,
  EscalationStatus,
  NotificationChannel,
  ServiceRequestStatus,
  SlaCategory,
  SlaClockStatus,
  SlaEventType,
  SourceSystemCategory,
  SourceSystemEnvironment,
  SourceSystemStatus,
  WorkOrderStatus,
} from '../generated/tenant-prisma/enums.js';
import { NotificationRepository } from '../repositories/notification.repository.js';
import { OutboxRepository } from '../repositories/outbox.repository.js';
import { ServiceDeliveryRepository } from './service-delivery.repository.js';
import {
  SlaEscalationRepository,
  type EscalationWithPolicy,
  type SlaClockWithDetails,
} from './sla-escalation.repository.js';
import type { TenantTx } from './tenant-context.js';

export type CanonicalWorkOrderWithRelations = CanonicalWorkOrder & {
  sourceSystem: Pick<SourceSystem, 'id' | 'code' | 'name'>;
  orgUnit: Pick<OrgUnit, 'id' | 'code' | 'name'> | null;
  serviceRequest: Pick<
    CanonicalServiceRequest,
    'id' | 'externalReference' | 'serviceCategory' | 'serviceSubcategory' | 'normalisedStatus' | 'ward'
  > | null;
};

export interface ListServiceWorkOrdersOptions {
  first: number;
  afterWorkOrderRef?: string | null;
  search?: string | null;
  status?: WorkOrderStatus | null;
  priority?: CanonicalPriority | null;
  department?: string | null;
  openOnly?: boolean | null;
}

export interface ListBacklogSnapshotsOptions {
  scopeType?: 'municipality' | 'service_category' | 'ward' | null;
  snapshotDateFrom?: string | null;
  snapshotDateTo?: string | null;
  serviceCategoryId?: string | null;
  limit?: number | null;
}

export interface ServiceSlaAndEscalationPassSummary {
  asOf: string;
  clocksEnrolled: number;
  clocksEvaluated: number;
  clocksMet: number;
  newlyApproaching: number;
  newlyBreached: number;
  totalBreachedClocks: number;
  totalApproachingClocks: number;
  escalationsCreated: number;
  escalationsSuppressedFlood: number;
  notificationsDispatched: number;
  usesDemonstrationStandards: boolean;
}

export interface SyntheticWorkOrdersImportSummary {
  workOrdersImported: number;
  linkedToRequests: number;
  orphanWorkOrders: number;
  asOf: string;
}

const OPEN_WO_STATUSES: WorkOrderStatus[] = [
  WorkOrderStatus.created,
  WorkOrderStatus.scheduled,
  WorkOrderStatus.dispatched,
  WorkOrderStatus.in_progress,
  WorkOrderStatus.on_hold,
  WorkOrderStatus.reopened,
];

const CLOSED_SR_STATUSES = new Set<ServiceRequestStatus>([
  ServiceRequestStatus.resolved,
  ServiceRequestStatus.closed,
  ServiceRequestStatus.cancelled,
]);

function formatDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function toUtcDate(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00.000Z`);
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
 * Tenant-scoped repository for Phase 4B Sprint 5 M360 Service Work Order Reconciliation,
 * Backlog Snapshots, SLA Monitoring & Multi-Level Escalations.
 *
 * Strictly `TenantTx`-only with sequential awaits, directly reusing Phase 3's `CanonicalWorkOrder`,
 * `SlaEscalationRepository` (`SLAClock`/`SLAEvent`/`Escalation`), `NotificationRepository`,
 * `OutboxRepository`, and `@m360/workflow-engine`.
 */
export class ServiceAssuranceRepository {
  private readonly deliveryRepo = new ServiceDeliveryRepository();
  private readonly slaRepo = new SlaEscalationRepository();
  private readonly notifRepo = new NotificationRepository();
  private readonly outboxRepo = new OutboxRepository();

  async listWorkOrders(
    tx: TenantTx,
    options: ListServiceWorkOrdersOptions,
  ): Promise<{ rows: CanonicalWorkOrderWithRelations[]; hasNextPage: boolean }> {
    const first = Math.min(Math.max(options.first, 1), 100);
    const baseWhere: Prisma.CanonicalWorkOrderWhereInput = {
      municipalityId: tx.tenantId,
      ...(options.status ? { normalisedStatus: options.status } : {}),
      ...(options.openOnly ? { normalisedStatus: { in: OPEN_WO_STATUSES } } : {}),
      ...(options.priority ? { priority: options.priority } : {}),
      ...(options.department
        ? { responsibleDepartment: { contains: options.department.trim(), mode: 'insensitive' } }
        : {}),
      ...(options.search
        ? {
            OR: [
              { externalWorkOrderRef: { contains: options.search.trim(), mode: 'insensitive' } },
              { workCategory: { contains: options.search.trim(), mode: 'insensitive' } },
              { assignedTeamRef: { contains: options.search.trim(), mode: 'insensitive' } },
              { responsibleDepartment: { contains: options.search.trim(), mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const pageWhere: Prisma.CanonicalWorkOrderWhereInput = options.afterWorkOrderRef
      ? { AND: [baseWhere, { externalWorkOrderRef: { gt: options.afterWorkOrderRef } }] }
      : baseWhere;

    const fetched = await tx.db.canonicalWorkOrder.findMany({
      where: pageWhere,
      include: {
        sourceSystem: { select: { id: true, code: true, name: true } },
        orgUnit: { select: { id: true, code: true, name: true } },
        serviceRequest: {
          select: {
            id: true,
            externalReference: true,
            serviceCategory: true,
            serviceSubcategory: true,
            normalisedStatus: true,
            ward: true,
          },
        },
      },
      orderBy: [{ externalWorkOrderRef: 'asc' }],
      take: first + 1,
    });

    const hasNextPage = fetched.length > first;
    return { rows: hasNextPage ? fetched.slice(0, first) : fetched, hasNextPage };
  }

  async reconcileWorkOrders(
    tx: TenantTx,
    options: {
      asOfIso?: string | null;
      syncGracePeriodMinutes?: number | null;
      serviceCategory?: string | null;
      limit?: number | null;
    } = {},
  ): Promise<WorkOrderReconciliationReport> {
    const asOfIso = options.asOfIso ?? new Date().toISOString();
    const limit = Math.min(Math.max(options.limit ?? 500, 1), 2000);

    const catRows = await tx.db.serviceCategory.findMany({
      where: { municipalityId: tx.tenantId },
      orderBy: [{ code: 'asc' }],
    });
    const stdRows = await tx.db.serviceStandard.findMany({
      where: { municipalityId: tx.tenantId },
      orderBy: [{ effectiveFrom: 'desc' }],
    });
    const srRows = await tx.db.canonicalServiceRequest.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(options.serviceCategory
          ? {
              OR: [
                { serviceCategory: { equals: options.serviceCategory.trim(), mode: 'insensitive' } },
                { serviceSubcategory: { equals: options.serviceCategory.trim(), mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      orderBy: [{ reportedAt: 'desc' }, { externalReference: 'asc' }],
      take: limit,
    });
    const woRows = await tx.db.canonicalWorkOrder.findMany({
      where: { municipalityId: tx.tenantId },
      orderBy: [{ externalWorkOrderRef: 'asc' }],
      take: limit * 2,
    });

    const categories: ServiceCategoryRecord[] = catRows.map((c) => ({
      id: c.id,
      parentId: c.parentId,
      code: c.code,
      name: c.name,
      domain: c.domain,
      defaultPriority: c.defaultPriority,
      defaultOrgUnitId: c.defaultOrgUnitId,
      expectedRoutingDepartment: c.expectedRoutingDepartment,
      requiresCompletionEvidence: c.requiresCompletionEvidence,
      allowsMultipleWorkOrders: c.allowsMultipleWorkOrders,
      duplicateRadiusMeters: c.duplicateRadiusMeters,
      duplicateWindowHours: c.duplicateWindowHours,
      isActive: c.isActive,
    }));

    const standards: ServiceStandardRecord[] = stdRows.map((s) => ({
      id: s.id,
      standardCode: s.standardCode,
      name: s.name,
      serviceCategoryId: s.serviceCategoryId,
      priority: s.priority,
      acknowledgementTargetMinutes: s.acknowledgementTargetMinutes,
      responseTargetMinutes: s.responseTargetMinutes,
      resolutionTargetMinutes: s.resolutionTargetMinutes,
      staleThresholdHours: s.staleThresholdHours,
      clockMode: s.clockMode,
      effectiveFrom: formatDateOnly(s.effectiveFrom),
      effectiveTo: s.effectiveTo ? formatDateOnly(s.effectiveTo) : null,
      councilResolutionRef: s.councilResolutionRef,
      isDemonstrationTarget: s.isDemonstrationTarget,
      isActive: s.isActive,
    }));

    const requests: ServiceRequestIntelligenceInput[] = srRows.map((sr) => ({
      id: sr.id,
      externalReference: sr.externalReference,
      serviceCategory: sr.serviceCategory,
      serviceSubcategory: sr.serviceSubcategory,
      priority: sr.priority,
      normalisedStatus: sr.normalisedStatus,
      orgUnitId: sr.orgUnitId,
      department: sr.department,
      geoAreaId: sr.geoAreaId,
      ward: sr.ward,
      region: sr.region,
      assetReferenceId: sr.assetReferenceId,
      latitude: sr.latitude !== null ? Number(sr.latitude.toString()) : null,
      longitude: sr.longitude !== null ? Number(sr.longitude.toString()) : null,
      reportedAt: sr.reportedAt.toISOString(),
      sourceUpdatedAt: sr.sourceUpdatedAt ? sr.sourceUpdatedAt.toISOString() : null,
      resolvedAt: sr.resolvedAt ? sr.resolvedAt.toISOString() : null,
      lastSourceEventAt: sr.lastSourceEventAt.toISOString(),
      isSynthetic: sr.isSynthetic,
    }));

    const workOrders: ServiceWorkOrderInput[] = woRows.map((wo) => ({
      id: wo.id,
      externalWorkOrderRef: wo.externalWorkOrderRef,
      serviceRequestId: wo.serviceRequestId,
      relatedServiceRequestRefs: wo.relatedServiceRequestRefs,
      orgUnitId: wo.orgUnitId,
      responsibleDepartment: wo.responsibleDepartment,
      assignedTeamRef: wo.assignedTeamRef,
      workCategory: wo.workCategory,
      priority: wo.priority,
      normalisedStatus: wo.normalisedStatus,
      scheduledAt: wo.scheduledAt ? wo.scheduledAt.toISOString() : null,
      startedAt: wo.startedAt ? wo.startedAt.toISOString() : null,
      completedAt: wo.completedAt ? wo.completedAt.toISOString() : null,
      sourceUpdatedAt: wo.sourceUpdatedAt ? wo.sourceUpdatedAt.toISOString() : null,
      lastSourceEventAt: wo.lastSourceEventAt ? wo.lastSourceEventAt.toISOString() : null,
      completionEvidenceRefs: wo.completionEvidenceRefs,
      isSynthetic: wo.isSynthetic,
    }));

    return reconcileServiceWorkOrders({
      asOfIso,
      categories,
      standards,
      requests,
      workOrders,
      syncGracePeriodMinutes: options.syncGracePeriodMinutes ?? 60,
    });
  }

  /**
   * Enrolls open `CanonicalServiceRequest` records into Phase 3 `tenant.sla_clock` (`service_delivery`),
   * evaluates all active service-delivery clocks via `@m360/workflow-engine.evaluateSlaClock`,
   * plans multi-level escalations with outage flood suppression, and dispatches Phase 1 in-app notifications.
   * Re-running is 100% idempotent (0 duplicate clocks or escalations).
   */
  async runServiceSlaAndEscalationPass(
    tx: TenantTx,
    options: {
      asOfIso?: string | null;
      actorSubject: string;
      correlationId: string;
      isSynthetic?: boolean;
    },
  ): Promise<ServiceSlaAndEscalationPassSummary> {
    const evalTime = options.asOfIso ? new Date(options.asOfIso) : new Date();
    const asOf = evalTime.toISOString();

    // 1. Ensure an active service_delivery SLAPolicy exists (reuse Phase 3 seeded policy if present)
    let slaPolicies = (
      await this.slaRepo.listSlaPolicies(tx, {
        category: SlaCategory.service_delivery,
        isActive: true,
        limit: 10,
      })
    ).items;

    if (slaPolicies.length === 0) {
      const tpl = DEFAULT_SLA_POLICY_TEMPLATES.find((t) => t.category === 'service_delivery');
      if (tpl) {
        const created = await this.slaRepo.configureSlaPolicy(tx, {
          code: tpl.code,
          name: tpl.name,
          description: tpl.description,
          category: SlaCategory.service_delivery,
          config: tpl.config,
          createdBy: options.actorSubject,
          isSynthetic: options.isSynthetic ?? false,
        });
        slaPolicies = [created];
      }
    }

    const activePolicy = slaPolicies[0];
    const activeVersion = activePolicy?.versions.find((v) => v.isActive) ?? activePolicy?.versions[0];
    if (!activePolicy || !activeVersion || activeVersion.targets.length === 0) {
      return {
        asOf,
        clocksEnrolled: 0,
        clocksEvaluated: 0,
        clocksMet: 0,
        newlyApproaching: 0,
        newlyBreached: 0,
        totalBreachedClocks: 0,
        totalApproachingClocks: 0,
        escalationsCreated: 0,
        escalationsSuppressedFlood: 0,
        notificationsDispatched: 0,
        usesDemonstrationStandards: true,
      };
    }

    // 2. Ensure an active service_delivery EscalationPolicy exists (reuse Phase 3 seeded policy if present)
    let escPolicies = await this.slaRepo.listEscalationPolicies(tx, {
      slaCategory: SlaCategory.service_delivery,
      activeOnly: true,
    });
    if (escPolicies.length === 0) {
      const escTpl = DEFAULT_ESCALATION_POLICY_TEMPLATES.find((t) => t.slaCategory === 'service_delivery');
      if (escTpl) {
        const createdEsc = await this.slaRepo.configureEscalationPolicy(tx, {
          code: escTpl.code,
          name: escTpl.name,
          description: escTpl.description,
          slaCategory: SlaCategory.service_delivery,
          config: escTpl.config,
          createdBy: options.actorSubject,
          isSynthetic: options.isSynthetic ?? false,
        });
        escPolicies = [createdEsc];
      }
    }

    // 3. Load Sprint 4 categories, standards, and CanonicalServiceRequests
    const catRows = await tx.db.serviceCategory.findMany({ where: { municipalityId: tx.tenantId } });
    const stdRows = await tx.db.serviceStandard.findMany({ where: { municipalityId: tx.tenantId } });
    const srRows = await tx.db.canonicalServiceRequest.findMany({
      where: { municipalityId: tx.tenantId },
      orderBy: [{ reportedAt: 'desc' }],
      take: 500,
    });

    const categories: ServiceCategoryRecord[] = catRows.map((c) => ({
      id: c.id,
      parentId: c.parentId,
      code: c.code,
      name: c.name,
      domain: c.domain,
      defaultPriority: c.defaultPriority,
      defaultOrgUnitId: c.defaultOrgUnitId,
      expectedRoutingDepartment: c.expectedRoutingDepartment,
      requiresCompletionEvidence: c.requiresCompletionEvidence,
      allowsMultipleWorkOrders: c.allowsMultipleWorkOrders,
      duplicateRadiusMeters: c.duplicateRadiusMeters,
      duplicateWindowHours: c.duplicateWindowHours,
      isActive: c.isActive,
    }));
    const standards: ServiceStandardRecord[] = stdRows.map((s) => ({
      id: s.id,
      standardCode: s.standardCode,
      name: s.name,
      serviceCategoryId: s.serviceCategoryId,
      priority: s.priority,
      acknowledgementTargetMinutes: s.acknowledgementTargetMinutes,
      responseTargetMinutes: s.responseTargetMinutes,
      resolutionTargetMinutes: s.resolutionTargetMinutes,
      staleThresholdHours: s.staleThresholdHours,
      clockMode: s.clockMode,
      effectiveFrom: formatDateOnly(s.effectiveFrom),
      effectiveTo: s.effectiveTo ? formatDateOnly(s.effectiveTo) : null,
      councilResolutionRef: s.councilResolutionRef,
      isDemonstrationTarget: s.isDemonstrationTarget,
      isActive: s.isActive,
    }));

    const srById = new Map(srRows.map((r) => [r.id, r]));
    const policyCalendar = slaCalendarConfigSchema.parse(activeVersion.calendarConfigJson);
    let clocksEnrolled = 0;
    let usesDemonstrationStandards = activePolicy.isDemonstrationTarget;

    // 4. Enroll open SRs onto Phase 3 SLAClock using Sprint 4 ServiceStandard targets when available
    for (const sr of srRows) {
      if (CLOSED_SR_STATUSES.has(sr.normalisedStatus)) continue;
      const category = resolveServiceCategory(
        { serviceCategory: sr.serviceCategory, serviceSubcategory: sr.serviceSubcategory },
        categories,
      );
      const standard = resolveEffectiveServiceStandard(
        category,
        sr.priority,
        sr.reportedAt.toISOString(),
        standards,
      );
      if (standard?.isDemonstrationTarget) {
        usesDemonstrationStandards = true;
      }

      const policyTarget =
        activeVersion.targets.find((t) => t.severityOrPriority.toLowerCase() === sr.priority) ??
        activeVersion.targets[0];
      if (!policyTarget) continue;

      const respMin = standard?.responseTargetMinutes ?? policyTarget.responseTargetMinutes;
      const resMin = standard?.resolutionTargetMinutes ?? policyTarget.resolutionTargetMinutes;
      const clockMode = standard?.clockMode ?? activeVersion.clockMode;
      const responseDueAt = addSlaMinutes(sr.reportedAt, respMin, clockMode, policyCalendar);
      const resolutionDueAt = addSlaMinutes(sr.reportedAt, resMin, clockMode, policyCalendar);

      const enrolled = await this.slaRepo.ensureSlaClock(tx, {
        slaPolicyId: activePolicy.id,
        slaPolicyVersionId: activeVersion.id,
        slaTargetId: policyTarget.id,
        slaCategory: SlaCategory.service_delivery,
        entityType: 'service_request',
        entityId: sr.id,
        entityRef: sr.externalReference,
        severityOrPriority: sr.priority,
        outageGroupKey: `service_category:${(category?.code ?? sr.serviceCategory).toUpperCase()}`,
        startedAt: sr.reportedAt,
        responseDueAt,
        resolutionDueAt,
        isDemonstrationTarget: standard ? standard.isDemonstrationTarget : activePolicy.isDemonstrationTarget,
        actorSubject: options.actorSubject,
        isSynthetic: sr.isSynthetic,
      });
      if (enrolled.created) clocksEnrolled += 1;
    }

    // 5. Evaluate active service_delivery SLA clocks using @m360/workflow-engine
    const activeClocks = (await this.slaRepo.listActiveClocksForEvaluation(tx, 500)).filter(
      (c) => c.slaCategory === SlaCategory.service_delivery,
    );

    let clocksEvaluated = 0;
    let clocksMet = 0;
    let newlyApproaching = 0;
    let newlyBreached = 0;
    let totalBreachedClocks = 0;
    let totalApproachingClocks = 0;
    const escalationCandidates: Array<{
      clockId: string;
      isSynthetic: boolean;
      candidate: EscalationCandidate;
    }> = [];

    for (const clock of activeClocks) {
      clocksEvaluated += 1;
      const sr = srById.get(clock.entityId);
      const category = sr
        ? resolveServiceCategory(
            { serviceCategory: sr.serviceCategory, serviceSubcategory: sr.serviceSubcategory },
            categories,
          )
        : null;
      const standard = sr
        ? resolveEffectiveServiceStandard(category, sr.priority, sr.reportedAt.toISOString(), standards)
        : null;

      const calendar = slaCalendarConfigSchema.parse(clock.policyVersion.calendarConfigJson);
      const pauseIntervals = parsePauseIntervals(clock.pauseIntervalsJson);
      const resolvedAt = sr?.resolvedAt ?? clock.resolvedAt;
      const clockMode = standard?.clockMode ?? clock.policyVersion.clockMode;

      const evalResult = evaluateSlaClock({
        startedAt: clock.startedAt,
        now: evalTime,
        clockMode,
        calendar,
        target: {
          severityOrPriority: clock.target.severityOrPriority,
          responseTargetMinutes: standard?.responseTargetMinutes ?? clock.target.responseTargetMinutes,
          resolutionTargetMinutes: standard?.resolutionTargetMinutes ?? clock.target.resolutionTargetMinutes,
          warningThresholdPercent: clock.target.warningThresholdPercent,
          syncGracePeriodMinutes: clock.target.syncGracePeriodMinutes,
        },
        pauseIntervals,
        isPaused: clock.pausedAt !== null,
        respondedAt: clock.respondedAt,
        resolvedAt,
        approachingNotifiedAt: clock.approachingNotifiedAt,
        breachNotifiedAt: clock.breachNotifiedAt,
      });

      const eventsToAppend: Array<{ eventType: SlaEventType; actorSubject: string; reason: string }> = [];

      if (evalResult.status === 'met') {
        clocksMet += 1;
        eventsToAppend.push({
          eventType: SlaEventType.clock_met,
          actorSubject: options.actorSubject,
          reason: `Service request ${clock.entityRef} resolved within SLA target.`,
        });
      }
      if (evalResult.newlyApproaching) {
        newlyApproaching += 1;
        eventsToAppend.push({
          eventType: SlaEventType.approaching_threshold,
          actorSubject: options.actorSubject,
          reason: `Service SLA clock reached ${evalResult.percentElapsed}% (${evalResult.elapsedMinutes}/${evalResult.effectiveTargetMinutes} min).`,
        });
      }
      if (evalResult.newlyBreached) {
        newlyBreached += 1;
        eventsToAppend.push({
          eventType: evalResult.resolutionBreached
            ? SlaEventType.resolution_breached
            : SlaEventType.response_breached,
          actorSubject: options.actorSubject,
          reason: `Service SLA target breached (${evalResult.elapsedMinutes} min vs ${evalResult.effectiveTargetMinutes} min target).`,
        });
      }

      await this.slaRepo.updateClockEvaluation(tx, {
        clockId: clock.id,
        status: evalResult.status,
        elapsedMinutes: evalResult.elapsedMinutes,
        pausedMinutes: evalResult.pausedMinutes,
        percentElapsed: evalResult.percentElapsed,
        responseDueAt: evalResult.responseDueAt,
        resolutionDueAt: evalResult.resolutionDueAt,
        ...(resolvedAt ? { resolvedAt } : {}),
        markApproachingNotifiedAt: evalResult.newlyApproaching ? evalTime : null,
        markBreachNotifiedAt: evalResult.newlyBreached ? evalTime : null,
        evaluatedAt: evalTime,
        eventsToAppend,
        isSynthetic: clock.isSynthetic,
      });

      if (evalResult.status === 'breached') totalBreachedClocks += 1;
      if (evalResult.status === 'approaching') totalApproachingClocks += 1;

      if (evalResult.status === 'approaching' || evalResult.status === 'breached') {
        const triggerType = evalResult.status === 'breached' ? 'breached' : 'approaching';
        const breachStart = clock.breachedAt ?? evalTime;
        const minutesPastTrigger =
          evalResult.status === 'breached'
            ? Math.max(0, Math.round((evalTime.getTime() - breachStart.getTime()) / 60_000))
            : 0;

        escalationCandidates.push({
          clockId: clock.id,
          isSynthetic: clock.isSynthetic,
          candidate: {
            entityType: clock.entityType,
            entityId: clock.entityId,
            entityRef: clock.entityRef,
            outageGroupKey: clock.outageGroupKey,
            triggerType,
            minutesPastTrigger,
            severity: clock.severityOrPriority,
            summary: `Service SLA ${evalResult.status.toUpperCase()}: ${clock.entityRef} at ${evalResult.percentElapsed}% elapsed (${standard?.standardCode ?? clock.policy.code})`,
          },
        });
      }
    }

    // 6. Plan & record multi-level escalations with outage flood suppression (0 duplicates on replay)
    let escalationsCreated = 0;
    let escalationsSuppressedFlood = 0;
    let notificationsDispatched = 0;

    if (escalationCandidates.length > 0 && escPolicies.length > 0) {
      for (const escPol of escPolicies) {
        const parsedEsc = escalationPolicyConfigSchema.parse(escPol.levelsConfigJson);
        const windowSince = new Date(evalTime.getTime() - parsedEsc.outageSuppressionWindowMinutes * 60_000);
        const recentCounts = await this.slaRepo.countRecentEscalationsByOutageGroup(tx, windowSince);

        const candidateKeys: string[] = [];
        for (const item of escalationCandidates) {
          for (const lvl of parsedEsc.levels) {
            candidateKeys.push(
              computeEscalationDedupeKey({
                municipalityId: tx.tenantId,
                escalationPolicyId: escPol.id,
                entityType: item.candidate.entityType,
                entityId: item.candidate.entityId,
                level: lvl.level,
                triggerType: item.candidate.triggerType,
              }),
            );
          }
        }
        const existingKeys = await this.slaRepo.listExistingEscalationDedupeKeys(tx, candidateKeys);
        const planned = planEscalationsWithFloodSuppression({
          municipalityId: tx.tenantId,
          escalationPolicyId: escPol.id,
          config: parsedEsc,
          candidates: escalationCandidates.map((c) => c.candidate),
          existingDedupeKeys: existingKeys,
          recentOutageCountsByGroup: recentCounts,
        });

        const itemByEntityId = new Map(escalationCandidates.map((c) => [c.candidate.entityId, c]));

        for (const action of planned.actions) {
          const sourceItem = itemByEntityId.get(action.candidate.entityId);
          let notificationId: string | null = null;

          if (!action.suppressedByOutageFlood) {
            const title =
              action.outageAggregateCount > 1
                ? `[M360 Service L${action.levelConfig.level} Outage Advisory] ${action.outageAggregateCount} clustered SLA breaches on ${action.candidate.outageGroupKey}`
                : `[M360 Service L${action.levelConfig.level} SLA Escalation] ${action.candidate.entityRef}`;
            const body =
              action.outageAggregateCount > 1
                ? `${action.outageAggregateCount} clustered service-delivery SLA alerts on ${action.candidate.outageGroupKey}. Individual notifications suppressed to prevent alert flooding. Lead: ${action.candidate.summary}`
                : `${action.candidate.summary} (Target group: ${action.levelConfig.targetGroup}, Role: ${action.levelConfig.targetRole}).`;

            const notif = await this.notifRepo.create(tx, {
              recipientSubject: `group:${action.levelConfig.targetGroup}`,
              channel: NotificationChannel.in_app,
              category: 'sla_escalation_service_delivery',
              title: title.slice(0, 200),
              body,
              correlationId: options.correlationId,
              isSynthetic: sourceItem?.isSynthetic ?? false,
            });
            notificationId = notif.id;
            notificationsDispatched += 1;

            await this.outboxRepo.publish(tx, {
              topic: 'notification.dispatch',
              correlationId: options.correlationId,
              payload: {
                notificationId: notif.id,
                channel: 'in_app',
                category: notif.category,
                title: notif.title,
                body: notif.body,
              },
            });
          }

          const rec = await this.slaRepo.recordEscalationIdempotent(tx, {
            escalationPolicyId: escPol.id,
            slaClockId: sourceItem?.clockId ?? null,
            entityType: action.candidate.entityType,
            entityId: action.candidate.entityId,
            entityRef: action.candidate.entityRef,
            level: action.levelConfig.level,
            triggerType: action.candidate.triggerType,
            targetRole: action.levelConfig.targetRole,
            targetGroup: action.levelConfig.targetGroup,
            channels: action.levelConfig.channels,
            outageGroupKey: action.candidate.outageGroupKey,
            outageAggregateCount: action.outageAggregateCount,
            dedupeKey: action.dedupeKey,
            suppressedByOutageFlood: action.suppressedByOutageFlood,
            summary: action.candidate.summary,
            notificationId,
            triggeredAt: evalTime,
            isSynthetic: sourceItem?.isSynthetic ?? false,
          });
          if (rec.created) {
            if (action.suppressedByOutageFlood) {
              escalationsSuppressedFlood += 1;
            } else {
              escalationsCreated += 1;
            }
          }
        }
      }
    }

    return {
      asOf,
      clocksEnrolled,
      clocksEvaluated,
      clocksMet,
      newlyApproaching,
      newlyBreached,
      totalBreachedClocks,
      totalApproachingClocks,
      escalationsCreated,
      escalationsSuppressedFlood,
      notificationsDispatched,
      usesDemonstrationStandards,
    };
  }

  /**
   * Idempotently captures municipality-wide, per-category, and per-ward Service Backlog Snapshots
   * into `tenant.service_backlog_snapshot` keyed uniquely by `(municipalityId, snapshotDate, scopeKey)`.
   */
  async captureBacklogSnapshots(
    tx: TenantTx,
    options: {
      asOfIso?: string | null;
      actorSubject: string;
      syncGracePeriodMinutes?: number | null;
    },
  ): Promise<ServiceBacklogSnapshot[]> {
    const asOfIso = options.asOfIso ?? new Date().toISOString();
    const snapshotDate = asOfIso.slice(0, 10);

    const intelligence = await this.deliveryRepo.evaluateServiceRequestIntelligence(tx, {
      asOfIso,
      limit: 2000,
    });
    const reconciliation = await this.reconcileWorkOrders(tx, {
      asOfIso,
      syncGracePeriodMinutes: options.syncGracePeriodMinutes ?? 60,
      limit: 2000,
    });
    const catRows = await tx.db.serviceCategory.findMany({ where: { municipalityId: tx.tenantId } });
    const categories: ServiceCategoryRecord[] = catRows.map((c) => ({
      id: c.id,
      parentId: c.parentId,
      code: c.code,
      name: c.name,
      domain: c.domain,
      defaultPriority: c.defaultPriority,
      defaultOrgUnitId: c.defaultOrgUnitId,
      expectedRoutingDepartment: c.expectedRoutingDepartment,
      requiresCompletionEvidence: c.requiresCompletionEvidence,
      allowsMultipleWorkOrders: c.allowsMultipleWorkOrders,
      duplicateRadiusMeters: c.duplicateRadiusMeters,
      duplicateWindowHours: c.duplicateWindowHours,
      isActive: c.isActive,
    }));

    // Live Phase 3 SLA & Escalation counts for service_delivery requests
    const slaClocks = await tx.db.sLAClock.findMany({
      where: {
        municipalityId: tx.tenantId,
        slaCategory: SlaCategory.service_delivery,
        entityType: 'service_request',
      },
      select: { entityId: true, status: true },
    });
    const breachedByRequestId = new Set<string>();
    const approachingByRequestId = new Set<string>();
    for (const c of slaClocks) {
      if (c.status === SlaClockStatus.breached) breachedByRequestId.add(c.entityId);
      if (c.status === SlaClockStatus.approaching) approachingByRequestId.add(c.entityId);
    }

    const activeEscalations = await tx.db.escalation.findMany({
      where: {
        municipalityId: tx.tenantId,
        entityType: 'service_request',
        status: { in: [EscalationStatus.triggered, EscalationStatus.suppressed_outage_flood] },
      },
      select: { entityId: true },
    });
    const escalatedByRequestId = new Set(activeEscalations.map((e) => e.entityId));

    const computedRows = computeServiceBacklogSnapshots({
      snapshotDate,
      intelligence,
      reconciliation,
      categories,
      slaCounts: {
        breachedByRequestId,
        approachingByRequestId,
        escalatedByRequestId,
      },
    });

    const saved: ServiceBacklogSnapshot[] = [];
    const dateVal = toUtcDate(snapshotDate);

    for (const row of computedRows) {
      const upserted = await tx.db.serviceBacklogSnapshot.upsert({
        where: {
          municipalityId_snapshotDate_scopeKey: {
            municipalityId: tx.tenantId,
            snapshotDate: dateVal,
            scopeKey: row.scopeKey,
          },
        },
        create: {
          municipalityId: tx.tenantId,
          snapshotDate: dateVal,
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
          capturedBy: options.actorSubject,
          capturedAt: new Date(asOfIso),
        },
        update: {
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
          capturedBy: options.actorSubject,
          capturedAt: new Date(asOfIso),
        },
      });
      saved.push(upserted);
    }

    return saved;
  }

  async listBacklogSnapshots(
    tx: TenantTx,
    options: ListBacklogSnapshotsOptions = {},
  ): Promise<ServiceBacklogSnapshot[]> {
    const limit = Math.min(Math.max(options.limit ?? 100, 1), 500);
    return tx.db.serviceBacklogSnapshot.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(options.scopeType ? { scopeType: options.scopeType } : {}),
        ...(options.serviceCategoryId ? { serviceCategoryId: options.serviceCategoryId } : {}),
        ...(options.snapshotDateFrom || options.snapshotDateTo
          ? {
              snapshotDate: {
                ...(options.snapshotDateFrom ? { gte: toUtcDate(options.snapshotDateFrom) } : {}),
                ...(options.snapshotDateTo ? { lte: toUtcDate(options.snapshotDateTo) } : {}),
              },
            }
          : {}),
      },
      orderBy: [{ snapshotDate: 'desc' }, { scopeType: 'asc' }, { scopeKey: 'asc' }],
      take: limit,
    });
  }

  async listServiceSlaClocks(
    tx: TenantTx,
    options: { status?: SlaClockStatus | null; breachedOnly?: boolean | null; limit?: number | null },
  ): Promise<SlaClockWithDetails[]> {
    const res = await this.slaRepo.listClocks(tx, {
      slaCategory: SlaCategory.service_delivery,
      ...(options.status ? { status: options.status } : {}),
      ...(options.breachedOnly ? { breachedOnly: true } : {}),
      limit: Math.min(Math.max(options.limit ?? 100, 1), 500),
    });
    return res.items;
  }

  async listServiceEscalations(
    tx: TenantTx,
    options: { status?: EscalationStatus | null; limit?: number | null },
  ): Promise<EscalationWithPolicy[]> {
    const rows = await tx.db.escalation.findMany({
      where: {
        municipalityId: tx.tenantId,
        policy: { slaCategory: SlaCategory.service_delivery },
        ...(options.status ? { status: options.status } : {}),
      },
      include: { policy: true },
      orderBy: [{ triggeredAt: 'desc' }, { id: 'desc' }],
      take: Math.min(Math.max(options.limit ?? 100, 1), 500),
    });
    return rows;
  }

  async acknowledgeServiceEscalation(
    tx: TenantTx,
    input: { escalationId: string; acknowledgedBy: string; note: string; resolve?: boolean },
  ): Promise<EscalationWithPolicy | null> {
    const existing = await tx.db.escalation.findFirst({
      where: {
        municipalityId: tx.tenantId,
        id: input.escalationId,
        policy: { slaCategory: SlaCategory.service_delivery },
      },
      select: { id: true },
    });
    if (!existing) return null;
    return this.slaRepo.acknowledgeEscalation(tx, input);
  }

  /**
   * Idempotently imports deterministic synthetic `CanonicalWorkOrder` fixtures linked to Sprint 4
   * `CanonicalServiceRequest` records under `synth-fsm`. Re-running yields ZERO duplicates.
   */
  async importSyntheticServiceWorkOrders(
    tx: TenantTx,
    dataset: SyntheticServiceWorkOrdersDataset,
  ): Promise<SyntheticWorkOrdersImportSummary> {
    const m = tx.tenantId;

    let fsmSource = await tx.db.sourceSystem.findUnique({
      where: { municipalityId_code: { municipalityId: m, code: 'synth-fsm' } },
      select: { id: true },
    });
    if (!fsmSource) {
      fsmSource = await tx.db.sourceSystem.create({
        data: {
          municipalityId: m,
          code: 'synth-fsm',
          name: 'Synthetic Municipal Field Services / Work Orders (Demo)',
          category: SourceSystemCategory.field_service,
          vendor: 'Splitz Synthetic Simulator',
          productName: 'M360 Simulated FSM',
          environment: SourceSystemEnvironment.simulated,
          dataClassification: DataClassification.internal,
          status: SourceSystemStatus.active,
          isSynthetic: true,
        },
        select: { id: true },
      });
    }

    const orgUnits = await tx.db.orgUnit.findMany({
      where: { municipalityId: m },
      select: { id: true, code: true },
      orderBy: [{ code: 'asc' }],
    });
    const orgByCode = new Map(orgUnits.map((u) => [u.code, u.id]));
    const fallbackOrgId = orgUnits[0]?.id ?? null;

    const srs = await tx.db.canonicalServiceRequest.findMany({
      where: { municipalityId: m },
      select: { id: true, externalReference: true },
    });
    const srByRef = new Map(srs.map((s) => [s.externalReference.toUpperCase(), s.id]));

    const lineageBatchId = randomUUID();
    let workOrdersImported = 0;
    let linkedToRequests = 0;
    let orphanWorkOrders = 0;

    for (const wo of dataset.workOrders) {
      const resolvedSrId = wo.serviceRequestExternalRef
        ? (srByRef.get(wo.serviceRequestExternalRef.toUpperCase()) ?? null)
        : null;
      const resolvedOrgId = orgByCode.get(wo.orgUnitCode) ?? fallbackOrgId;

      if (resolvedSrId) linkedToRequests += 1;
      else orphanWorkOrders += 1;

      await tx.db.canonicalWorkOrder.upsert({
        where: {
          municipalityId_sourceSystemId_externalWorkOrderRef: {
            municipalityId: m,
            sourceSystemId: fsmSource.id,
            externalWorkOrderRef: wo.externalWorkOrderRef,
          },
        },
        create: {
          municipalityId: m,
          sourceSystemId: fsmSource.id,
          externalWorkOrderRef: wo.externalWorkOrderRef,
          serviceRequestId: resolvedSrId,
          relatedServiceRequestRefs: wo.relatedServiceRequestRefs,
          orgUnitId: resolvedOrgId,
          responsibleDepartment: wo.responsibleDepartment,
          assignedTeamRef: wo.assignedTeamRef,
          workCategory: wo.workCategory,
          priority: wo.priority,
          normalisedStatus: wo.normalisedStatus,
          originalSourceStatus: wo.originalSourceStatus,
          scheduledAt: new Date(wo.scheduledAt),
          startedAt: wo.startedAt ? new Date(wo.startedAt) : null,
          completedAt: wo.completedAt ? new Date(wo.completedAt) : null,
          sourceUpdatedAt: new Date(wo.sourceUpdatedAt),
          lastSourceEventAt: new Date(wo.lastSourceEventAt),
          resolutionSummary: wo.resolutionSummary,
          completionEvidenceRefs: wo.completionEvidenceRefs,
          lineageBatchId,
          sourceRecordRef: `synthetic-service-s5:${wo.externalWorkOrderRef}`,
          extAttributesJson: {
            expectedScenarioTag: wo.expectedScenarioTag,
            metroCode: dataset.metroCode,
            syntheticAsOf: dataset.asOfIso,
          },
          isSynthetic: true,
        },
        update: {
          serviceRequestId: resolvedSrId,
          relatedServiceRequestRefs: wo.relatedServiceRequestRefs,
          orgUnitId: resolvedOrgId,
          responsibleDepartment: wo.responsibleDepartment,
          assignedTeamRef: wo.assignedTeamRef,
          workCategory: wo.workCategory,
          priority: wo.priority,
          normalisedStatus: wo.normalisedStatus,
          originalSourceStatus: wo.originalSourceStatus,
          scheduledAt: new Date(wo.scheduledAt),
          startedAt: wo.startedAt ? new Date(wo.startedAt) : null,
          completedAt: wo.completedAt ? new Date(wo.completedAt) : null,
          sourceUpdatedAt: new Date(wo.sourceUpdatedAt),
          lastSourceEventAt: new Date(wo.lastSourceEventAt),
          resolutionSummary: wo.resolutionSummary,
          completionEvidenceRefs: wo.completionEvidenceRefs,
          extAttributesJson: {
            expectedScenarioTag: wo.expectedScenarioTag,
            metroCode: dataset.metroCode,
            syntheticAsOf: dataset.asOfIso,
          },
          isSynthetic: true,
        },
      });
      workOrdersImported += 1;
    }

    return {
      workOrdersImported,
      linkedToRequests,
      orphanWorkOrders,
      asOf: dataset.asOfIso,
    };
  }
}
