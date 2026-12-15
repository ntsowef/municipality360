import { Args, ID, Mutation, Query, Resolver } from '@nestjs/graphql';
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
import { RevenueService } from './revenue.service.js';
import {
  CalculateRevenueTariffQuoteInput,
  CreateRevenueTariffInput,
  ImportSyntheticRevenueBaselineInput,
  RevenueCustomerAccountConnection,
  RevenueCustomerAccountsArgs,
  RevenueCustomerAccountType,
  RevenueMeterConnection,
  RevenueMetersArgs,
  RevenueMeterType,
  RevenueOverviewType,
  RevenuePropertiesArgs,
  RevenuePropertyReferenceConnection,
  RevenuePropertyReferenceType,
  RevenueSyntheticImportResultType,
  RevenueTariffQuoteType,
  RevenueTariffsArgs,
  RevenueTariffType,
  UpsertRevenueCustomerAccountInput,
  UpsertRevenueMeterInput,
  UpsertRevenuePropertyInput,
} from './revenue.types.js';

/**
 * Thin GraphQL presentation resolver for Phase 4A — M360 Revenue Assurance (Sprint 1).
 * Every operation requires an active tenant, an active `revenue` product licence + granular feature
 * entitlement, and CASL `@CheckPolicies(...)` authorisation (ADR-0021, ADR-0024).
 */
@RequireTenant()
@RequireModule('revenue')
@Resolver()
export class RevenueResolver {
  constructor(private readonly revenue: RevenueService) {}

  @RequireFeature('revenue.billing_reconciliation')
  @CheckPolicies((ability) => ability.can('read', 'CustomerAccount'))
  @Query(() => RevenueOverviewType, {
    description: 'Returns M360 Revenue master data KPIs and unlinked account/meter hygiene counts.',
  })
  revenueOverview(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
  ): Promise<RevenueOverviewType> {
    return this.revenue.getOverview(tenant, ability);
  }

  @RequireFeature('revenue.billing_reconciliation')
  @CheckPolicies((ability) => ability.can('read', 'CustomerAccount'))
  @Query(() => RevenueCustomerAccountConnection, {
    description: 'Lists municipal customer accounts (POPIA-masked by default; bounded cursor connection).',
    complexity: connectionComplexity,
  })
  revenueCustomerAccounts(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args() args: RevenueCustomerAccountsArgs,
    @CorrelationId() correlationId?: string,
  ): Promise<Connection<RevenueCustomerAccountType>> {
    return this.revenue.listCustomerAccounts(tenant, principal, ability, args, correlationId);
  }

  @RequireFeature('revenue.billing_reconciliation')
  @CheckPolicies((ability) => ability.can('read', 'CustomerAccount'))
  @Query(() => RevenueCustomerAccountType, {
    nullable: true,
    description: 'Returns a single customer account with linked properties and meters.',
  })
  revenueCustomerAccount(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('id', { type: () => ID }) id: string,
    @Args('includeUnmasked', { type: () => Boolean, defaultValue: false }) includeUnmasked: boolean,
    @CorrelationId() correlationId?: string,
  ): Promise<RevenueCustomerAccountType | null> {
    return this.revenue.findCustomerAccountById(
      tenant,
      principal,
      ability,
      id,
      includeUnmasked,
      correlationId,
    );
  }

  @RequireFeature('revenue.billing_reconciliation')
  @CheckPolicies((ability) => ability.can('manage', 'CustomerAccount'))
  @Mutation(() => RevenueCustomerAccountType, {
    description: 'Creates or updates a canonical municipal customer account reference (idempotent).',
  })
  upsertRevenueCustomerAccount(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: UpsertRevenueCustomerAccountInput,
    @IdempotencyKeyHeader() idempotencyKey?: string,
    @CorrelationId() correlationId?: string,
  ): Promise<RevenueCustomerAccountType> {
    return this.revenue.upsertCustomerAccount(
      tenant,
      principal,
      ability,
      input,
      idempotencyKey,
      correlationId,
    );
  }

  @RequireFeature('revenue.billing_reconciliation')
  @CheckPolicies((ability) => ability.can('read', 'PropertyReference'))
  @Query(() => RevenuePropertyReferenceConnection, {
    description: 'Lists municipal property / valuation roll references (bounded cursor connection).',
    complexity: connectionComplexity,
  })
  revenueProperties(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: RevenuePropertiesArgs,
  ): Promise<Connection<RevenuePropertyReferenceType>> {
    return this.revenue.listProperties(tenant, ability, args);
  }

  @RequireFeature('revenue.billing_reconciliation')
  @CheckPolicies((ability) => ability.can('manage', 'PropertyReference'))
  @Mutation(() => RevenuePropertyReferenceType, {
    description: 'Creates or updates a canonical municipal property reference.',
  })
  upsertRevenueProperty(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: UpsertRevenuePropertyInput,
    @CorrelationId() correlationId?: string,
  ): Promise<RevenuePropertyReferenceType> {
    return this.revenue.upsertProperty(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('revenue.meter_gap_detection')
  @CheckPolicies((ability) => ability.can('read', 'Meter'))
  @Query(() => RevenueMeterConnection, {
    description: 'Lists municipal water and electricity meters with account, property, and tariff links.',
    complexity: connectionComplexity,
  })
  revenueMeters(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: RevenueMetersArgs,
  ): Promise<Connection<RevenueMeterType>> {
    return this.revenue.listMeters(tenant, ability, args);
  }

  @RequireFeature('revenue.meter_gap_detection')
  @CheckPolicies((ability) => ability.can('manage', 'Meter'))
  @Mutation(() => RevenueMeterType, {
    description: 'Creates or updates a canonical utility meter reference.',
  })
  upsertRevenueMeter(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: UpsertRevenueMeterInput,
    @CorrelationId() correlationId?: string,
  ): Promise<RevenueMeterType> {
    return this.revenue.upsertMeter(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('revenue.tariff_assurance')
  @CheckPolicies((ability) => ability.can('read', 'Tariff'))
  @Query(() => [RevenueTariffType], {
    description: 'Lists versioned effective-dated municipal tariff schedules and their ordered components.',
  })
  revenueTariffs(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: RevenueTariffsArgs,
  ): Promise<RevenueTariffType[]> {
    return this.revenue.listTariffs(tenant, ability, args);
  }

  @RequireFeature('revenue.tariff_assurance')
  @CheckPolicies((ability) => ability.can('create', 'Tariff'))
  @Mutation(() => RevenueTariffType, {
    description:
      'Creates a municipal tariff or adds a non-overlapping effective-dated tariff schedule version.',
  })
  createRevenueTariff(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: CreateRevenueTariffInput,
    @CorrelationId() correlationId?: string,
  ): Promise<RevenueTariffType> {
    return this.revenue.createTariff(tenant, principal, ability, input, correlationId);
  }

  @RequireFeature('revenue.tariff_assurance')
  @CheckPolicies((ability) => ability.can('read', 'Tariff'))
  @Query(() => RevenueTariffQuoteType, {
    description:
      'Computes an exact Decimal.js South African Rand (ZAR) stepped/flat/demand tariff quote for a historical or current date.',
  })
  calculateRevenueTariffQuote(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args('input') input: CalculateRevenueTariffQuoteInput,
  ): Promise<RevenueTariffQuoteType> {
    return this.revenue.calculateTariffQuote(tenant, ability, input);
  }

  @RequireFeature('revenue.billing_reconciliation')
  @CheckPolicies((ability) => ability.can('manage', 'CustomerAccount'))
  @Mutation(() => RevenueSyntheticImportResultType, {
    description:
      'Imports and validates a deterministic synthetic account, property, meter, and historical tariff dataset into a demo tenant (blocked in production per AGENTS.md C7).',
  })
  importSyntheticRevenueBaseline(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input', { nullable: true }) input?: ImportSyntheticRevenueBaselineInput,
    @CorrelationId() correlationId?: string,
  ): Promise<RevenueSyntheticImportResultType> {
    return this.revenue.importSyntheticBaseline(
      tenant,
      principal,
      ability,
      input ?? { accountCount: 12, includeInvalidSamples: true },
      correlationId,
    );
  }
}
