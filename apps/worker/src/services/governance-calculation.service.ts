import { Injectable } from '@nestjs/common';
import { AuditRepository, GovernanceCalculationRepository } from '@m360/database';
import { recordGovernanceCalculation } from '@m360/telemetry';
import { PinoLogger } from 'nestjs-pino';

import { WorkerDatabaseService } from './worker-database.service.js';

export interface ExecuteGovernanceCalculationInput {
  tenantId: string;
  performancePlanVersionId: string;
  indicatorVersionId: string;
  calculationMethodologyId?: string;
  reportingPeriodCode: string;
  periodStart: string;
  periodEnd: string;
  triggeredBy: string;
  correlationId: string;
  isDemonstrationResult: boolean;
  isSynthetic: boolean;
}

export interface GovernanceCalculationWorkerOutcome {
  executionId: string;
  executionRef: string;
  indicatorResultId: string;
  sourceKind: string;
  outcome: string;
  computedValue: string | null;
  isZeroDenominator: boolean;
  reproducibilitySha256: string;
  durationMs: number;
}

/**
 * Worker service executing asynchronous, tenant-scoped M360 Governance declarative
 * indicator calculations strictly inside forced-RLS `TenantTx` (Phase 5 §11, AGENTS.md C2).
 */
@Injectable()
export class GovernanceCalculationWorkerService {
  private readonly repo = new GovernanceCalculationRepository();
  private readonly audit = new AuditRepository();

  constructor(
    private readonly workerDb: WorkerDatabaseService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(GovernanceCalculationWorkerService.name);
  }

  async execute(input: ExecuteGovernanceCalculationInput): Promise<GovernanceCalculationWorkerOutcome> {
    const start = performance.now();
    try {
      const outcome = await this.workerDb.runInActiveTenant(input.tenantId, async (tx) => {
        const { execution, result } = await this.repo.calculateAndPersistResult(
          tx,
          {
            performancePlanVersionId: input.performancePlanVersionId,
            indicatorVersionId: input.indicatorVersionId,
            calculationMethodologyId: input.calculationMethodologyId ?? null,
            reportingPeriodCode: input.reportingPeriodCode,
            periodStart: input.periodStart,
            periodEnd: input.periodEnd,
            sourceMode: 'automated_calculation',
            exclusionCount: 0,
            exclusionRefs: [],
            sourceRecordRefs: [],
            sourceDatasetVersions: [],
            isDemonstrationResult: input.isDemonstrationResult,
            isSynthetic: input.isSynthetic,
          },
          input.triggeredBy,
          input.correlationId,
        );

        await this.audit.append(tx, {
          actor: input.triggeredBy,
          action: 'governance.calculation.worker_completed',
          objectType: 'CalculationExecution',
          objectId: execution.id,
          correlationId: input.correlationId,
          diff: {
            executionRef: execution.executionRef,
            indicatorResultId: result.id,
            reportingPeriodCode: input.reportingPeriodCode,
            sourceKind: execution.sourceKind,
            outcome: execution.outcome,
            isZeroDenominator: execution.isZeroDenominator,
            reproducibilitySha256: execution.reproducibilitySha256,
          },
        });

        return {
          executionId: execution.id,
          executionRef: execution.executionRef,
          indicatorResultId: result.id,
          sourceKind: execution.sourceKind,
          outcome: execution.outcome,
          computedValue: execution.computedValue?.toString() ?? null,
          isZeroDenominator: execution.isZeroDenominator,
          reproducibilitySha256: execution.reproducibilitySha256,
          durationMs: Math.max(0, Math.round(performance.now() - start)),
        };
      });

      recordGovernanceCalculation({
        sourceKind: outcome.sourceKind,
        outcome: outcome.outcome,
        durationMs: outcome.durationMs,
      });

      this.logger.info(
        {
          executionRef: outcome.executionRef,
          sourceKind: outcome.sourceKind,
          outcome: outcome.outcome,
          durationMs: outcome.durationMs,
          correlationId: input.correlationId,
        },
        'governance indicator calculation background job completed',
      );
      return outcome;
    } catch (err) {
      recordGovernanceCalculation({
        sourceKind: 'unknown',
        outcome: 'failed',
        durationMs: Math.max(0, Math.round(performance.now() - start)),
      });
      throw err;
    }
  }
}
