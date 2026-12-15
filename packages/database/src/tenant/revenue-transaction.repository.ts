import {
  computeBillingFingerprint,
  computePaymentFingerprint,
  computeReadingFingerprint,
  computeVendingFingerprint,
  reconcileRevenueTransactions,
  type ReconciliationBillingSnapshot,
  type ReconciliationConsumptionSnapshot,
  type ReconciliationMeterSnapshot,
  type ReconciliationPaymentSnapshot,
  type ReconciliationReadingSnapshot,
  type ReconciliationVendingSnapshot,
  type RevenueReconciliationOptions,
  type RevenueReconciliationReport,
  type SyntheticRevenueTransactionDataset,
  type TariffVersionDescriptor,
} from '@m360/revenue-engine';
import Decimal from 'decimal.js';

import {
  Prisma,
  type BillingPeriod,
  type BillingRecord,
  type ConsumptionRecord,
  type MeterReading,
  type Payment,
  type PaymentAllocation,
  type VendingTransaction,
} from '../generated/tenant-prisma/client.js';
import type {
  BillingChargeType,
  ConsumptionBasis,
  PaymentAllocationStatus,
  PaymentChannel,
  UtilityServiceType,
} from '../generated/tenant-prisma/enums.js';
import type { TenantTx } from './tenant-context.js';

export type MeterReadingWithMeter = MeterReading & {
  meter: { id: string; meterNumber: string; serviceType: UtilityServiceType };
  billingPeriod: { periodCode: string } | null;
};

export type ConsumptionRecordWithRelations = ConsumptionRecord & {
  meter: { id: string; meterNumber: string; serviceType: UtilityServiceType };
  customerAccount: { id: string; accountNumber: string; accountHolderMasked: string } | null;
  billingPeriod: { periodCode: string };
};

export type BillingRecordWithRelations = BillingRecord & {
  customerAccount: { id: string; accountNumber: string; accountHolderMasked: string };
  meter: { id: string; meterNumber: string } | null;
  tariff: { id: string; code: string; name: string } | null;
  billingPeriod: { periodCode: string };
};

export type PaymentWithRelations = Payment & {
  customerAccount: { id: string; accountNumber: string; accountHolderMasked: string } | null;
  billingPeriod: { periodCode: string } | null;
  allocations: Array<
    PaymentAllocation & {
      billingRecord: { billingRef: string } | null;
    }
  >;
};

export type VendingTransactionWithRelations = VendingTransaction & {
  meter: { id: string; meterNumber: string; serviceType: UtilityServiceType };
  customerAccount: { id: string; accountNumber: string; accountHolderMasked: string } | null;
  tariff: { id: string; code: string } | null;
  billingPeriod: { periodCode: string } | null;
};

export interface BillingPeriodSummaryRow {
  period: BillingPeriod;
  readingCount: number;
  consumptionCount: number;
  billingRecordCount: number;
  paymentCount: number;
  vendingCount: number;
}

export interface TransactionalImportSummary {
  billingPeriodsImported: number;
  meterReadingsImported: number;
  consumptionRecordsImported: number;
  billingRecordsImported: number;
  paymentsImported: number;
  paymentAllocationsImported: number;
  vendingTransactionsImported: number;
}

function toUtcDate(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00.000Z`);
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * Tenant-scoped repository for Phase 4A Sprint 2 transactional revenue records and deterministic
 * period reconciliation extraction. Strictly requires `TenantTx` (forced RLS, ADR-0015 / AGENTS.md C2).
 */
export class RevenueTransactionRepository {
  async listBillingPeriods(tx: TenantTx): Promise<BillingPeriodSummaryRow[]> {
    const periods = await tx.db.billingPeriod.findMany({
      where: { municipalityId: tx.tenantId },
      orderBy: { periodCode: 'desc' },
      include: {
        _count: {
          select: {
            readings: true,
            consumptions: true,
            billingRecords: true,
            payments: true,
            vendingTransactions: true,
          },
        },
      },
    });
    return periods.map((p) => ({
      period: p,
      readingCount: p._count.readings,
      consumptionCount: p._count.consumptions,
      billingRecordCount: p._count.billingRecords,
      paymentCount: p._count.payments,
      vendingCount: p._count.vendingTransactions,
    }));
  }

  async listMeterReadings(
    tx: TenantTx,
    options: {
      first: number;
      afterId?: string | null;
      periodCode?: string | null;
      meterNumber?: string | null;
      estimatedOnly?: boolean | null;
    },
  ): Promise<{ items: MeterReadingWithMeter[]; hasNextPage: boolean }> {
    const andClauses: Prisma.MeterReadingWhereInput[] = [{ municipalityId: tx.tenantId }];
    if (options.periodCode) andClauses.push({ billingPeriod: { periodCode: options.periodCode } });
    if (options.meterNumber) {
      andClauses.push({
        meter: { meterNumber: { contains: options.meterNumber.trim(), mode: 'insensitive' } },
      });
    }
    if (options.estimatedOnly) andClauses.push({ isEstimated: true });
    if (options.afterId) andClauses.push({ id: { gt: options.afterId } });

    const rows = await tx.db.meterReading.findMany({
      where: { AND: andClauses },
      include: {
        meter: { select: { id: true, meterNumber: true, serviceType: true } },
        billingPeriod: { select: { periodCode: true } },
      },
      orderBy: { id: 'asc' },
      take: options.first + 1,
    });
    const hasNextPage = rows.length > options.first;
    return { items: hasNextPage ? rows.slice(0, options.first) : rows, hasNextPage };
  }

  async listConsumptionRecords(
    tx: TenantTx,
    options: {
      first: number;
      afterId?: string | null;
      periodCode?: string | null;
      basis?: ConsumptionBasis | null;
    },
  ): Promise<{ items: ConsumptionRecordWithRelations[]; hasNextPage: boolean }> {
    const andClauses: Prisma.ConsumptionRecordWhereInput[] = [{ municipalityId: tx.tenantId }];
    if (options.periodCode) andClauses.push({ billingPeriod: { periodCode: options.periodCode } });
    if (options.basis) andClauses.push({ basis: options.basis });
    if (options.afterId) andClauses.push({ id: { gt: options.afterId } });

    const rows = await tx.db.consumptionRecord.findMany({
      where: { AND: andClauses },
      include: {
        meter: { select: { id: true, meterNumber: true, serviceType: true } },
        customerAccount: { select: { id: true, accountNumber: true, accountHolderMasked: true } },
        billingPeriod: { select: { periodCode: true } },
      },
      orderBy: { id: 'asc' },
      take: options.first + 1,
    });
    const hasNextPage = rows.length > options.first;
    return { items: hasNextPage ? rows.slice(0, options.first) : rows, hasNextPage };
  }

  async listBillingRecords(
    tx: TenantTx,
    options: {
      first: number;
      afterBillingRef?: string | null;
      periodCode?: string | null;
      serviceType?: UtilityServiceType | null;
      chargeType?: BillingChargeType | null;
      search?: string | null;
    },
  ): Promise<{ items: BillingRecordWithRelations[]; hasNextPage: boolean }> {
    const andClauses: Prisma.BillingRecordWhereInput[] = [{ municipalityId: tx.tenantId }];
    if (options.periodCode) andClauses.push({ billingPeriod: { periodCode: options.periodCode } });
    if (options.serviceType) andClauses.push({ serviceType: options.serviceType });
    if (options.chargeType) andClauses.push({ chargeType: options.chargeType });
    if (options.search && options.search.trim().length > 0) {
      const q = options.search.trim();
      andClauses.push({
        OR: [
          { billingRef: { contains: q, mode: 'insensitive' } },
          { customerAccount: { accountNumber: { contains: q, mode: 'insensitive' } } },
          { meter: { meterNumber: { contains: q, mode: 'insensitive' } } },
        ],
      });
    }
    if (options.afterBillingRef) andClauses.push({ billingRef: { gt: options.afterBillingRef } });

    const rows = await tx.db.billingRecord.findMany({
      where: { AND: andClauses },
      include: {
        customerAccount: { select: { id: true, accountNumber: true, accountHolderMasked: true } },
        meter: { select: { id: true, meterNumber: true } },
        tariff: { select: { id: true, code: true, name: true } },
        billingPeriod: { select: { periodCode: true } },
      },
      orderBy: { billingRef: 'asc' },
      take: options.first + 1,
    });
    const hasNextPage = rows.length > options.first;
    return { items: hasNextPage ? rows.slice(0, options.first) : rows, hasNextPage };
  }

  async listPayments(
    tx: TenantTx,
    options: {
      first: number;
      afterPaymentRef?: string | null;
      periodCode?: string | null;
      allocationStatus?: PaymentAllocationStatus | null;
      channel?: PaymentChannel | null;
      unallocatedOnly?: boolean | null;
    },
  ): Promise<{ items: PaymentWithRelations[]; hasNextPage: boolean }> {
    const andClauses: Prisma.PaymentWhereInput[] = [{ municipalityId: tx.tenantId }];
    if (options.periodCode) andClauses.push({ billingPeriod: { periodCode: options.periodCode } });
    if (options.allocationStatus) andClauses.push({ allocationStatus: options.allocationStatus });
    if (options.channel) andClauses.push({ channel: options.channel });
    if (options.unallocatedOnly) {
      andClauses.push({
        OR: [{ allocationStatus: 'unallocated' }, { unallocatedAmountZar: { gt: new Prisma.Decimal(0) } }],
      });
    }
    if (options.afterPaymentRef) andClauses.push({ paymentRef: { gt: options.afterPaymentRef } });

    const rows = await tx.db.payment.findMany({
      where: { AND: andClauses },
      include: {
        customerAccount: { select: { id: true, accountNumber: true, accountHolderMasked: true } },
        billingPeriod: { select: { periodCode: true } },
        allocations: { include: { billingRecord: { select: { billingRef: true } } } },
      },
      orderBy: { paymentRef: 'asc' },
      take: options.first + 1,
    });
    const hasNextPage = rows.length > options.first;
    return { items: hasNextPage ? rows.slice(0, options.first) : rows, hasNextPage };
  }

  async listVendingTransactions(
    tx: TenantTx,
    options: {
      first: number;
      afterTokenRef?: string | null;
      periodCode?: string | null;
      meterNumber?: string | null;
    },
  ): Promise<{ items: VendingTransactionWithRelations[]; hasNextPage: boolean }> {
    const andClauses: Prisma.VendingTransactionWhereInput[] = [{ municipalityId: tx.tenantId }];
    if (options.periodCode) andClauses.push({ billingPeriod: { periodCode: options.periodCode } });
    if (options.meterNumber) {
      andClauses.push({
        meter: { meterNumber: { contains: options.meterNumber.trim(), mode: 'insensitive' } },
      });
    }
    if (options.afterTokenRef) andClauses.push({ tokenRef: { gt: options.afterTokenRef } });

    const rows = await tx.db.vendingTransaction.findMany({
      where: { AND: andClauses },
      include: {
        meter: { select: { id: true, meterNumber: true, serviceType: true } },
        customerAccount: { select: { id: true, accountNumber: true, accountHolderMasked: true } },
        tariff: { select: { id: true, code: true } },
        billingPeriod: { select: { periodCode: true } },
      },
      orderBy: { tokenRef: 'asc' },
      take: options.first + 1,
    });
    const hasNextPage = rows.length > options.first;
    return { items: hasNextPage ? rows.slice(0, options.first) : rows, hasNextPage };
  }

  /**
   * Idempotently imports validated transactional revenue datasets (periods, readings, consumption,
   * billing records, payments, allocations, and prepaid vending). Replaying produces 0 duplicates.
   */
  async importValidatedTransactions(
    tx: TenantTx,
    dataset: SyntheticRevenueTransactionDataset,
    options: {
      billingSourceSystemId?: string | null;
      meteringSourceSystemId?: string | null;
      lineageBatchId: string;
    },
  ): Promise<TransactionalImportSummary> {
    const m = tx.tenantId;

    // Resolve lookup maps once sequentially on the single TenantTx connection
    const accounts = await tx.db.customerAccount.findMany({
      where: { municipalityId: m },
      select: { id: true, accountNumber: true },
    });
    const meters = await tx.db.meter.findMany({
      where: { municipalityId: m },
      select: { id: true, meterNumber: true },
    });
    const tariffs = await tx.db.tariff.findMany({
      where: { municipalityId: m },
      select: { id: true, code: true },
    });
    const accIdByNo = new Map(accounts.map((a) => [a.accountNumber.toUpperCase(), a.id]));
    const mtrIdByNo = new Map(meters.map((mt) => [mt.meterNumber.toUpperCase(), mt.id]));
    const tariffIdByCode = new Map(tariffs.map((t) => [t.code.toUpperCase(), t.id]));

    // 1. Billing periods
    const periodIdByCode = new Map<string, string>();
    for (const p of dataset.billingPeriods) {
      const saved = await tx.db.billingPeriod.upsert({
        where: { municipalityId_periodCode: { municipalityId: m, periodCode: p.periodCode } },
        create: {
          municipalityId: m,
          periodCode: p.periodCode,
          financialYearEnd: p.financialYearEnd,
          startDate: toUtcDate(p.startDate),
          endDate: toUtcDate(p.endDate),
          status: p.status,
          isSynthetic: p.isSynthetic,
        },
        update: {
          financialYearEnd: p.financialYearEnd,
          startDate: toUtcDate(p.startDate),
          endDate: toUtcDate(p.endDate),
          status: p.status,
          isSynthetic: p.isSynthetic,
        },
      });
      periodIdByCode.set(saved.periodCode, saved.id);
    }

    // 2. Meter readings
    let readingsCount = 0;
    for (const r of dataset.meterReadings) {
      const meterId = mtrIdByNo.get(r.meterNumber.toUpperCase());
      if (!meterId) continue;
      const readingFingerprint = computeReadingFingerprint({
        meterNumber: r.meterNumber,
        readingDate: r.readingDate,
        readingType: r.readingType,
        currentValue: r.currentValue,
      });
      const readingDate = toUtcDate(r.readingDate);
      const billingPeriodId = r.periodCode ? (periodIdByCode.get(r.periodCode) ?? null) : null;

      await tx.db.meterReading.upsert({
        where: {
          municipalityId_meterId_readingDate_readingFingerprint: {
            municipalityId: m,
            meterId,
            readingDate,
            readingFingerprint,
          },
        },
        create: {
          municipalityId: m,
          meterId,
          billingPeriodId,
          readingDate,
          readingType: r.readingType,
          previousValue: r.previousValue != null ? new Prisma.Decimal(r.previousValue) : null,
          currentValue: new Prisma.Decimal(r.currentValue),
          consumptionUnits: r.consumptionUnits != null ? new Prisma.Decimal(r.consumptionUnits) : null,
          unitOfMeasure: r.unitOfMeasure,
          isEstimated: r.isEstimated,
          consecutiveEstimatedCount: r.consecutiveEstimatedCount,
          readingFingerprint,
          sourceSystemId: options.meteringSourceSystemId ?? null,
          lineageBatchId: options.lineageBatchId,
          sourceRecordRef: r.sourceRecordRef ?? null,
          isSynthetic: r.isSynthetic,
        },
        update: {
          billingPeriodId,
          isEstimated: r.isEstimated,
          consecutiveEstimatedCount: r.consecutiveEstimatedCount,
          lineageBatchId: options.lineageBatchId,
        },
      });
      readingsCount += 1;
    }

    // 3. Consumption records
    let consumptionCount = 0;
    for (const c of dataset.consumptionRecords) {
      const meterId = mtrIdByNo.get(c.meterNumber.toUpperCase());
      const billingPeriodId = periodIdByCode.get(c.periodCode);
      if (!meterId || !billingPeriodId) continue;
      const customerAccountId = c.accountNumber
        ? (accIdByNo.get(c.accountNumber.toUpperCase()) ?? null)
        : null;

      await tx.db.consumptionRecord.upsert({
        where: {
          municipalityId_meterId_billingPeriodId_basis: {
            municipalityId: m,
            meterId,
            billingPeriodId,
            basis: c.basis,
          },
        },
        create: {
          municipalityId: m,
          meterId,
          customerAccountId,
          billingPeriodId,
          consumptionUnits: new Prisma.Decimal(c.consumptionUnits),
          unitOfMeasure: c.unitOfMeasure,
          basis: c.basis,
          readingStartDate: toUtcDate(c.readingStartDate),
          readingEndDate: toUtcDate(c.readingEndDate),
          sourceSystemId: options.meteringSourceSystemId ?? null,
          lineageBatchId: options.lineageBatchId,
          sourceRecordRef: c.sourceRecordRef ?? null,
          isSynthetic: c.isSynthetic,
        },
        update: {
          customerAccountId,
          consumptionUnits: new Prisma.Decimal(c.consumptionUnits),
          readingStartDate: toUtcDate(c.readingStartDate),
          readingEndDate: toUtcDate(c.readingEndDate),
          lineageBatchId: options.lineageBatchId,
        },
      });
      consumptionCount += 1;
    }

    // 4. Billing records
    const billingIdByRef = new Map<string, string>();
    for (const b of dataset.billingRecords) {
      const customerAccountId = accIdByNo.get(b.accountNumber.toUpperCase());
      const billingPeriodId = periodIdByCode.get(b.periodCode);
      if (!customerAccountId || !billingPeriodId) continue;

      const billingRef = b.billingRef.trim().toUpperCase();
      const recordFingerprint = computeBillingFingerprint({
        billingRef,
        accountNumber: b.accountNumber,
        periodCode: b.periodCode,
        serviceType: b.serviceType,
        chargeType: b.chargeType,
        billedAmountInclVatZar: b.billedAmountInclVatZar,
      });

      const saved = await tx.db.billingRecord.upsert({
        where: { municipalityId_billingRef: { municipalityId: m, billingRef } },
        create: {
          municipalityId: m,
          billingRef,
          customerAccountId,
          meterId: b.meterNumber ? (mtrIdByNo.get(b.meterNumber.toUpperCase()) ?? null) : null,
          tariffId: b.tariffCode ? (tariffIdByCode.get(b.tariffCode.toUpperCase()) ?? null) : null,
          billingPeriodId,
          serviceType: b.serviceType,
          chargeType: b.chargeType,
          billedUnits: b.billedUnits != null ? new Prisma.Decimal(b.billedUnits) : null,
          billedAmountExclVatZar: new Prisma.Decimal(b.billedAmountExclVatZar),
          vatAmountZar: new Prisma.Decimal(b.vatAmountZar),
          billedAmountInclVatZar: new Prisma.Decimal(b.billedAmountInclVatZar),
          billingDate: toUtcDate(b.billingDate),
          dueDate: b.dueDate ? toUtcDate(b.dueDate) : null,
          isReversed: b.isReversed,
          recordFingerprint,
          sourceSystemId: options.billingSourceSystemId ?? null,
          lineageBatchId: options.lineageBatchId,
          sourceRecordRef: b.sourceRecordRef ?? null,
          isSynthetic: b.isSynthetic,
        },
        update: {
          billedUnits: b.billedUnits != null ? new Prisma.Decimal(b.billedUnits) : null,
          billedAmountExclVatZar: new Prisma.Decimal(b.billedAmountExclVatZar),
          vatAmountZar: new Prisma.Decimal(b.vatAmountZar),
          billedAmountInclVatZar: new Prisma.Decimal(b.billedAmountInclVatZar),
          isReversed: b.isReversed,
          recordFingerprint,
          lineageBatchId: options.lineageBatchId,
        },
      });
      billingIdByRef.set(saved.billingRef, saved.id);
    }

    // 5. Payments
    const paymentIdByRef = new Map<string, string>();
    for (const p of dataset.payments) {
      const paymentRef = p.paymentRef.trim().toUpperCase();
      const recordFingerprint = computePaymentFingerprint({
        paymentRef,
        paymentDate: p.paymentDate,
        amountZar: p.amountZar,
        channel: p.channel,
      });
      const saved = await tx.db.payment.upsert({
        where: { municipalityId_paymentRef: { municipalityId: m, paymentRef } },
        create: {
          municipalityId: m,
          paymentRef,
          customerAccountId: p.accountNumber ? (accIdByNo.get(p.accountNumber.toUpperCase()) ?? null) : null,
          billingPeriodId: p.periodCode ? (periodIdByCode.get(p.periodCode) ?? null) : null,
          paymentDate: toUtcDate(p.paymentDate),
          amountZar: new Prisma.Decimal(p.amountZar),
          unallocatedAmountZar: new Prisma.Decimal(p.unallocatedAmountZar),
          channel: p.channel,
          allocationStatus: p.allocationStatus,
          recordFingerprint,
          sourceSystemId: options.billingSourceSystemId ?? null,
          lineageBatchId: options.lineageBatchId,
          sourceRecordRef: p.sourceRecordRef ?? null,
          isSynthetic: p.isSynthetic,
        },
        update: {
          customerAccountId: p.accountNumber ? (accIdByNo.get(p.accountNumber.toUpperCase()) ?? null) : null,
          amountZar: new Prisma.Decimal(p.amountZar),
          unallocatedAmountZar: new Prisma.Decimal(p.unallocatedAmountZar),
          allocationStatus: p.allocationStatus,
          recordFingerprint,
          lineageBatchId: options.lineageBatchId,
        },
      });
      paymentIdByRef.set(saved.paymentRef, saved.id);
    }

    // 6. Payment allocations
    let allocationsCount = 0;
    for (const a of dataset.paymentAllocations) {
      const paymentId = paymentIdByRef.get(a.paymentRef.trim().toUpperCase());
      const customerAccountId = accIdByNo.get(a.accountNumber.trim().toUpperCase());
      if (!paymentId || !customerAccountId) continue;
      const billingRecordId = a.billingRef
        ? (billingIdByRef.get(a.billingRef.trim().toUpperCase()) ?? null)
        : null;

      if (billingRecordId) {
        await tx.db.paymentAllocation.upsert({
          where: {
            municipalityId_paymentId_customerAccountId_billingRecordId: {
              municipalityId: m,
              paymentId,
              customerAccountId,
              billingRecordId,
            },
          },
          create: {
            municipalityId: m,
            paymentId,
            customerAccountId,
            billingRecordId,
            allocatedAmountZar: new Prisma.Decimal(a.allocatedAmountZar),
            allocatedAt: new Date(a.allocatedAt),
            isSynthetic: a.isSynthetic,
          },
          update: {
            allocatedAmountZar: new Prisma.Decimal(a.allocatedAmountZar),
            allocatedAt: new Date(a.allocatedAt),
          },
        });
      } else {
        const existingNullBill = await tx.db.paymentAllocation.findFirst({
          where: { municipalityId: m, paymentId, customerAccountId, billingRecordId: null },
        });
        if (!existingNullBill) {
          await tx.db.paymentAllocation.create({
            data: {
              municipalityId: m,
              paymentId,
              customerAccountId,
              billingRecordId: null,
              allocatedAmountZar: new Prisma.Decimal(a.allocatedAmountZar),
              allocatedAt: new Date(a.allocatedAt),
              isSynthetic: a.isSynthetic,
            },
          });
        }
      }
      allocationsCount += 1;
    }

    // 7. Prepaid vending transactions
    let vendingCount = 0;
    for (const v of dataset.vendingTransactions) {
      const meterId = mtrIdByNo.get(v.meterNumber.trim().toUpperCase());
      if (!meterId) continue;
      const tokenRef = v.tokenRef.trim().toUpperCase();
      const recordFingerprint = computeVendingFingerprint({
        tokenRef,
        meterNumber: v.meterNumber,
        vendedAt: v.vendedAt,
        unitsVended: v.unitsVended,
        amountPaidZar: v.amountPaidZar,
      });

      await tx.db.vendingTransaction.upsert({
        where: { municipalityId_tokenRef: { municipalityId: m, tokenRef } },
        create: {
          municipalityId: m,
          tokenRef,
          meterId,
          customerAccountId: v.accountNumber ? (accIdByNo.get(v.accountNumber.toUpperCase()) ?? null) : null,
          tariffId: v.tariffCode ? (tariffIdByCode.get(v.tariffCode.toUpperCase()) ?? null) : null,
          billingPeriodId: v.periodCode ? (periodIdByCode.get(v.periodCode) ?? null) : null,
          vendedAt: new Date(v.vendedAt),
          unitsVended: new Prisma.Decimal(v.unitsVended),
          unitOfMeasure: v.unitOfMeasure,
          amountPaidZar: new Prisma.Decimal(v.amountPaidZar),
          arrearsDeductionZar: new Prisma.Decimal(v.arrearsDeductionZar),
          freeBasicUnits: new Prisma.Decimal(v.freeBasicUnits),
          channel: v.channel,
          recordFingerprint,
          sourceSystemId: options.meteringSourceSystemId ?? null,
          lineageBatchId: options.lineageBatchId,
          sourceRecordRef: v.sourceRecordRef ?? null,
          isSynthetic: v.isSynthetic,
        },
        update: {
          unitsVended: new Prisma.Decimal(v.unitsVended),
          amountPaidZar: new Prisma.Decimal(v.amountPaidZar),
          arrearsDeductionZar: new Prisma.Decimal(v.arrearsDeductionZar),
          freeBasicUnits: new Prisma.Decimal(v.freeBasicUnits),
          recordFingerprint,
          lineageBatchId: options.lineageBatchId,
        },
      });
      vendingCount += 1;
    }

    return {
      billingPeriodsImported: dataset.billingPeriods.length,
      meterReadingsImported: readingsCount,
      consumptionRecordsImported: consumptionCount,
      billingRecordsImported: billingIdByRef.size,
      paymentsImported: paymentIdByRef.size,
      paymentAllocationsImported: allocationsCount,
      vendingTransactionsImported: vendingCount,
    };
  }

  /**
   * Loads the tenant-isolated transactional snapshot for `periodCode` and executes the pure
   * Decimal.js `reconcileRevenueTransactions` engine. Returns `null` if `periodCode` does not exist.
   */
  async evaluatePeriodReconciliation(
    tx: TenantTx,
    periodCode: string,
    options?: RevenueReconciliationOptions,
  ): Promise<RevenueReconciliationReport | null> {
    const m = tx.tenantId;
    const period = await tx.db.billingPeriod.findUnique({
      where: { municipalityId_periodCode: { municipalityId: m, periodCode } },
    });
    if (!period) return null;

    const accounts = await tx.db.customerAccount.findMany({
      where: { municipalityId: m },
      select: { id: true, accountNumber: true, status: true, isIndigentFlagged: true },
    });
    const meters = await tx.db.meter.findMany({
      where: { municipalityId: m },
      include: {
        customerAccount: { select: { accountNumber: true } },
        tariff: { select: { code: true } },
      },
    });
    const tariffs = await tx.db.tariff.findMany({
      where: { municipalityId: m },
      include: {
        versions: {
          include: { components: { orderBy: { sortOrder: 'asc' } } },
        },
      },
    });
    const readings = await tx.db.meterReading.findMany({
      where: { municipalityId: m, billingPeriodId: period.id },
      include: { meter: { select: { meterNumber: true } } },
    });
    const consumptions = await tx.db.consumptionRecord.findMany({
      where: { municipalityId: m, billingPeriodId: period.id },
      include: {
        meter: { select: { meterNumber: true } },
        customerAccount: { select: { accountNumber: true } },
      },
    });
    const billingRecords = await tx.db.billingRecord.findMany({
      where: { municipalityId: m, billingPeriodId: period.id },
      include: {
        customerAccount: { select: { accountNumber: true } },
        meter: { select: { meterNumber: true } },
        tariff: { select: { code: true } },
      },
    });
    const payments = await tx.db.payment.findMany({
      where: { municipalityId: m, billingPeriodId: period.id },
      include: {
        customerAccount: { select: { accountNumber: true } },
        allocations: { select: { allocatedAmountZar: true } },
      },
    });
    const vending = await tx.db.vendingTransaction.findMany({
      where: { municipalityId: m, billingPeriodId: period.id },
      include: { meter: { select: { meterNumber: true } } },
    });

    const tariffVersionsByCode = new Map<string, TariffVersionDescriptor[]>();
    for (const t of tariffs) {
      tariffVersionsByCode.set(
        t.code,
        t.versions.map((v) => ({
          id: v.id,
          tariffCode: t.code,
          tariffName: t.name,
          serviceType: t.serviceType,
          unitOfMeasure: t.unitOfMeasure,
          versionNumber: v.versionNumber,
          status: v.status,
          effectiveFrom: isoDate(v.effectiveFrom),
          effectiveTo: v.effectiveTo ? isoDate(v.effectiveTo) : null,
          vatRatePct: v.vatRatePct.toFixed(2),
          councilResolutionRef: v.councilResolutionRef,
          scheduleSha256: v.scheduleSha256,
          components: v.components.map((c) => ({
            sortOrder: c.sortOrder,
            componentKind: c.componentKind,
            label: c.label,
            tierMinUnits: c.tierMinUnits ? c.tierMinUnits.toFixed(4) : null,
            tierMaxUnits: c.tierMaxUnits ? c.tierMaxUnits.toFixed(4) : null,
            rateZar: c.rateZar.toFixed(6),
            unitOfMeasure: c.unitOfMeasure,
            isVatExempt: c.isVatExempt,
            seasonCode: c.seasonCode,
          })),
        })),
      );
    }

    const meterSnaps: ReconciliationMeterSnapshot[] = meters.map((mt) => ({
      id: mt.id,
      meterNumber: mt.meterNumber,
      serviceType: mt.serviceType,
      meterKind: mt.meterKind,
      status: mt.status,
      customerAccountId: mt.customerAccountId,
      accountNumber: mt.customerAccount?.accountNumber ?? null,
      tariffCode: mt.tariff?.code ?? null,
      unitOfMeasure: mt.unitOfMeasure,
    }));

    const readingSnaps: ReconciliationReadingSnapshot[] = readings.map((r) => ({
      id: r.id,
      meterId: r.meterId,
      meterNumber: r.meter.meterNumber,
      readingDate: isoDate(r.readingDate),
      readingType: r.readingType,
      consumptionUnits: r.consumptionUnits ? r.consumptionUnits.toFixed(4) : null,
      isEstimated: r.isEstimated,
      consecutiveEstimatedCount: r.consecutiveEstimatedCount,
    }));

    const consumptionSnaps: ReconciliationConsumptionSnapshot[] = consumptions.map((c) => ({
      id: c.id,
      meterId: c.meterId,
      meterNumber: c.meter.meterNumber,
      customerAccountId: c.customerAccountId,
      accountNumber: c.customerAccount?.accountNumber ?? null,
      consumptionUnits: c.consumptionUnits.toFixed(4),
      unitOfMeasure: c.unitOfMeasure,
      basis: c.basis,
      readingEndDate: isoDate(c.readingEndDate),
    }));

    const billingSnaps: ReconciliationBillingSnapshot[] = billingRecords.map((b) => ({
      id: b.id,
      billingRef: b.billingRef,
      customerAccountId: b.customerAccountId,
      accountNumber: b.customerAccount.accountNumber,
      meterId: b.meterId,
      meterNumber: b.meter?.meterNumber ?? null,
      tariffCode: b.tariff?.code ?? null,
      serviceType: b.serviceType,
      chargeType: b.chargeType,
      billedUnits: b.billedUnits ? b.billedUnits.toFixed(4) : null,
      billedAmountExclVatZar: b.billedAmountExclVatZar.toFixed(2),
      vatAmountZar: b.vatAmountZar.toFixed(2),
      billedAmountInclVatZar: b.billedAmountInclVatZar.toFixed(2),
      billingDate: isoDate(b.billingDate),
      isReversed: b.isReversed,
    }));

    const paymentSnaps: ReconciliationPaymentSnapshot[] = payments.map((p) => {
      const allocatedSum = p.allocations.reduce(
        (acc, a) => acc.plus(new Decimal(a.allocatedAmountZar.toFixed(2))),
        new Decimal(0),
      );
      return {
        id: p.id,
        paymentRef: p.paymentRef,
        customerAccountId: p.customerAccountId,
        accountNumber: p.customerAccount?.accountNumber ?? null,
        paymentDate: isoDate(p.paymentDate),
        amountZar: p.amountZar.toFixed(2),
        unallocatedAmountZar: p.unallocatedAmountZar.toFixed(2),
        channel: p.channel,
        allocationStatus: p.allocationStatus,
        allocatedSumZar: allocatedSum.toFixed(2),
      };
    });

    const vendingSnaps: ReconciliationVendingSnapshot[] = vending.map((v) => ({
      id: v.id,
      tokenRef: v.tokenRef,
      meterId: v.meterId,
      meterNumber: v.meter.meterNumber,
      customerAccountId: v.customerAccountId,
      unitsVended: v.unitsVended.toFixed(4),
      amountPaidZar: v.amountPaidZar.toFixed(2),
      freeBasicUnits: v.freeBasicUnits.toFixed(4),
      vendedAt: v.vendedAt.toISOString(),
    }));

    return reconcileRevenueTransactions(
      {
        municipalityId: m,
        periodCode: period.periodCode,
        periodEndDate: isoDate(period.endDate),
        accounts,
        meters: meterSnaps,
        tariffVersionsByCode,
        readings: readingSnaps,
        consumptions: consumptionSnaps,
        billingRecords: billingSnaps,
        payments: paymentSnaps,
        vendingTransactions: vendingSnaps,
      },
      options,
    );
  }
}
