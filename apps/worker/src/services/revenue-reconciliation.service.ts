import { Injectable } from '@nestjs/common';
import { AuditRepository, RevenueTransactionRepository } from '@m360/database';
import { recordRevenueReconciliation } from '@m360/telemetry';
import { PinoLogger } from 'nestjs-pino';

import { WorkerDatabaseService } from './worker-database.service.js';

export interface ExecuteRevenueReconciliationInput {
  tenantId: string;
  periodCode: string;
  prolongedEstimateThreshold?: number;
  tariffVarianceToleranceZar?: string;
  triggeredBy: string;
  correlationId: string;
}

export interface RevenueReconciliationWorkerOutcome {
  periodCode: string;
  foundPeriod: boolean;
  totalFindings: number;
  findingCountsByCategory: Record<string, number>;
  totalBilledInclVatZar: string;
  totalPaymentsZar: string;
  totalEstimatedVarianceZar: string;
}

/**
 * Worker service executing background tenant-scoped M360 Revenue transactional period
 * reconciliation (`QueueName.RevenueReconciliation`) inside forced-RLS `TenantTx`.
 */
@Injectable()
export class RevenueReconciliationWorkerService {
  private readonly repo = new RevenueTransactionRepository();
  private readonly audit = new AuditRepository();

  constructor(
    private readonly workerDb: WorkerDatabaseService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(RevenueReconciliationWorkerService.name);
  }

  async execute(input: ExecuteRevenueReconciliationInput): Promise<RevenueReconciliationWorkerOutcome> {
    const start = performance.now();
    try {
      const outcome = await this.workerDb.runInActiveTenant(input.tenantId, async (tx) => {
        const report = await this.repo.evaluatePeriodReconciliation(tx, input.periodCode, {
          ...(input.prolongedEstimateThreshold !== undefined
            ? { prolongedEstimateThreshold: input.prolongedEstimateThreshold }
            : {}),
          ...(input.tariffVarianceToleranceZar !== undefined
            ? { tariffVarianceToleranceZar: input.tariffVarianceToleranceZar }
            : {}),
        });

        if (!report) {
          return {
            periodCode: input.periodCode,
            foundPeriod: false,
            totalFindings: 0,
            findingCountsByCategory: {},
            totalBilledInclVatZar: '0.00',
            totalPaymentsZar: '0.00',
            totalEstimatedVarianceZar: '0.00',
          };
        }

        await this.audit.append(tx, {
          actor: input.triggeredBy,
          action: 'revenue.reconciliation.worker_completed',
          objectType: 'BillingPeriod',
          objectId: input.tenantId,
          correlationId: input.correlationId,
          diff: {
            periodCode: report.periodCode,
            totalFindings: report.findings.length,
            findingCountsByCategory: report.findingCountsByCategory,
            totalBilledInclVatZar: report.totals.totalBilledInclVatZar,
            totalPaymentsZar: report.totals.totalPaymentsZar,
            totalEstimatedVarianceZar: report.totals.totalEstimatedVarianceZar,
            indicatorOnly: true,
          },
        });

        return {
          periodCode: report.periodCode,
          foundPeriod: true,
          totalFindings: report.findings.length,
          findingCountsByCategory: { ...report.findingCountsByCategory },
          totalBilledInclVatZar: report.totals.totalBilledInclVatZar,
          totalPaymentsZar: report.totals.totalPaymentsZar,
          totalEstimatedVarianceZar: report.totals.totalEstimatedVarianceZar,
        };
      });

      recordRevenueReconciliation({
        outcome: 'completed',
        durationMs: Math.max(0, performance.now() - start),
        findingCounts: outcome.findingCountsByCategory,
      });

      this.logger.info(
        {
          periodCode: outcome.periodCode,
          foundPeriod: outcome.foundPeriod,
          totalFindings: outcome.totalFindings,
          correlationId: input.correlationId,
        },
        'revenue reconciliation background run completed',
      );
      return outcome;
    } catch (err) {
      recordRevenueReconciliation({
        outcome: 'failed',
        durationMs: Math.max(0, performance.now() - start),
      });
      throw err;
    }
  }
}
