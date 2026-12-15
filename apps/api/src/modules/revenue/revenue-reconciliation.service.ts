import { randomUUID } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  AuditRepository,
  computeRequestHash,
  IdempotencyRepository,
  OutboxRepository,
  RevenueTransactionRepository,
  type BillingPeriodSummaryRow,
  type BillingRecordWithRelations,
  type ConsumptionRecordWithRelations,
  type MeterReadingWithMeter,
  type PaymentWithRelations,
  type VendingTransactionWithRelations,
} from '@m360/database';
import type { AppAbility } from '@m360/permissions';
import {
  generateSyntheticRevenueTransactions,
  REVENUE_DISCREPANCY_CATEGORIES,
  REVENUE_METRO_CODES,
  type RevenueMetroCode,
  type RevenueReconciliationReport,
} from '@m360/revenue-engine';
import { DomainEvent } from '@m360/shared-types';
import { recordRevenueOperation, recordRevenueReconciliation } from '@m360/telemetry';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import type {
  ImportSyntheticRevenueTransactionsInput,
  RevenueBillingPeriodSummaryType,
  RevenueBillingRecordsArgs,
  RevenueBillingRecordType,
  RevenueConsumptionRecordsArgs,
  RevenueConsumptionRecordType,
  RevenueMeterReadingsArgs,
  RevenueMeterReadingType,
  RevenuePaymentsArgs,
  RevenuePaymentType,
  RevenueReconciliationArgs,
  RevenueReconciliationReportType,
  RevenueReconciliationTriggerResultType,
  RevenueSyntheticTransactionsImportResultType,
  RevenueVendingTransactionsArgs,
  RevenueVendingTransactionType,
  TriggerRevenueReconciliationInput,
} from './revenue-sprint2.types.js';

const METHODOLOGY_NOTE =
  'Read-only reconciliation computed using Decimal.js exact arithmetic (NUMERIC 18,2 / 14,4) against effective-dated tariff schedules. All findings are indicators for municipal review only (AGENTS.md C4) and estimated variances are strictly NOT confirmed financial recovery (AGENTS.md C5).';

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function mapPeriod(row: BillingPeriodSummaryRow): RevenueBillingPeriodSummaryType {
  return {
    id: row.period.id,
    periodCode: row.period.periodCode,
    financialYearEnd: row.period.financialYearEnd,
    startDate: isoDate(row.period.startDate),
    endDate: isoDate(row.period.endDate),
    status: row.period.status,
    isSynthetic: row.period.isSynthetic,
    readingCount: row.readingCount,
    consumptionCount: row.consumptionCount,
    billingRecordCount: row.billingRecordCount,
    paymentCount: row.paymentCount,
    vendingCount: row.vendingCount,
  };
}

function mapReading(row: MeterReadingWithMeter): RevenueMeterReadingType {
  return {
    id: row.id,
    meterId: row.meterId,
    meterNumber: row.meter.meterNumber,
    serviceType: row.meter.serviceType,
    periodCode: row.billingPeriod?.periodCode ?? null,
    readingDate: isoDate(row.readingDate),
    readingType: row.readingType,
    previousValue: row.previousValue ? row.previousValue.toFixed(4) : null,
    currentValue: row.currentValue.toFixed(4),
    consumptionUnits: row.consumptionUnits ? row.consumptionUnits.toFixed(4) : null,
    unitOfMeasure: row.unitOfMeasure,
    isEstimated: row.isEstimated,
    consecutiveEstimatedCount: row.consecutiveEstimatedCount,
    readingFingerprint: row.readingFingerprint,
    sourceRecordRef: row.sourceRecordRef,
    isSynthetic: row.isSynthetic,
  };
}

function mapConsumption(row: ConsumptionRecordWithRelations): RevenueConsumptionRecordType {
  return {
    id: row.id,
    meterId: row.meterId,
    meterNumber: row.meter.meterNumber,
    serviceType: row.meter.serviceType,
    customerAccountId: row.customerAccountId,
    accountNumber: row.customerAccount?.accountNumber ?? null,
    accountHolderMasked: row.customerAccount?.accountHolderMasked ?? null,
    periodCode: row.billingPeriod.periodCode,
    readingStartDate: isoDate(row.readingStartDate),
    readingEndDate: isoDate(row.readingEndDate),
    consumptionUnits: row.consumptionUnits.toFixed(4),
    unitOfMeasure: row.unitOfMeasure,
    basis: row.basis,
    sourceRecordRef: row.sourceRecordRef,
    isSynthetic: row.isSynthetic,
  };
}

function mapBillingRecord(row: BillingRecordWithRelations): RevenueBillingRecordType {
  return {
    id: row.id,
    billingRef: row.billingRef,
    periodCode: row.billingPeriod.periodCode,
    customerAccountId: row.customerAccountId,
    accountNumber: row.customerAccount.accountNumber,
    accountHolderMasked: row.customerAccount.accountHolderMasked,
    meterId: row.meterId,
    meterNumber: row.meter?.meterNumber ?? null,
    tariffId: row.tariffId,
    tariffCode: row.tariff?.code ?? null,
    tariffName: row.tariff?.name ?? null,
    serviceType: row.serviceType,
    chargeType: row.chargeType,
    billedUnits: row.billedUnits ? row.billedUnits.toFixed(4) : null,
    billedAmountExclVatZar: row.billedAmountExclVatZar.toFixed(2),
    vatAmountZar: row.vatAmountZar.toFixed(2),
    billedAmountInclVatZar: row.billedAmountInclVatZar.toFixed(2),
    billingDate: isoDate(row.billingDate),
    dueDate: row.dueDate ? isoDate(row.dueDate) : null,
    isReversed: row.isReversed,
    sourceRecordRef: row.sourceRecordRef,
    isSynthetic: row.isSynthetic,
  };
}

function mapPayment(row: PaymentWithRelations): RevenuePaymentType {
  return {
    id: row.id,
    paymentRef: row.paymentRef,
    periodCode: row.billingPeriod?.periodCode ?? null,
    customerAccountId: row.customerAccountId,
    accountNumber: row.customerAccount?.accountNumber ?? null,
    accountHolderMasked: row.customerAccount?.accountHolderMasked ?? null,
    paymentDate: isoDate(row.paymentDate),
    amountZar: row.amountZar.toFixed(2),
    unallocatedAmountZar: row.unallocatedAmountZar.toFixed(2),
    channel: row.channel,
    allocationStatus: row.allocationStatus,
    allocations: row.allocations.map((a) => ({
      id: a.id,
      billingRecordId: a.billingRecordId,
      billingRef: a.billingRecord?.billingRef ?? null,
      allocatedAmountZar: a.allocatedAmountZar.toFixed(2),
      allocatedAt: a.allocatedAt,
    })),
    sourceRecordRef: row.sourceRecordRef,
    isSynthetic: row.isSynthetic,
  };
}

function mapVending(row: VendingTransactionWithRelations): RevenueVendingTransactionType {
  return {
    id: row.id,
    tokenRef: row.tokenRef,
    periodCode: row.billingPeriod?.periodCode ?? null,
    meterId: row.meterId,
    meterNumber: row.meter.meterNumber,
    serviceType: row.meter.serviceType,
    customerAccountId: row.customerAccountId,
    accountNumber: row.customerAccount?.accountNumber ?? null,
    accountHolderMasked: row.customerAccount?.accountHolderMasked ?? null,
    tariffId: row.tariffId,
    tariffCode: row.tariff?.code ?? null,
    vendedAt: row.vendedAt,
    unitsVended: row.unitsVended.toFixed(4),
    unitOfMeasure: row.unitOfMeasure,
    amountPaidZar: row.amountPaidZar.toFixed(2),
    freeBasicUnits: row.freeBasicUnits.toFixed(4),
    arrearsDeductionZar: row.arrearsDeductionZar.toFixed(2),
    channel: row.channel,
    sourceRecordRef: row.sourceRecordRef,
    isSynthetic: row.isSynthetic,
  };
}

function mapReconciliationReport(report: RevenueReconciliationReport): RevenueReconciliationReportType {
  return {
    periodCode: report.periodCode,
    totals: report.totals,
    categoryCounts: REVENUE_DISCREPANCY_CATEGORIES.map((category) => ({
      category,
      count: report.findingCountsByCategory[category],
    })),
    findings: report.findings.map((f) => ({
      findingFingerprint: f.findingFingerprint,
      category: f.category,
      severity: f.severity,
      primaryEntityType: f.primaryEntityType,
      primaryEntityRef: f.primaryEntityRef,
      accountNumber: f.accountNumber,
      meterNumber: f.meterNumber,
      billingRef: f.billingRef,
      tariffCode: f.tariffCode,
      expectedAmountInclVatZar: f.expectedAmountInclVatZar,
      actualAmountInclVatZar: f.actualAmountInclVatZar,
      estimatedVarianceZar: f.estimatedVarianceZar,
      summary: f.summary,
      indicatorOnly: f.indicatorOnly,
    })),
    totalFindings: report.findings.length,
    isReadOnlyIndicatorOnly: true,
    methodologyNote: METHODOLOGY_NOTE,
  };
}

/**
 * Application service for Phase 4A Sprint 2 M360 Revenue transactional ingestion & reconciliation
 * (billing periods, meter readings, consumption, billing records, payments, prepaid vending,
 * deterministic Decimal.js reconciliation, transactional outbox dispatch, and tamper-evident audit).
 */
@Injectable()
export class RevenueReconciliationService {
  private readonly repo = new RevenueTransactionRepository();
  private readonly audit = new AuditRepository();
  private readonly outbox = new OutboxRepository();
  private readonly idempotency = new IdempotencyRepository();

  constructor(private readonly tenancy: TenantContextService) {}

  async listBillingPeriods(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
  ): Promise<RevenueBillingPeriodSummaryType[]> {
    if (!ability.can('read', 'CustomerAccount')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view billing periods.');
    }
    const start = Date.now();
    try {
      const rows = await this.tenancy.runInTenant(tenant, (tx) => this.repo.listBillingPeriods(tx));
      recordRevenueOperation({
        operation: 'list_billing_periods',
        outcome: 'ok',
        durationMs: Date.now() - start,
      });
      return rows.map(mapPeriod);
    } catch (err) {
      recordRevenueOperation({
        operation: 'list_billing_periods',
        outcome: 'error',
        durationMs: Date.now() - start,
      });
      throw err;
    }
  }

  async listMeterReadings(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: RevenueMeterReadingsArgs,
  ): Promise<Connection<RevenueMeterReadingType>> {
    if (!ability.can('read', 'Meter')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view meter readings.');
    }
    const afterId = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterId) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
    }
    const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listMeterReadings(tx, {
        first: args.first,
        afterId,
        periodCode: args.periodCode ?? null,
        meterNumber: args.meterNumber ?? null,
        estimatedOnly: args.estimatedOnly,
      }),
    );
    const edges = items.map((row) => ({ cursor: encodeCursor(row.id), node: mapReading(row) }));
    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges.at(-1)?.cursor ?? null },
    };
  }

  async listConsumptionRecords(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: RevenueConsumptionRecordsArgs,
  ): Promise<Connection<RevenueConsumptionRecordType>> {
    if (!ability.can('read', 'Meter')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view consumption records.');
    }
    const afterId = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterId) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
    }
    const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listConsumptionRecords(tx, {
        first: args.first,
        afterId,
        periodCode: args.periodCode ?? null,
        basis: args.basis ?? null,
      }),
    );
    const edges = items.map((row) => ({ cursor: encodeCursor(row.id), node: mapConsumption(row) }));
    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges.at(-1)?.cursor ?? null },
    };
  }

  async listBillingRecords(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: RevenueBillingRecordsArgs,
  ): Promise<Connection<RevenueBillingRecordType>> {
    if (!ability.can('read', 'CustomerAccount')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view billing records.');
    }
    const afterBillingRef = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterBillingRef) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
    }
    const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listBillingRecords(tx, {
        first: args.first,
        afterBillingRef,
        periodCode: args.periodCode ?? null,
        serviceType: args.serviceType ?? null,
        chargeType: args.chargeType ?? null,
        search: args.search ?? null,
      }),
    );
    const edges = items.map((row) => ({ cursor: encodeCursor(row.billingRef), node: mapBillingRecord(row) }));
    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges.at(-1)?.cursor ?? null },
    };
  }

  async listPayments(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: RevenuePaymentsArgs,
  ): Promise<Connection<RevenuePaymentType>> {
    if (!ability.can('read', 'CustomerAccount')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view customer payments.');
    }
    const afterPaymentRef = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterPaymentRef) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
    }
    const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listPayments(tx, {
        first: args.first,
        afterPaymentRef,
        periodCode: args.periodCode ?? null,
        allocationStatus: args.allocationStatus ?? null,
        channel: args.channel ?? null,
        unallocatedOnly: args.unallocatedOnly,
      }),
    );
    const edges = items.map((row) => ({ cursor: encodeCursor(row.paymentRef), node: mapPayment(row) }));
    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges.at(-1)?.cursor ?? null },
    };
  }

  async listVendingTransactions(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: RevenueVendingTransactionsArgs,
  ): Promise<Connection<RevenueVendingTransactionType>> {
    if (!ability.can('read', 'Meter')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'You are not authorised to view prepaid vending transactions.',
      );
    }
    const afterTokenRef = args.after ? decodeCursor(args.after) : null;
    if (args.after && !afterTokenRef) {
      throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
    }
    const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listVendingTransactions(tx, {
        first: args.first,
        afterTokenRef,
        periodCode: args.periodCode ?? null,
        meterNumber: args.meterNumber ?? null,
      }),
    );
    const edges = items.map((row) => ({ cursor: encodeCursor(row.tokenRef), node: mapVending(row) }));
    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges.at(-1)?.cursor ?? null },
    };
  }

  async getReconciliationSummary(
    tenant: ResolvedTenantContext,
    ability: AppAbility,
    args: RevenueReconciliationArgs,
  ): Promise<RevenueReconciliationReportType> {
    if (!ability.can('read', 'CustomerAccount')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'You are not authorised to run revenue reconciliation queries.',
      );
    }
    const start = Date.now();
    try {
      const report = await this.tenancy.runInTenant(tenant, (tx) =>
        this.repo.evaluatePeriodReconciliation(tx, args.periodCode, {
          ...(args.prolongedEstimateThreshold != null
            ? { prolongedEstimateThreshold: args.prolongedEstimateThreshold }
            : {}),
          ...(args.tariffVarianceToleranceZar != null
            ? { tariffVarianceToleranceZar: args.tariffVarianceToleranceZar }
            : {}),
        }),
      );
      if (!report) {
        throw m360Error(M360ErrorCode.NotFound, `Billing period "${args.periodCode}" was not found.`);
      }
      recordRevenueReconciliation({
        outcome: 'completed',
        durationMs: Date.now() - start,
        findingCounts: report.findingCountsByCategory,
      });
      return mapReconciliationReport(report);
    } catch (err) {
      recordRevenueReconciliation({ outcome: 'failed', durationMs: Date.now() - start });
      throw err;
    }
  }

  async importSyntheticTransactions(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: ImportSyntheticRevenueTransactionsInput,
    correlationId?: string,
  ): Promise<RevenueSyntheticTransactionsImportResultType> {
    if (!ability.can('manage', 'CustomerAccount')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'You are not authorised to import synthetic transactional revenue data.',
      );
    }
    if (process.env.M360_ENVIRONMENT === 'production' || !tenant.isDemo) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'Synthetic data import is strictly prohibited in production or non-demo tenants (AGENTS.md C7).',
      );
    }

    const requested = input.metroCode?.trim().toUpperCase();
    const resolvedCode = requested ?? tenant.demarcationCode;
    const metroCode: RevenueMetroCode = (REVENUE_METRO_CODES as readonly string[]).includes(resolvedCode)
      ? (resolvedCode as RevenueMetroCode)
      : 'NMA';

    const start = Date.now();
    const dataset = generateSyntheticRevenueTransactions(metroCode);
    const lineageBatchId = `synth-rev-s2-${metroCode.toLowerCase()}-${Date.now()}`;

    const summary = await this.tenancy.runInTenant(tenant, async (tx) => {
      const billingSys = await tx.db.sourceSystem.findUnique({
        where: { municipalityId_code: { municipalityId: tx.tenantId, code: 'synth-billing' } },
        select: { id: true },
      });
      const meteringSys = await tx.db.sourceSystem.findUnique({
        where: { municipalityId_code: { municipalityId: tx.tenantId, code: 'synth-metering' } },
        select: { id: true },
      });

      const res = await this.repo.importValidatedTransactions(tx, dataset, {
        billingSourceSystemId: billingSys?.id ?? null,
        meteringSourceSystemId: meteringSys?.id ?? null,
        lineageBatchId,
      });

      await this.audit.append(tx, {
        actor: principal.subject,
        action: 'revenue.synthetic_transactions.import',
        objectType: 'BillingPeriod',
        objectId: tx.tenantId,
        correlationId: correlationId ?? `rev-s2-import-${randomUUID()}`,
        diff: {
          metroCode,
          lineageBatchId,
          ...res,
          isSynthetic: true,
        },
      });
      return res;
    });

    recordRevenueOperation({
      operation: 'import_synthetic_transactions',
      outcome: 'ok',
      durationMs: Date.now() - start,
    });

    return {
      metroCode,
      lineageBatchId,
      ...summary,
      isSynthetic: true,
    };
  }

  async triggerReconciliation(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: TriggerRevenueReconciliationInput,
    idempotencyKey?: string,
    correlationId?: string,
  ): Promise<RevenueReconciliationTriggerResultType> {
    if (!ability.can('manage', 'CustomerAccount')) {
      throw m360Error(
        M360ErrorCode.Forbidden,
        'You are not authorised to trigger municipal revenue reconciliation runs.',
      );
    }

    const corrId = correlationId ?? `rev-recon-${randomUUID()}`;
    const start = Date.now();
    const requestHash = computeRequestHash('triggerRevenueReconciliation', {
      periodCode: input.periodCode,
      prolongedEstimateThreshold: input.prolongedEstimateThreshold ?? null,
      tariffVarianceToleranceZar: input.tariffVarianceToleranceZar ?? null,
    });

    try {
      const result = await this.tenancy.runInTenant(tenant, async (tx) => {
        if (idempotencyKey) {
          const decision = await this.idempotency.begin<RevenueReconciliationTriggerResultType>(
            tx,
            idempotencyKey,
            requestHash,
          );
          if (decision.kind === 'replay') return decision.response;
          if (decision.kind === 'conflict') {
            throw m360Error(
              M360ErrorCode.Conflict,
              'Idempotency-Key was already used with a different reconciliation payload.',
            );
          }
        }

        const report = await this.repo.evaluatePeriodReconciliation(tx, input.periodCode, {
          ...(input.prolongedEstimateThreshold != null
            ? { prolongedEstimateThreshold: input.prolongedEstimateThreshold }
            : {}),
          ...(input.tariffVarianceToleranceZar != null
            ? { tariffVarianceToleranceZar: input.tariffVarianceToleranceZar }
            : {}),
        });
        if (!report) {
          throw m360Error(M360ErrorCode.NotFound, `Billing period "${input.periodCode}" was not found.`);
        }

        const outboxEvent = await this.outbox.publish(tx, {
          topic: DomainEvent.REVENUE_RECONCILIATION_REQUESTED,
          correlationId: corrId,
          payload: {
            eventVersion: 1,
            periodCode: input.periodCode,
            ...(input.prolongedEstimateThreshold != null
              ? { prolongedEstimateThreshold: input.prolongedEstimateThreshold }
              : {}),
            ...(input.tariffVarianceToleranceZar != null
              ? { tariffVarianceToleranceZar: input.tariffVarianceToleranceZar }
              : {}),
            triggeredBy: principal.subject,
          },
        });

        await this.audit.append(tx, {
          actor: principal.subject,
          action: 'revenue.reconciliation.triggered',
          objectType: 'BillingPeriod',
          objectId: outboxEvent.id,
          correlationId: corrId,
          diff: {
            periodCode: input.periodCode,
            outboxEventId: outboxEvent.id,
            totalFindings: report.findings.length,
            findingCountsByCategory: report.findingCountsByCategory,
            totalBilledInclVatZar: report.totals.totalBilledInclVatZar,
            totalPaymentsZar: report.totals.totalPaymentsZar,
            totalEstimatedVarianceZar: report.totals.totalEstimatedVarianceZar,
          },
        });

        const mapped = mapReconciliationReport(report);
        const response: RevenueReconciliationTriggerResultType = {
          periodCode: report.periodCode,
          outboxEventId: outboxEvent.id,
          correlationId: corrId,
          queuedForBackgroundAudit: true,
          report: mapped,
        };

        if (idempotencyKey) {
          await this.idempotency.complete(tx, idempotencyKey, response);
        }

        recordRevenueReconciliation({
          outcome: 'completed',
          durationMs: Date.now() - start,
          findingCounts: report.findingCountsByCategory,
        });
        return response;
      });
      return result;
    } catch (err) {
      recordRevenueReconciliation({ outcome: 'failed', durationMs: Date.now() - start });
      throw err;
    }
  }
}
