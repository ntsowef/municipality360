import { Args, Query, Resolver } from '@nestjs/graphql';
import type { AppAbility } from '@m360/permissions';

import { connectionComplexity, type Connection } from '../../common/graphql/pagination.js';
import { CheckPolicies, CurrentAbility } from '../authorisation/policies.decorator.js';
import { CurrentTenant, RequireTenant } from '../identity/decorators.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import { AuditService } from './audit.service.js';
import {
  AuditChainStatusType,
  AuditEventConnection,
  AuditEventListArgs,
  AuditEventType,
} from './audit.types.js';

@RequireTenant()
@Resolver(() => AuditEventType)
export class AuditResolver {
  constructor(private readonly service: AuditService) {}

  @CheckPolicies((ability) => ability.can('read', 'AuditEvent'))
  @Query(() => AuditEventConnection, {
    description: 'Append-only, hash-chained audit trail for the active tenant (newest first).',
    complexity: connectionComplexity,
  })
  auditEvents(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: AuditEventListArgs,
  ): Promise<Connection<AuditEventType>> {
    return this.service.list(tenant, ability, args.first, args.after, args.filter);
  }

  @CheckPolicies((ability) => ability.can('read', 'AuditEvent'))
  @Query(() => AuditChainStatusType, {
    description: 'Verifies the cryptographic SHA-256 hash chain for the active tenant audit trail.',
  })
  verifyAuditChain(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
  ): Promise<AuditChainStatusType> {
    return this.service.verifyChain(tenant, ability);
  }
}
