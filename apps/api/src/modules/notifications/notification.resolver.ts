import { Args, ID, Int, Mutation, Query, Resolver } from '@nestjs/graphql';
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
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import { NotificationService } from './notification.service.js';
import {
  NotificationConnection,
  NotificationListArgs,
  NotificationPreferenceType,
  NotificationType,
  SendNotificationInput,
  UpdateNotificationPreferenceInput,
} from './notification.types.js';

@RequireTenant()
@Resolver(() => NotificationType)
export class NotificationResolver {
  constructor(private readonly service: NotificationService) {}

  @CheckPolicies((ability) => ability.can('read', 'Notification'))
  @Query(() => NotificationConnection, {
    description: 'In-app and email notifications belonging to the authenticated caller in the active tenant.',
    complexity: connectionComplexity,
  })
  notifications(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args() args: NotificationListArgs,
  ): Promise<Connection<NotificationType>> {
    return this.service.listForCurrentUser(tenant, principal, ability, {
      channel: args.channel,
      unreadOnly: args.unreadOnly,
      first: args.first,
      after: args.after,
    });
  }

  @CheckPolicies((ability) => ability.can('read', 'Notification'))
  @Query(() => Int, {
    description: 'Count of unread in-app notifications for the authenticated caller in the active tenant.',
  })
  unreadNotificationCount(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
  ): Promise<number> {
    return this.service.countUnread(tenant, principal, ability);
  }

  @CheckPolicies((ability) => ability.can('read', 'Notification'))
  @Query(() => [NotificationPreferenceType], {
    description: 'Notification channel preferences for the authenticated caller in the active tenant.',
  })
  notificationPreferences(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
  ): Promise<NotificationPreferenceType[]> {
    return this.service.listPreferences(tenant, principal, ability);
  }

  @CheckPolicies((ability) => ability.can('create', 'Notification'))
  @Mutation(() => NotificationType, {
    description:
      'Creates an in-app notification or enqueues an email notification via the transactional outbox.',
  })
  sendNotification(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @CorrelationId() correlationId: string,
    @IdempotencyKeyHeader() idempotencyKey: string | undefined,
    @Args('input', { type: () => SendNotificationInput }) input: SendNotificationInput,
  ): Promise<NotificationType> {
    return this.service.send(tenant, principal, ability, input, correlationId, idempotencyKey);
  }

  @CheckPolicies((ability) => ability.can('read', 'Notification'))
  @Mutation(() => NotificationType, {
    description: 'Marks a single in-app notification belonging to the caller as read.',
  })
  markNotificationRead(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('id', { type: () => ID }) id: string,
  ): Promise<NotificationType> {
    return this.service.markRead(tenant, principal, ability, id);
  }

  @CheckPolicies((ability) => ability.can('read', 'Notification'))
  @Mutation(() => Int, {
    description: 'Marks all unread in-app notifications belonging to the caller as read.',
  })
  markAllNotificationsRead(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
  ): Promise<number> {
    return this.service.markAllRead(tenant, principal, ability);
  }

  @CheckPolicies((ability) => ability.can('read', 'Notification'))
  @Mutation(() => NotificationPreferenceType, {
    description: 'Updates in-app and email channel preferences for a notification category.',
  })
  updateNotificationPreference(
    @CurrentTenant() tenant: ResolvedTenantContext,
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @CurrentAbility() ability: AppAbility,
    @Args('input', { type: () => UpdateNotificationPreferenceInput })
    input: UpdateNotificationPreferenceInput,
  ): Promise<NotificationPreferenceType> {
    return this.service.updatePreference(tenant, principal, ability, input);
  }
}
