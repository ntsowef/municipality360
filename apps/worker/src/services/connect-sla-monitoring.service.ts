import { Injectable } from '@nestjs/common';
import {
  AuditRepository,
  CanonicalDataRepository,
  ConnectorRepository,
  ExceptionRepository,
  NotificationChannel,
  NotificationRepository,
  OutboxRepository,
  SlaCategory,
  SlaEscalationRepository,
  SlaEventType,
  type SlaPolicyWithVersions,
  type TenantTx,
} from '@m360/database';
import { DomainEvent } from '@m360/shared-types';
import { recordConnectEscalation, recordConnectSlaEvaluation, withSpan } from '@m360/telemetry';
import {
  addSlaMinutes,
  computeEscalationDedupeKey,
  escalationPolicyConfigSchema,
  evaluateSlaClock,
  planEscalationsWithFloodSuppression,
  slaCalendarConfigSchema,
  type EscalationCandidate,
  type SlaPauseInterval,
} from '@m360/workflow-engine';
import { PinoLogger } from 'nestjs-pino';

import { WorkerDatabaseService } from './worker-database.service.js';

export interface EvaluateSlaMonitoringCommand {
  tenantId: string;
  correlationId: string;
  slaCategory?: SlaCategory;
  triggeredBy?: string;
  evaluationTime?: Date;
}

export interface EvaluateSlaMonitoringSummary {
  clocksEnrolled: number;
  clocksEvaluated: number;
  newlyApproaching: number;
  newlyBreached: number;
  escalationsCreated: number;
  escalationsSuppressedFlood: number;
  notificationsDispatched: number;
  durationMs: number;
}

function parsePauseIntervals(raw: unknown): SlaPauseInterval[] {
  if (!Array.isArray(raw)) return [];
  const list: SlaPauseInterval[] = [];
  for (const item of raw) {
    if (
      item &&
      typeof item === 'object' &&
      typeof (item as Record<string, unknown>)['pausedAt'] === 'string'
    ) {
      const rec = item as Record<string, unknown>;
      list.push({
        pausedAt: String(rec['pausedAt']),
        resumedAt: typeof rec['resumedAt'] === 'string' ? rec['resumedAt'] : null,
        ...(typeof rec['reason'] === 'string' ? { reason: rec['reason'] } : {}),
      });
    }
  }
  return list;
}

function pickTarget(policy: SlaPolicyWithVersions, severityOrPriority: string) {
  const activeVer = policy.versions.find((v) => v.isActive) ?? policy.versions[0];
  if (!activeVer || activeVer.targets.length === 0) return null;
  const norm = severityOrPriority.toLowerCase();
  const exact = activeVer.targets.find((t) => t.severityOrPriority.toLowerCase() === norm);
  return {
    version: activeVer,
    target: exact ?? activeVer.targets[0],
  };
}

/**
 * Evaluates active SLA clocks across all 3 independent Municipal360 SLA categories
 * (`integration_processing`, `exception_resolution`, `service_delivery`), emits idempotent
 * approaching/breached outbox events, applies outage flood suppression on escalations, and
 * dispatches Phase 1 in-app/email notifications via transactional outbox.
 */
@Injectable()
export class ConnectSlaMonitoringService {
  private readonly slaRepo = new SlaEscalationRepository();
  private readonly excRepo = new ExceptionRepository();
  private readonly connRepo = new ConnectorRepository();
  private readonly canonicalRepo = new CanonicalDataRepository();
  private readonly notifRepo = new NotificationRepository();
  private readonly outboxRepo = new OutboxRepository();
  private readonly auditRepo = new AuditRepository();

  constructor(
    private readonly workerDb: WorkerDatabaseService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(ConnectSlaMonitoringService.name);
  }

  private async enrollMissingClocks(
    tx: TenantTx,
    policiesByCategory: Map<SlaCategory, SlaPolicyWithVersions>,
    triggeredBy: string,
    filterCategory?: SlaCategory,
  ): Promise<number> {
    let enrolled = 0;

    // 1. Exception Resolution SLA clocks
    const excPolicy = policiesByCategory.get(SlaCategory.exception_resolution);
    if (excPolicy && (!filterCategory || filterCategory === SlaCategory.exception_resolution)) {
      const openExcs = await this.excRepo.listExceptions(tx, { limit: 200 });
      for (const exc of openExcs.items) {
        if (['closed', 'false_positive', 'dismissed'].includes(exc.status)) continue;
        const picked = pickTarget(excPolicy, exc.severity);
        if (!picked?.target) continue;
        const calendar = slaCalendarConfigSchema.parse(picked.version.calendarConfigJson);
        const responseDueAt = addSlaMinutes(
          exc.detectedAt,
          picked.target.responseTargetMinutes,
          picked.version.clockMode,
          calendar,
        );
        const resolutionDueAt = addSlaMinutes(
          exc.detectedAt,
          picked.target.resolutionTargetMinutes,
          picked.version.clockMode,
          calendar,
        );
        const groupKey = exc.sourceSystems[0]
          ? `source_system:${exc.sourceSystems[0]}`
          : `rule:${exc.ruleCode}`;
        const res = await this.slaRepo.ensureSlaClock(tx, {
          slaPolicyId: excPolicy.id,
          slaPolicyVersionId: picked.version.id,
          slaTargetId: picked.target.id,
          slaCategory: SlaCategory.exception_resolution,
          entityType: 'exception',
          entityId: exc.id,
          entityRef: exc.exceptionRef,
          severityOrPriority: exc.severity,
          outageGroupKey: groupKey,
          startedAt: exc.detectedAt,
          responseDueAt,
          resolutionDueAt,
          isDemonstrationTarget: excPolicy.isDemonstrationTarget,
          actorSubject: triggeredBy,
          isSynthetic: exc.isSynthetic,
        });
        if (res.created) enrolled += 1;
      }
    }

    // 2. Integration Processing SLA clocks (unhealthy/degraded connectors)
    const intPolicy = policiesByCategory.get(SlaCategory.integration_processing);
    if (intPolicy && (!filterCategory || filterCategory === SlaCategory.integration_processing)) {
      const conns = await this.connRepo.list(tx, { first: 100 });
      for (const c of conns.items) {
        if (c.consecutiveFailures <= 0 && c.lastHealthStatus === 'healthy') continue;
        const severity = c.consecutiveFailures >= 3 ? 'critical' : 'high';
        const picked = pickTarget(intPolicy, severity);
        if (!picked?.target) continue;
        const calendar = slaCalendarConfigSchema.parse(picked.version.calendarConfigJson);
        const startedAt = c.circuitOpenedAt ?? c.lastSyncedAt ?? c.createdAt;
        const responseDueAt = addSlaMinutes(
          startedAt,
          picked.target.responseTargetMinutes,
          picked.version.clockMode,
          calendar,
        );
        const resolutionDueAt = addSlaMinutes(
          startedAt,
          picked.target.resolutionTargetMinutes,
          picked.version.clockMode,
          calendar,
        );
        const res = await this.slaRepo.ensureSlaClock(tx, {
          slaPolicyId: intPolicy.id,
          slaPolicyVersionId: picked.version.id,
          slaTargetId: picked.target.id,
          slaCategory: SlaCategory.integration_processing,
          entityType: 'connector',
          entityId: c.id,
          entityRef: c.code,
          severityOrPriority: severity,
          outageGroupKey: `source_system:${c.sourceSystem.code}`,
          startedAt,
          responseDueAt,
          resolutionDueAt,
          isDemonstrationTarget: intPolicy.isDemonstrationTarget,
          actorSubject: triggeredBy,
          isSynthetic: c.isSynthetic,
        });
        if (res.created) enrolled += 1;
      }
    }

    // 3. Service Delivery SLA clocks (open canonical service requests)
    const srvPolicy = policiesByCategory.get(SlaCategory.service_delivery);
    if (srvPolicy && (!filterCategory || filterCategory === SlaCategory.service_delivery)) {
      const srs = await this.canonicalRepo.listServiceRequests(tx, { limit: 200 });
      for (const sr of srs) {
        if (['resolved', 'closed', 'cancelled'].includes(sr.normalisedStatus)) continue;
        const picked = pickTarget(srvPolicy, sr.priority);
        if (!picked?.target) continue;
        const calendar = slaCalendarConfigSchema.parse(picked.version.calendarConfigJson);
        const responseDueAt = addSlaMinutes(
          sr.reportedAt,
          picked.target.responseTargetMinutes,
          picked.version.clockMode,
          calendar,
        );
        const resolutionDueAt = addSlaMinutes(
          sr.reportedAt,
          picked.target.resolutionTargetMinutes,
          picked.version.clockMode,
          calendar,
        );
        const res = await this.slaRepo.ensureSlaClock(tx, {
          slaPolicyId: srvPolicy.id,
          slaPolicyVersionId: picked.version.id,
          slaTargetId: picked.target.id,
          slaCategory: SlaCategory.service_delivery,
          entityType: 'service_request',
          entityId: sr.id,
          entityRef: sr.externalReference,
          severityOrPriority: sr.priority,
          outageGroupKey: `service_category:${sr.serviceCategory}`,
          startedAt: sr.reportedAt,
          responseDueAt,
          resolutionDueAt,
          isDemonstrationTarget: srvPolicy.isDemonstrationTarget,
          actorSubject: triggeredBy,
          isSynthetic: sr.isSynthetic,
        });
        if (res.created) enrolled += 1;
      }
    }

    return enrolled;
  }

  async evaluateTenantSlas(cmd: EvaluateSlaMonitoringCommand): Promise<EvaluateSlaMonitoringSummary> {
    const startPerf = performance.now();
    const evalTime = cmd.evaluationTime ?? new Date();
    const triggeredBy = cmd.triggeredBy ?? 'system:sla-worker';

    return withSpan(
      'm360-worker',
      'connect.sla.evaluate',
      { 'm360.sla.category': cmd.slaCategory ?? 'all' },
      async () => {
        const summary = await this.workerDb.runInActiveTenant(cmd.tenantId, async (tx) => {
          const policiesRes = await this.slaRepo.listSlaPolicies(tx, {
            isActive: true,
            limit: 50,
            ...(cmd.slaCategory ? { category: cmd.slaCategory } : {}),
          });
          const policiesByCategory = new Map<SlaCategory, SlaPolicyWithVersions>();
          for (const p of policiesRes.items) {
            if (!policiesByCategory.has(p.category)) {
              policiesByCategory.set(p.category, p);
            }
          }

          const clocksEnrolled = await this.enrollMissingClocks(
            tx,
            policiesByCategory,
            triggeredBy,
            cmd.slaCategory,
          );

          const activeClocks = await this.slaRepo.listActiveClocksForEvaluation(tx, 500);
          const filteredClocks = cmd.slaCategory
            ? activeClocks.filter((c) => c.slaCategory === cmd.slaCategory)
            : activeClocks;

          let newlyApproaching = 0;
          let newlyBreached = 0;
          const candidatesByCategory = new Map<
            SlaCategory,
            Array<{ clockId: string; isSynthetic: boolean; candidate: EscalationCandidate }>
          >();

          for (const clock of filteredClocks) {
            const calendar = slaCalendarConfigSchema.parse(clock.policyVersion.calendarConfigJson);
            const pauseIntervals = parsePauseIntervals(clock.pauseIntervalsJson);

            const evalResult = evaluateSlaClock({
              startedAt: clock.startedAt,
              now: evalTime,
              clockMode: clock.policyVersion.clockMode,
              calendar,
              target: {
                severityOrPriority: clock.target.severityOrPriority,
                responseTargetMinutes: clock.target.responseTargetMinutes,
                resolutionTargetMinutes: clock.target.resolutionTargetMinutes,
                warningThresholdPercent: clock.target.warningThresholdPercent,
                syncGracePeriodMinutes: clock.target.syncGracePeriodMinutes,
              },
              pauseIntervals,
              isPaused: clock.pausedAt !== null,
              respondedAt: clock.respondedAt,
              resolvedAt: clock.resolvedAt,
              approachingNotifiedAt: clock.approachingNotifiedAt,
              breachNotifiedAt: clock.breachNotifiedAt,
            });

            const eventsToAppend: Array<{ eventType: SlaEventType; actorSubject: string; reason: string }> =
              [];

            if (evalResult.newlyApproaching) {
              newlyApproaching += 1;
              eventsToAppend.push({
                eventType: SlaEventType.approaching_threshold,
                actorSubject: triggeredBy,
                reason: `SLA clock reached ${evalResult.percentElapsed}% of target (${evalResult.elapsedMinutes}/${evalResult.effectiveTargetMinutes} min)`,
              });
              await this.outboxRepo.publish(tx, {
                topic: DomainEvent.SLA_APPROACHING,
                correlationId: cmd.correlationId,
                payload: {
                  eventVersion: 1,
                  slaClockId: clock.id,
                  slaCategory: clock.slaCategory,
                  entityType: clock.entityType,
                  entityId: clock.entityId,
                  entityRef: clock.entityRef,
                  percentElapsed: evalResult.percentElapsed,
                  resolutionDueAt: evalResult.resolutionDueAt.toISOString(),
                },
              });
            }

            if (evalResult.newlyBreached) {
              newlyBreached += 1;
              eventsToAppend.push({
                eventType: evalResult.resolutionBreached
                  ? SlaEventType.resolution_breached
                  : SlaEventType.response_breached,
                actorSubject: triggeredBy,
                reason: `SLA deadline breached (${evalResult.elapsedMinutes} min elapsed vs ${evalResult.effectiveTargetMinutes} min target + ${clock.target.syncGracePeriodMinutes} min grace)`,
              });
              await this.outboxRepo.publish(tx, {
                topic: DomainEvent.SLA_BREACHED,
                correlationId: cmd.correlationId,
                payload: {
                  eventVersion: 1,
                  slaClockId: clock.id,
                  slaCategory: clock.slaCategory,
                  entityType: clock.entityType,
                  entityId: clock.entityId,
                  entityRef: clock.entityRef,
                  elapsedMinutes: evalResult.elapsedMinutes,
                  breachedAt: evalTime.toISOString(),
                },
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
              markApproachingNotifiedAt: evalResult.newlyApproaching ? evalTime : null,
              markBreachNotifiedAt: evalResult.newlyBreached ? evalTime : null,
              evaluatedAt: evalTime,
              eventsToAppend,
              isSynthetic: clock.isSynthetic,
            });

            // Collect escalation candidates for approaching or breached clocks
            if (evalResult.status === 'approaching' || evalResult.status === 'breached') {
              const triggerType =
                evalResult.status === 'breached'
                  ? clock.slaCategory === SlaCategory.integration_processing &&
                    clock.severityOrPriority === 'critical'
                    ? 'integration_outage'
                    : 'breached'
                  : 'approaching';
              const breachStart = clock.breachedAt ?? evalTime;
              const minutesPastTrigger =
                evalResult.status === 'breached'
                  ? Math.max(0, Math.round((evalTime.getTime() - breachStart.getTime()) / 60_000))
                  : 0;

              const list = candidatesByCategory.get(clock.slaCategory) ?? [];
              list.push({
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
                  summary: `SLA ${evalResult.status.toUpperCase()} (${clock.slaCategory}): ${clock.entityRef} at ${evalResult.percentElapsed}% elapsed`,
                },
              });
              candidatesByCategory.set(clock.slaCategory, list);
            }
          }

          // Evaluate multi-level escalations + outage flood suppression + Phase 1 notification reuse
          const escPolicies = await this.slaRepo.listEscalationPolicies(tx, { activeOnly: true });
          let escalationsCreated = 0;
          let escalationsSuppressedFlood = 0;
          let notificationsDispatched = 0;

          for (const escPol of escPolicies) {
            const catItems = candidatesByCategory.get(escPol.slaCategory);
            if (!catItems || catItems.length === 0) continue;

            const parsedEscConfig = escalationPolicyConfigSchema.parse(escPol.levelsConfigJson);
            const windowSince = new Date(
              evalTime.getTime() - parsedEscConfig.outageSuppressionWindowMinutes * 60_000,
            );
            const recentCounts = await this.slaRepo.countRecentEscalationsByOutageGroup(tx, windowSince);

            // Compute candidate dedupe keys up front so we check existence in 1 query
            const candidateKeys: string[] = [];
            for (const item of catItems) {
              for (const lvl of parsedEscConfig.levels) {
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
              config: parsedEscConfig,
              candidates: catItems.map((i) => i.candidate),
              existingDedupeKeys: existingKeys,
              recentOutageCountsByGroup: recentCounts,
            });

            const itemByEntityId = new Map(catItems.map((i) => [i.candidate.entityId, i]));

            for (const action of planned.actions) {
              const sourceItem = itemByEntityId.get(action.candidate.entityId);
              let notificationId: string | null = null;

              // Reuse Phase 1 NotificationRepository + transactional Outbox ('notification.dispatch')
              // Only dispatch notifications for non-flood-suppressed actions (consolidated outage advisory!)
              if (!action.suppressedByOutageFlood) {
                const title =
                  action.outageAggregateCount > 1
                    ? `[M360 L${action.levelConfig.level} Aggregated Outage] ${action.outageAggregateCount} clustered events on ${action.candidate.outageGroupKey}`
                    : `[M360 L${action.levelConfig.level} Escalation] ${action.candidate.entityRef}`;
                const body =
                  action.outageAggregateCount > 1
                    ? `${action.outageAggregateCount} related SLA/outage alerts detected on ${action.candidate.outageGroupKey} within ${parsedEscConfig.outageSuppressionWindowMinutes} min. Further individual notifications suppressed to prevent inbox flooding. Lead event: ${action.candidate.summary}`
                    : `${action.candidate.summary} (Target group: ${action.levelConfig.targetGroup}, Role: ${action.levelConfig.targetRole}).`;

                const primaryNotif = await this.notifRepo.create(tx, {
                  recipientSubject: `group:${action.levelConfig.targetGroup}`,
                  channel: NotificationChannel.in_app,
                  category: `sla_escalation_${escPol.slaCategory}`,
                  title: title.slice(0, 200),
                  body,
                  correlationId: cmd.correlationId,
                  isSynthetic: sourceItem?.isSynthetic ?? false,
                });
                notificationId = primaryNotif.id;
                notificationsDispatched += 1;

                await this.outboxRepo.publish(tx, {
                  topic: 'notification.dispatch',
                  correlationId: cmd.correlationId,
                  payload: {
                    notificationId: primaryNotif.id,
                    channel: 'in_app',
                    category: primaryNotif.category,
                    title: primaryNotif.title,
                    body: primaryNotif.body,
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
                  recordConnectEscalation({
                    level: action.levelConfig.level,
                    outcome: 'suppressed_outage_flood',
                  });
                } else {
                  escalationsCreated += 1;
                  recordConnectEscalation({
                    level: action.levelConfig.level,
                    outcome: 'triggered',
                  });
                  await this.outboxRepo.publish(tx, {
                    topic: DomainEvent.ESCALATION_TRIGGERED,
                    correlationId: cmd.correlationId,
                    payload: {
                      eventVersion: 1,
                      escalationId: rec.escalation.id,
                      level: action.levelConfig.level,
                      targetGroup: action.levelConfig.targetGroup,
                      entityRef: action.candidate.entityRef,
                      outageAggregateCount: action.outageAggregateCount,
                    },
                  });
                }
              }
            }
          }

          if (newlyBreached > 0 || escalationsCreated > 0 || escalationsSuppressedFlood > 0) {
            await this.auditRepo.append(tx, {
              actor: triggeredBy,
              action: 'connect.sla_monitoring.completed',
              objectType: 'sla_monitoring',
              objectId: cmd.tenantId,
              diff: {
                clocksEnrolled,
                clocksEvaluated: filteredClocks.length,
                newlyApproaching,
                newlyBreached,
                escalationsCreated,
                escalationsSuppressedFlood,
                notificationsDispatched,
              },
              correlationId: cmd.correlationId,
            });
          }

          return {
            clocksEnrolled,
            clocksEvaluated: filteredClocks.length,
            newlyApproaching,
            newlyBreached,
            escalationsCreated,
            escalationsSuppressedFlood,
            notificationsDispatched,
          };
        });

        const durationMs = Math.max(0, Math.round(performance.now() - startPerf));
        recordConnectSlaEvaluation({
          slaCategory: cmd.slaCategory ?? 'all',
          outcome: 'completed',
          approachingCount: summary.newlyApproaching,
          breachedCount: summary.newlyBreached,
        });

        this.logger.info(
          {
            correlationId: cmd.correlationId,
            ...summary,
            durationMs,
          },
          'completed M360 Connect SLA & escalation monitoring pass',
        );

        return { ...summary, durationMs };
      },
    );
  }
}
