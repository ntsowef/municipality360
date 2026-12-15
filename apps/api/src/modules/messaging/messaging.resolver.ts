import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import type { AuthenticatedPrincipal } from '@m360/auth';
import type { AppAbility } from '@m360/permissions';

import { connectionComplexity, type Connection } from '../../common/graphql/pagination.js';
import { CheckPolicies, CorrelationId, CurrentAbility } from '../authorisation/policies.decorator.js';
import { CurrentPrincipal, CurrentTenant, RequireTenant } from '../identity/decorators.js';
import { RequireFeature, RequireModule } from '../tenancy/entitlement.decorator.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import { MessagingService } from './messaging.service.js';
import {
  DeadLetterJobConnection,
  DeadLetterJobType,
  DeadLetterListArgs,
  JobExecutionConnection,
  JobExecutionListArgs,
  JobExecutionRecordType,
  ReplayDeadLetterInput,
  ReplayDeadLetterResultType,
} from './messaging.types.js';

@RequireTenant()
@Resolver(() => DeadLetterJobType)
export class MessagingResolver {
  constructor(private readonly service: MessagingService) {}

  @RequireModule('connect')
  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('read', 'DeadLetter'))
  @Query(() => DeadLetterJobConnection, {
    description:
      'Failed (dead-letter) BullMQ jobs belonging to the active tenant (requires M360 Connect connector_health).',
    complexity: connectionComplexity,
  })
  deadLetterJobs(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: DeadLetterListArgs,
  ): Promise<Connection<DeadLetterJobType>> {
    return this.service.listDeadLetters(tenant, ability, args.queue, args.first);
  }

  @RequireModule('connect')
  @RequireFeature('connect.connector_health')
  @CheckPolicies((ability) => ability.can('replay', 'DeadLetter'))
  @Mutation(() => ReplayDeadLetterResultType, {
    description:
      'Replays a failed BullMQ job belonging to the active tenant (audited, integration_operator + M360 Connect).',
  })
  replayDeadLetterJob(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @Args('input', { type: () => ReplayDeadLetterInput }) input: ReplayDeadLetterInput,
  ): Promise<ReplayDeadLetterResultType> {
    return this.service.replayDeadLetter(tenant, principal, ability, input.queue, input.jobId, correlationId);
  }

  @CheckPolicies((ability) => ability.can('read', 'JobExecution'))
  @Query(() => JobExecutionConnection, {
    description: 'Execution history of tenant-scoped BullMQ background jobs.',
    complexity: connectionComplexity,
  })
  jobExecutions(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentAbility() ability: AppAbility,
    @Args() args: JobExecutionListArgs,
  ): Promise<Connection<JobExecutionRecordType>> {
    return this.service.listJobExecutions(tenant, ability, {
      queueName: args.queueName,
      status: args.status,
      first: args.first,
      after: args.after,
    });
  }
}
