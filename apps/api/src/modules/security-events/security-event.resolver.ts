import { Args, Query, Resolver } from '@nestjs/graphql';
import type { AppAbility } from '@m360/permissions';

import { connectionComplexity, type Connection } from '../../common/graphql/pagination.js';
import { CheckPolicies, CurrentAbility } from '../authorisation/policies.decorator.js';
import { CurrentTenant, RequireTenant } from '../identity/decorators.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import { SecurityEventService } from './security-event.service.js';
import { SecurityEventConnection, SecurityEventListArgs, SecurityEventType } from './security-event.types.js';

@RequireTenant()
@Resolver(() => SecurityEventType)
export class SecurityEventResolver {
  constructor(private readonly service: SecurityEventService) {}

  @CheckPolicies((ability) => ability.can('read', 'SecurityEvent'))
  @Query(() => SecurityEventConnection, {
    description:
      'Append-only dedicated tenant security event log (RBAC/entitlement denials, unmasking, privilege changes).',
    complexity: connectionComplexity,
  })
  securityEvents(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: SecurityEventListArgs,
  ): Promise<Connection<SecurityEventType>> {
    return this.service.list(tenant, ability, {
      category: args.category,
      severity: args.severity,
      outcome: args.outcome,
      first: args.first,
      after: args.after,
    });
  }
}
