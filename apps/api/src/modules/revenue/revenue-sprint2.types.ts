import { ArgsType, Field, ID, InputType, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import {
  BillingChargeType,
  BillingPeriodStatus,
  ConsumptionBasis,
  MeterReadingType,
  PaymentAllocationStatus,
  PaymentChannel,
  UtilityServiceType,
} from '@m360/database';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Decimal } from 'decimal.js';

import { connectionOf, PageArgs } from '../../common/graphql/pagination.js';

registerEnumType(BillingPeriodStatus, {
  name: 'BillingPeriodStatus',
  description: 'Lifecycle status of a municipal monthly billing period.',
});
registerEnumType(MeterReadingType, {
  name: 'MeterReadingType',
  description: 'Origin and validation method of a municipal utility meter reading.',
});
registerEnumType(ConsumptionBasis, {
  name: 'ConsumptionBasis',
  description: 'Basis on which billed/measured utility consumption was derived.',
});
registerEnumType(BillingChargeType, {
  name: 'BillingChargeType',
  description: 'Classification of a municipal billing line item.',
});
registerEnumType(PaymentChannel, {
  name: 'PaymentChannel',
  description: 'Collection channel through which a municipal customer payment was received.',
});
registerEnumType(PaymentAllocationStatus, {
  name: 'PaymentAllocationStatus',
  description: 'Allocation state of a customer payment against municipal billing records.',
});

const PERIOD_CODE_RE = /^\d{4}-\d{2}$/;
const DECIMAL_MONEY_RE = /^\d+(?:\.\d{1,2})?$/;

// ---------------------------------------------------------------------------
// Output ObjectTypes (explicit DTOs — never expose Prisma models)
// ---------------------------------------------------------------------------

@ObjectType('RevenueBillingPeriodSummary')
export class RevenueBillingPeriodSummaryType {
  @Field(() => ID) id!: string;
  @Field() periodCode!: string;
  @Field(() => Int) financialYearEnd!: number;
  @Field() startDate!: string;
  @Field() endDate!: string;
  @Field(() => BillingPeriodStatus) status!: BillingPeriodStatus;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Int) readingCount!: number;
  @Field(() => Int) consumptionCount!: number;
  @Field(() => Int) billingRecordCount!: number;
  @Field(() => Int) paymentCount!: number;
  @Field(() => Int) vendingCount!: number;
}

@ObjectType('RevenueMeterReading')
export class RevenueMeterReadingType {
  @Field(() => ID) id!: string;
  @Field(() => ID) meterId!: string;
  @Field() meterNumber!: string;
  @Field(() => UtilityServiceType) serviceType!: UtilityServiceType;
  @Field(() => String, { nullable: true }) periodCode!: string | null;
  @Field() readingDate!: string;
  @Field(() => MeterReadingType) readingType!: MeterReadingType;
  @Field(() => Decimal, { nullable: true }) previousValue!: string | null;
  @Field(() => Decimal) currentValue!: string;
  @Field(() => Decimal, { nullable: true }) consumptionUnits!: string | null;
  @Field() unitOfMeasure!: string;
  @Field(() => Boolean) isEstimated!: boolean;
  @Field(() => Int) consecutiveEstimatedCount!: number;
  @Field() readingFingerprint!: string;
  @Field(() => String, { nullable: true }) sourceRecordRef!: string | null;
  @Field(() => Boolean) isSynthetic!: boolean;
}

export const RevenueMeterReadingConnection = connectionOf(RevenueMeterReadingType, 'RevenueMeterReading');

@ObjectType('RevenueConsumptionRecord')
export class RevenueConsumptionRecordType {
  @Field(() => ID) id!: string;
  @Field(() => ID) meterId!: string;
  @Field() meterNumber!: string;
  @Field(() => UtilityServiceType) serviceType!: UtilityServiceType;
  @Field(() => ID, { nullable: true }) customerAccountId!: string | null;
  @Field(() => String, { nullable: true }) accountNumber!: string | null;
  @Field(() => String, { nullable: true }) accountHolderMasked!: string | null;
  @Field() periodCode!: string;
  @Field() readingStartDate!: string;
  @Field() readingEndDate!: string;
  @Field(() => Decimal) consumptionUnits!: string;
  @Field() unitOfMeasure!: string;
  @Field(() => ConsumptionBasis) basis!: ConsumptionBasis;
  @Field(() => String, { nullable: true }) sourceRecordRef!: string | null;
  @Field(() => Boolean) isSynthetic!: boolean;
}

export const RevenueConsumptionRecordConnection = connectionOf(
  RevenueConsumptionRecordType,
  'RevenueConsumptionRecord',
);

@ObjectType('RevenueBillingRecord')
export class RevenueBillingRecordType {
  @Field(() => ID) id!: string;
  @Field() billingRef!: string;
  @Field() periodCode!: string;
  @Field(() => ID) customerAccountId!: string;
  @Field() accountNumber!: string;
  @Field() accountHolderMasked!: string;
  @Field(() => ID, { nullable: true }) meterId!: string | null;
  @Field(() => String, { nullable: true }) meterNumber!: string | null;
  @Field(() => ID, { nullable: true }) tariffId!: string | null;
  @Field(() => String, { nullable: true }) tariffCode!: string | null;
  @Field(() => String, { nullable: true }) tariffName!: string | null;
  @Field(() => UtilityServiceType) serviceType!: UtilityServiceType;
  @Field(() => BillingChargeType) chargeType!: BillingChargeType;
  @Field(() => Decimal, { nullable: true }) billedUnits!: string | null;
  @Field(() => Decimal) billedAmountExclVatZar!: string;
  @Field(() => Decimal) vatAmountZar!: string;
  @Field(() => Decimal) billedAmountInclVatZar!: string;
  @Field() billingDate!: string;
  @Field(() => String, { nullable: true }) dueDate!: string | null;
  @Field(() => Boolean) isReversed!: boolean;
  @Field(() => String, { nullable: true }) sourceRecordRef!: string | null;
  @Field(() => Boolean) isSynthetic!: boolean;
}

export const RevenueBillingRecordConnection = connectionOf(RevenueBillingRecordType, 'RevenueBillingRecord');

@ObjectType('RevenuePaymentAllocation')
export class RevenuePaymentAllocationType {
  @Field(() => ID) id!: string;
  @Field(() => ID, { nullable: true }) billingRecordId!: string | null;
  @Field(() => String, { nullable: true }) billingRef!: string | null;
  @Field(() => Decimal) allocatedAmountZar!: string;
  @Field() allocatedAt!: Date;
}

@ObjectType('RevenuePayment')
export class RevenuePaymentType {
  @Field(() => ID) id!: string;
  @Field() paymentRef!: string;
  @Field(() => String, { nullable: true }) periodCode!: string | null;
  @Field(() => ID, { nullable: true }) customerAccountId!: string | null;
  @Field(() => String, { nullable: true }) accountNumber!: string | null;
  @Field(() => String, { nullable: true }) accountHolderMasked!: string | null;
  @Field() paymentDate!: string;
  @Field(() => Decimal) amountZar!: string;
  @Field(() => Decimal) unallocatedAmountZar!: string;
  @Field(() => PaymentChannel) channel!: PaymentChannel;
  @Field(() => PaymentAllocationStatus) allocationStatus!: PaymentAllocationStatus;
  @Field(() => [RevenuePaymentAllocationType]) allocations!: RevenuePaymentAllocationType[];
  @Field(() => String, { nullable: true }) sourceRecordRef!: string | null;
  @Field(() => Boolean) isSynthetic!: boolean;
}

export const RevenuePaymentConnection = connectionOf(RevenuePaymentType, 'RevenuePayment');

@ObjectType('RevenueVendingTransaction')
export class RevenueVendingTransactionType {
  @Field(() => ID) id!: string;
  @Field() tokenRef!: string;
  @Field(() => String, { nullable: true }) periodCode!: string | null;
  @Field(() => ID) meterId!: string;
  @Field() meterNumber!: string;
  @Field(() => UtilityServiceType) serviceType!: UtilityServiceType;
  @Field(() => ID, { nullable: true }) customerAccountId!: string | null;
  @Field(() => String, { nullable: true }) accountNumber!: string | null;
  @Field(() => String, { nullable: true }) accountHolderMasked!: string | null;
  @Field(() => ID, { nullable: true }) tariffId!: string | null;
  @Field(() => String, { nullable: true }) tariffCode!: string | null;
  @Field() vendedAt!: Date;
  @Field(() => Decimal) unitsVended!: string;
  @Field() unitOfMeasure!: string;
  @Field(() => Decimal) amountPaidZar!: string;
  @Field(() => Decimal) freeBasicUnits!: string;
  @Field(() => Decimal) arrearsDeductionZar!: string;
  @Field() channel!: string;
  @Field(() => String, { nullable: true }) sourceRecordRef!: string | null;
  @Field(() => Boolean) isSynthetic!: boolean;
}

export const RevenueVendingTransactionConnection = connectionOf(
  RevenueVendingTransactionType,
  'RevenueVendingTransaction',
);

@ObjectType('RevenueDiscrepancyFinding')
export class RevenueDiscrepancyFindingType {
  @Field() findingFingerprint!: string;
  @Field() category!: string;
  @Field() severity!: string;
  @Field() primaryEntityType!: string;
  @Field() primaryEntityRef!: string;
  @Field(() => String, { nullable: true }) accountNumber!: string | null;
  @Field(() => String, { nullable: true }) meterNumber!: string | null;
  @Field(() => String, { nullable: true }) billingRef!: string | null;
  @Field(() => String, { nullable: true }) tariffCode!: string | null;
  @Field(() => Decimal, { nullable: true }) expectedAmountInclVatZar!: string | null;
  @Field(() => Decimal, { nullable: true }) actualAmountInclVatZar!: string | null;
  @Field(() => Decimal, {
    nullable: true,
    description:
      'Estimated variance indicator in ZAR. Strictly NOT confirmed recoverable revenue (AGENTS.md C5).',
  })
  estimatedVarianceZar!: string | null;
  @Field() summary!: string;
  @Field(() => Boolean, {
    description:
      'Always true: read-only indicator for municipal review, never automated adverse action (C4).',
  })
  indicatorOnly!: boolean;
}

@ObjectType('RevenueReconciliationTotals')
export class RevenueReconciliationTotalsType {
  @Field() periodCode!: string;
  @Field(() => Int) accountsEvaluated!: number;
  @Field(() => Int) metersEvaluated!: number;
  @Field(() => Int) readingsEvaluated!: number;
  @Field(() => Int) consumptionsEvaluated!: number;
  @Field(() => Int) billingRecordsEvaluated!: number;
  @Field(() => Int) paymentsEvaluated!: number;
  @Field(() => Int) vendingTransactionsEvaluated!: number;
  @Field(() => Decimal) totalBilledExclVatZar!: string;
  @Field(() => Decimal) totalBilledVatZar!: string;
  @Field(() => Decimal) totalBilledInclVatZar!: string;
  @Field(() => Decimal) totalExpectedTariffInclVatZar!: string;
  @Field(() => Decimal) totalPaymentsZar!: string;
  @Field(() => Decimal) totalAllocatedPaymentsZar!: string;
  @Field(() => Decimal) totalUnallocatedPaymentsZar!: string;
  @Field(() => Decimal) totalVendingAmountZar!: string;
  @Field(() => Decimal) totalVendingUnits!: string;
  @Field(() => Decimal, {
    description: 'Aggregate estimated variance across indicator findings — NOT confirmed recovery (C5).',
  })
  totalEstimatedVarianceZar!: string;
}

@ObjectType('RevenueReconciliationCategoryCount')
export class RevenueReconciliationCategoryCountType {
  @Field() category!: string;
  @Field(() => Int) count!: number;
}

@ObjectType('RevenueReconciliationReport')
export class RevenueReconciliationReportType {
  @Field() periodCode!: string;
  @Field(() => RevenueReconciliationTotalsType) totals!: RevenueReconciliationTotalsType;
  @Field(() => [RevenueReconciliationCategoryCountType])
  categoryCounts!: RevenueReconciliationCategoryCountType[];
  @Field(() => [RevenueDiscrepancyFindingType]) findings!: RevenueDiscrepancyFindingType[];
  @Field(() => Int) totalFindings!: number;
  @Field(() => Boolean) isReadOnlyIndicatorOnly!: boolean;
  @Field() methodologyNote!: string;
}

@ObjectType('RevenueSyntheticTransactionsImportResult')
export class RevenueSyntheticTransactionsImportResultType {
  @Field() metroCode!: string;
  @Field() lineageBatchId!: string;
  @Field(() => Int) billingPeriodsImported!: number;
  @Field(() => Int) meterReadingsImported!: number;
  @Field(() => Int) consumptionRecordsImported!: number;
  @Field(() => Int) billingRecordsImported!: number;
  @Field(() => Int) paymentsImported!: number;
  @Field(() => Int) paymentAllocationsImported!: number;
  @Field(() => Int) vendingTransactionsImported!: number;
  @Field(() => Boolean) isSynthetic!: boolean;
}

@ObjectType('RevenueReconciliationTriggerResult')
export class RevenueReconciliationTriggerResultType {
  @Field() periodCode!: string;
  @Field(() => ID) outboxEventId!: string;
  @Field() correlationId!: string;
  @Field(() => Boolean) queuedForBackgroundAudit!: boolean;
  @Field(() => RevenueReconciliationReportType) report!: RevenueReconciliationReportType;
}

// ---------------------------------------------------------------------------
// ArgsTypes & InputTypes (every field decorated for NestJS ValidationPipe)
// ---------------------------------------------------------------------------

@ArgsType()
export class RevenueMeterReadingsArgs extends PageArgs {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(PERIOD_CODE_RE)
  periodCode?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  meterNumber?: string | null;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  estimatedOnly = false;
}

@ArgsType()
export class RevenueConsumptionRecordsArgs extends PageArgs {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(PERIOD_CODE_RE)
  periodCode?: string | null;

  @Field(() => ConsumptionBasis, { nullable: true })
  @IsOptional()
  @IsEnum(ConsumptionBasis)
  basis?: ConsumptionBasis | null;
}

@ArgsType()
export class RevenueBillingRecordsArgs extends PageArgs {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(PERIOD_CODE_RE)
  periodCode?: string | null;

  @Field(() => UtilityServiceType, { nullable: true })
  @IsOptional()
  @IsEnum(UtilityServiceType)
  serviceType?: UtilityServiceType | null;

  @Field(() => BillingChargeType, { nullable: true })
  @IsOptional()
  @IsEnum(BillingChargeType)
  chargeType?: BillingChargeType | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  search?: string | null;
}

@ArgsType()
export class RevenuePaymentsArgs extends PageArgs {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(PERIOD_CODE_RE)
  periodCode?: string | null;

  @Field(() => PaymentAllocationStatus, { nullable: true })
  @IsOptional()
  @IsEnum(PaymentAllocationStatus)
  allocationStatus?: PaymentAllocationStatus | null;

  @Field(() => PaymentChannel, { nullable: true })
  @IsOptional()
  @IsEnum(PaymentChannel)
  channel?: PaymentChannel | null;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  unallocatedOnly = false;
}

@ArgsType()
export class RevenueVendingTransactionsArgs extends PageArgs {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(PERIOD_CODE_RE)
  periodCode?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  meterNumber?: string | null;
}

@ArgsType()
export class RevenueReconciliationArgs {
  @Field()
  @IsString()
  @Matches(PERIOD_CODE_RE)
  periodCode!: string;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(36)
  prolongedEstimateThreshold?: number | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(DECIMAL_MONEY_RE)
  tariffVarianceToleranceZar?: string | null;
}

@InputType()
export class TriggerRevenueReconciliationInput {
  @Field()
  @IsString()
  @Matches(PERIOD_CODE_RE)
  periodCode!: string;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(36)
  prolongedEstimateThreshold?: number | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(DECIMAL_MONEY_RE)
  tariffVarianceToleranceZar?: string | null;
}

@InputType()
export class ImportSyntheticRevenueTransactionsInput {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(12)
  metroCode?: string | null;
}
