import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import type { AuthenticatedPrincipal } from '@m360/auth';
import type { AppAbility } from '@m360/permissions';

import { connectionComplexity, type Connection } from '../../common/graphql/pagination.js';
import {
  CheckPolicies,
  CorrelationId,
  CurrentAbility,
  IdempotencyKeyHeader,
} from '../authorisation/policies.decorator.js';
import { CurrentPrincipal, CurrentTenant, RequireTenant } from '../identity/decorators.js';
import { RequireFeature, RequireModule } from '../tenancy/entitlement.decorator.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import { RevenueReconciliationService } from './revenue-reconciliation.service.js';
import {
  ImportSyntheticRevenueTransactionsInput,
  RevenueBillingPeriodSummaryType,
  RevenueBillingRecordConnection,
  RevenueBillingRecordsArgs,
  RevenueBillingRecordType,
  RevenueConsumptionRecordConnection,
  RevenueConsumptionRecordsArgs,
  RevenueConsumptionRecordType,
  RevenueMeterReadingConnection,
  RevenueMeterReadingsArgs,
  RevenueMeterReadingType,
  RevenuePaymentConnection,
  RevenuePaymentsArgs,
  RevenuePaymentType,
  RevenueReconciliationArgs,
  RevenueReconciliationReportType,
  RevenueReconciliationTriggerResultType,
  RevenueSyntheticTransactionsImportResultType,
  RevenueVendingTransactionConnection,
  RevenueVendingTransactionsArgs,
  RevenueVendingTransactionType,
  TriggerRevenueReconciliationInput,
} from './revenue-sprint2.types.js';

/**
 * Thin GraphQL presentation resolver for Phase 4A — M360 Revenue Assurance (Sprint 2:
 * billing periods, meter readings, consumption, billing records, payments, prepaid vending,
 * and deterministic Decimal.js revenue reconciliation).
 */
@RequireTenant()
@RequireModule('revenue')
@Resolver()
export class RevenueSprint2Resolver {
  constructor(private readonly reconciliation: RevenueReconciliationService) {}

  @RequireFeature('revenue.billing_reconciliation')
  @CheckPolicies((ability) => ability.can('read', 'CustomerAccount'))
  @Query(() => [RevenueBillingPeriodSummaryType], {
    description: 'Lists municipal billing periods with transactional record counts.',
  })
  revenueBillingPeriods(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
  ): Promise<RevenueBillingPeriodSummaryType[]> {
    return this.reconciliation.listBillingPeriods(tenant, ability);
  }

  @RequireFeature('revenue.meter_gap_detection')
  @CheckPolicies((ability) => ability.can('read', 'Meter'))
  @Query(() => RevenueMeterReadingConnection, {
    description:
      'Lists water and electricity meter readings (actual, estimated, AMI; bounded cursor connection).',
    complexity: connectionComplexity,
  })
  revenueMeterReadings(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: RevenueMeterReadingsArgs,
  ): Promise<Connection<RevenueMeterReadingType>> {
    return this.reconciliation.listMeterReadings(tenant, ability, args);
  }

  @RequireFeature('revenue.meter_gap_detection')
  @CheckPolicies((ability) => ability.can('read', 'Meter'))
  @Query(() => RevenueConsumptionRecordConnection, {
    description: 'Lists derived utility consumption records for municipal billing periods.',
    complexity: connectionComplexity,
  })
  revenueConsumptionRecords(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: RevenueConsumptionRecordsArgs,
  ): Promise<Connection<RevenueConsumptionRecordType>> {
    return this.reconciliation.listConsumptionRecords(tenant, ability, args);
  }

  @RequireFeature('revenue.billing_reconciliation')
  @CheckPolicies((ability) => ability.can('read', 'CustomerAccount'))
  @Query(() => RevenueBillingRecordConnection, {
    description: 'Lists municipal billing records with exact ZAR amounts and tariff references.',
    complexity: connectionComplexity,
  })
  revenueBillingRecords(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: RevenueBillingRecordsArgs,
  ): Promise<Connection<RevenueBillingRecordType>> {
    return this.reconciliation.listBillingRecords(tenant, ability, args);
  }

  @RequireFeature('revenue.billing_reconciliation')
  @CheckPolicies((ability) => ability.can('read', 'CustomerAccount'))
  @Query(() => RevenuePaymentConnection, {
    description:
      'Lists municipal customer payments and billing allocations (including unallocated suspense items).',
    complexity: connectionComplexity,
  })
  revenuePayments(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: RevenuePaymentsArgs,
  ): Promise<Connection<RevenuePaymentType>> {
    return this.reconciliation.listPayments(tenant, ability, args);
  }

  @RequireFeature('revenue.meter_gap_detection')
  @CheckPolicies((ability) => ability.can('read', 'Meter'))
  @Query(() => RevenueVendingTransactionConnection, {
    description: 'Lists STS prepaid electricity/water vending transactions with free basic units.',
    complexity: connectionComplexity,
  })
  revenueVendingTransactions(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: RevenueVendingTransactionsArgs,
  ): Promise<Connection<RevenueVendingTransactionType>> {
    return this.reconciliation.listVendingTransactions(tenant, ability, args);
  }

  @RequireFeature('revenue.billing_reconciliation')
  @CheckPolicies((ability) => ability.can('read', 'CustomerAccount'))
  @Query(() => RevenueReconciliationReportType, {
    description:
      'Evaluates read-only Decimal.js billing, metering, tariff, payment, and vending reconciliation for a billing period.',
  })
  revenueReconciliationSummary(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: RevenueReconciliationArgs,
  ): Promise<RevenueReconciliationReportType> {
    return this.reconciliation.getReconciliationSummary(tenant, ability, args);
  }

  @RequireFeature('revenue.billing_reconciliation')
  @CheckPolicies((ability) => ability.can('manage', 'CustomerAccount'))
  @Mutation(() => RevenueSyntheticTransactionsImportResultType, {
    description:
      'Idempotently imports clearly labelled synthetic Sprint 2 transactional billing/metering/payment/vending datasets (demo tenants only; AGENTS.md C7).',
  })
  importSyntheticRevenueTransactions(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input', { nullable: true }) input?: ImportSyntheticRevenueTransactionsInput,
    @CorrelationId() correlationId?: string,
  ): Promise<RevenueSyntheticTransactionsImportResultType> {
    return this.reconciliation.importSyntheticTransactions(
      tenant,
      principal,
      ability,
      input ?? new ImportSyntheticRevenueTransactionsInput(),
      correlationId,
    );
  }

  @RequireFeature('revenue.billing_reconciliation')
  @CheckPolicies((ability) => ability.can('manage', 'CustomerAccount'))
  @Mutation(() => RevenueReconciliationTriggerResultType, {
    description:
      'Triggers a deterministic revenue period reconciliation, publishes a transactional outbox job for background audit, and returns review indicators.',
  })
  triggerRevenueReconciliation(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: TriggerRevenueReconciliationInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<RevenueReconciliationTriggerResultType> {
    return this.reconciliation.triggerReconciliation(
      tenant,
      principal,
      ability,
      input,
      idempotencyKey,
      correlationId,
    );
  }
}
