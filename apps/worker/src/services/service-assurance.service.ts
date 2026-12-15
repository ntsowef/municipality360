import { Injectable } from '@nestjs/common';
import { AuditRepository, ServiceAssuranceRepository } from '@m360/database';
import { recordServiceAssurancePass } from '@m360/telemetry';
import { PinoLogger } from 'nestjs-pino';

import { WorkerDatabaseService } from './worker-database.service.js';

export interface ExecuteServiceAssuranceInput {
  tenantId: string;
  asOfIso?: string;
  captureBacklogSnapshot: boolean;
  evaluateSlasAndEscalations: boolean;
  syncGracePeriodMinutes: number;
  triggeredBy: string;
  correlationId: string;
}

export interface ServiceAssuranceWorkerOutcome {
  asOf: string;
  totalRequestsEvaluated: number;
  totalWorkOrdersEvaluated: number;
  totalFindings: number;
  findingCountsByType: Record<string, number>;
  clocksEvaluated: number;
  totalBreachedClocks: number;
  escalationsCreated: number;
  escalationsSuppressedFlood: number;
  snapshotsCaptured: number;
}

/**
 * Worker service executing background tenant-scoped M360 Service Delivery Assurance passes
 * (Work Order reconciliation, shared Phase 3 SLA & flood-suppressed escalations, and
 * point-in-time backlog snapshots) strictly inside forced-RLS `TenantTx`.
 */
@Injectable()
export class ServiceAssuranceWorkerService {
  private readonly repo = new ServiceAssuranceRepository();
  private readonly audit = new AuditRepository();

  constructor(
    private readonly workerDb: WorkerDatabaseService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(ServiceAssuranceWorkerService.name);
  }

  async execute(input: ExecuteServiceAssuranceInput): Promise<ServiceAssuranceWorkerOutcome> {
    const start = performance.now();
    try {
      const outcome = await this.workerDb.runInActiveTenant(input.tenantId, async (tx) => {
        const asOfIso = input.asOfIso ?? new Date().toISOString();

        const recon = await this.repo.reconcileWorkOrders(tx, {
          asOfIso,
          syncGracePeriodMinutes: input.syncGracePeriodMinutes,
          limit: 2000,
        });

        let clocksEvaluated = 0;
        let totalBreachedClocks = 0;
        let escalationsCreated = 0;
        let escalationsSuppressedFlood = 0;
        if (input.evaluateSlasAndEscalations) {
          const sla = await this.repo.runServiceSlaAndEscalationPass(tx, {
            asOfIso,
            actorSubject: input.triggeredBy,
            correlationId: input.correlationId,
            isSynthetic: recon.containsSyntheticData,
          });
          clocksEvaluated = sla.clocksEvaluated;
          totalBreachedClocks = sla.totalBreachedClocks;
          escalationsCreated = sla.escalationsCreated;
          escalationsSuppressedFlood = sla.escalationsSuppressedFlood;
        }

        let snapshotsCaptured = 0;
        if (input.captureBacklogSnapshot) {
          const snapshots = await this.repo.captureBacklogSnapshots(tx, {
            asOfIso,
            actorSubject: input.triggeredBy,
            syncGracePeriodMinutes: input.syncGracePeriodMinutes,
          });
          snapshotsCaptured = snapshots.length;
        }

        const findingCountsByType: Record<string, number> = {
          missing_work_order: recon.missingWorkOrderCount,
          duplicate_work_order: recon.duplicateWorkOrderCount,
          status_inconsistency: recon.statusInconsistencyCount,
          stale_work_order: recon.staleWorkOrderCount,
          orphan_work_order: recon.orphanWorkOrderCount,
          missing_completion_evidence: recon.missingCompletionEvidenceCount,
        };

        await this.audit.append(tx, {
          actor: input.triggeredBy,
          action: 'service.assurance.worker_completed',
          objectType: 'ServiceBacklogSnapshot',
          objectId: input.tenantId,
          correlationId: input.correlationId,
          diff: {
            asOf: recon.asOf,
            totalRequestsEvaluated: recon.totalRequestsEvaluated,
            totalWorkOrdersEvaluated: recon.totalWorkOrdersEvaluated,
            totalFindings: recon.totalFindings,
            findingCountsByType,
            clocksEvaluated,
            totalBreachedClocks,
            escalationsCreated,
            escalationsSuppressedFlood,
            snapshotsCaptured,
            indicatorOnly: true,
          },
        });

        return {
          asOf: recon.asOf,
          totalRequestsEvaluated: recon.totalRequestsEvaluated,
          totalWorkOrdersEvaluated: recon.totalWorkOrdersEvaluated,
          totalFindings: recon.totalFindings,
          findingCountsByType,
          clocksEvaluated,
          totalBreachedClocks,
          escalationsCreated,
          escalationsSuppressedFlood,
          snapshotsCaptured,
        };
      });

      recordServiceAssurancePass({
        outcome: 'completed',
        durationMs: Math.max(0, performance.now() - start),
        findingCounts: outcome.findingCountsByType,
      });

      this.logger.info(
        {
          asOf: outcome.asOf,
          totalFindings: outcome.totalFindings,
          clocksEvaluated: outcome.clocksEvaluated,
          escalationsCreated: outcome.escalationsCreated,
          snapshotsCaptured: outcome.snapshotsCaptured,
          correlationId: input.correlationId,
        },
        'service assurance background pass completed',
      );
      return outcome;
    } catch (err) {
      recordServiceAssurancePass({
        outcome: 'failed',
        durationMs: Math.max(0, performance.now() - start),
      });
      throw err;
    }
  }
}
