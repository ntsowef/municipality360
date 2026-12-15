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
import { ConnectControlTowerService } from './connect-control-tower.service.js';
import {
  ConnectReportConnection,
  ConnectReportJobType,
  ConnectReportsArgs,
  IntegrationControlTowerDashboardType,
  IntegrationControlTowerFilterInput,
  RequestConnectReportInput,
} from './connect-sprint6.types.js';

/**
 * Thin GraphQL presentation resolver for M360 Connect Phase 3 Sprint 6:
 * Integration Control Tower executive KPI dashboard (§25) and Operational Assurance Reports.
 * Strictly delegates to `ConnectControlTowerService` (zero repository/Prisma imports).
 */
@RequireTenant()
@RequireModule('connect')
@Resolver()
export class ConnectSprint6Resolver {
  constructor(private readonly controlTower: ConnectControlTowerService) {}

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('read', 'IntegrationHealth'))
  @Query(() => IntegrationControlTowerDashboardType, {
    description:
      'Returns the unified Phase 3 §25 Integration Control Tower KPI dashboard with documented calculation methodology and synthetic/live data distinction.',
  })
  integrationControlTower(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args('filter', { type: () => IntegrationControlTowerFilterInput, nullable: true })
    filter?: IntegrationControlTowerFilterInput | null,
  ): Promise<IntegrationControlTowerDashboardType> {
    return this.controlTower.getControlTowerDashboard(tenant, ability, filter);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('read', 'IntegrationHealth'))
  @Query(() => ConnectReportConnection, {
    description: 'Lists asynchronous M360 Connect operational assurance CSV/XLSX report jobs.',
    complexity: connectionComplexity,
  })
  connectReports(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args() args: ConnectReportsArgs,
  ): Promise<Connection<ConnectReportJobType>> {
    return this.controlTower.listConnectReports(tenant, principal, ability, args);
  }

  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('read', 'IntegrationHealth'))
  @Mutation(() => ConnectReportJobType, {
    description:
      'Queues an asynchronous OWASP-safe attributed CSV or multi-sheet XLSX operational assurance report for M360 Connect.',
  })
  requestConnectReport(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @IdempotencyKeyHeader() idempotencyKey: string | undefined,
    @Args('input', { type: () => RequestConnectReportInput }) input: RequestConnectReportInput,
  ): Promise<ConnectReportJobType> {
    return this.controlTower.requestConnectReport(
      tenant,
      principal,
      ability,
      input,
      correlationId,
      idempotencyKey,
    );
  }
}
