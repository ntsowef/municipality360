import { createHash } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import type { AuthenticatedPrincipal } from '@m360/auth';
import {
  AuditRepository,
  computeRequestHash,
  IdempotencyRepository,
  NotificationChannel,
  NotificationRepository,
  OutboxRepository,
  type Notification,
} from '@m360/database';
import type { AppAbility } from '@m360/permissions';

import { M360ErrorCode, m360Error } from '../../common/graphql/error-codes.js';
import { decodeCursor, encodeCursor, type Connection } from '../../common/graphql/pagination.js';
import { TenantContextService } from '../tenancy/tenant-context.service.js';
import type { ResolvedTenantContext } from '../tenancy/tenancy.types.js';
import type {
  NotificationPreferenceType,
  NotificationType,
  SendNotificationInput,
  UpdateNotificationPreferenceInput,
} from './notification.types.js';

function toGraphqlNotification(row: Notification): NotificationType {
  return {
    id: row.id,
    recipientSubject: row.recipientSubject,
    channel: row.channel,
    category: row.category,
    title: row.title,
    body: row.body,
    status: row.status,
    readAt: row.readAt,
    sentAt: row.sentAt,
    failureReason: row.failureReason,
    correlationId: row.correlationId,
    createdAt: row.createdAt,
  };
}

/**
 * Tenant-scoped notification management service (in-app + email via transactional outbox -> worker adapter).
 * Never stores raw email addresses in audit logs or telemetry.
 */
@Injectable()
export class NotificationService {
  private readonly repo = new NotificationRepository();
  private readonly auditRepo = new AuditRepository();
  private readonly outboxRepo = new OutboxRepository();
  private readonly idempotencyRepo = new IdempotencyRepository();

  constructor(private readonly tenancy: TenantContextService) {}

  async listForCurrentUser(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    options: {
      channel?: NotificationChannel | null;
      unreadOnly: boolean;
      first: number;
      after?: string | null;
    },
  ): Promise<Connection<NotificationType>> {
    if (!ability.can('read', 'Notification')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to read notifications.');
    }

    let afterCreatedAt: Date | null = null;
    if (options.after) {
      const decoded = decodeCursor(options.after);
      const parsed = decoded ? new Date(decoded) : null;
      if (!parsed || Number.isNaN(parsed.getTime())) {
        throw m360Error(M360ErrorCode.BadUserInput, 'Invalid pagination cursor.');
      }
      afterCreatedAt = parsed;
    }

    const { items, hasNextPage } = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listForRecipient(tx, {
        recipientSubject: principal.subject,
        channel: options.channel ?? null,
        unreadOnly: options.unreadOnly,
        first: options.first,
        afterCreatedAt,
      }),
    );

    const edges = items.map((n) => ({
      cursor: encodeCursor(n.createdAt.toISOString()),
      node: toGraphqlNotification(n),
    }));
    return {
      edges,
      pageInfo: { hasNextPage, endCursor: edges[edges.length - 1]?.cursor ?? null },
    };
  }

  async countUnread(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
  ): Promise<number> {
    if (!ability.can('read', 'Notification')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to read notifications.');
    }
    return this.tenancy.runInTenant(tenant, (tx) => this.repo.countUnread(tx, principal.subject));
  }

  async send(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: SendNotificationInput,
    correlationId: string,
    idempotencyKey?: string,
  ): Promise<NotificationType> {
    if (!ability.can('create', 'Notification')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to send notifications.');
    }
    if (input.channel === NotificationChannel.email && !input.recipientEmail) {
      throw m360Error(
        M360ErrorCode.BadUserInput,
        'recipientEmail is required for email channel notifications.',
      );
    }

    const emailHash = input.recipientEmail
      ? createHash('sha256').update(input.recipientEmail.trim().toLowerCase()).digest('hex')
      : null;

    const requestHash = idempotencyKey
      ? computeRequestHash('sendNotification', {
          recipientSubject: input.recipientSubject,
          channel: input.channel,
          category: input.category,
          title: input.title,
          body: input.body,
        })
      : undefined;

    return this.tenancy.runInTenant(tenant, async (tx) => {
      if (idempotencyKey && requestHash) {
        const decision = await this.idempotencyRepo.begin<NotificationType>(tx, idempotencyKey, requestHash);
        if (decision.kind === 'replay') return decision.response;
        if (decision.kind === 'conflict') {
          throw m360Error(M360ErrorCode.Conflict, 'Idempotency-Key conflict on sendNotification.');
        }
      }

      const created = await this.repo.create(tx, {
        recipientSubject: input.recipientSubject.trim(),
        recipientEmailHash: emailHash,
        channel: input.channel,
        category: input.category.trim(),
        title: input.title.trim(),
        body: input.body.trim(),
        correlationId,
        isSynthetic: tenant.isDemo,
      });

      await this.auditRepo.append(tx, {
        actor: principal.subject,
        action: 'notification.send',
        objectType: 'Notification',
        objectId: created.id,
        diff: {
          recipientSubject: created.recipientSubject,
          channel: created.channel,
          category: created.category,
        },
        correlationId,
      });

      if (created.channel === NotificationChannel.email && input.recipientEmail) {
        await this.outboxRepo.publish(tx, {
          topic: 'notification.dispatch',
          payload: {
            notificationId: created.id,
            channel: created.channel,
            category: created.category,
            title: created.title,
            body: created.body,
            recipientEmail: input.recipientEmail.trim(),
          },
          correlationId,
        });
      }

      const dto = toGraphqlNotification(created);
      if (idempotencyKey) {
        await this.idempotencyRepo.complete(tx, idempotencyKey, dto);
      }
      return dto;
    });
  }

  async markRead(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    id: string,
  ): Promise<NotificationType> {
    if (!ability.can('read', 'Notification')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to update notifications.');
    }
    const updated = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.markRead(tx, id, principal.subject),
    );
    if (!updated) {
      throw m360Error(M360ErrorCode.NotFound, 'Notification not found.');
    }
    return toGraphqlNotification(updated);
  }

  async markAllRead(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
  ): Promise<number> {
    if (!ability.can('read', 'Notification')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to update notifications.');
    }
    return this.tenancy.runInTenant(tenant, (tx) => this.repo.markAllRead(tx, principal.subject));
  }

  async listPreferences(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
  ): Promise<NotificationPreferenceType[]> {
    if (!ability.can('read', 'Notification')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to view notification preferences.');
    }
    const rows = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.listPreferences(tx, principal.subject),
    );
    return rows.map((r) => ({
      id: r.id,
      category: r.category,
      inAppEnabled: r.inAppEnabled,
      emailEnabled: r.emailEnabled,
    }));
  }

  async updatePreference(
    tenant: ResolvedTenantContext,
    principal: AuthenticatedPrincipal,
    ability: AppAbility,
    input: UpdateNotificationPreferenceInput,
  ): Promise<NotificationPreferenceType> {
    if (!ability.can('read', 'Notification')) {
      throw m360Error(M360ErrorCode.Forbidden, 'You are not authorised to update notification preferences.');
    }
    const saved = await this.tenancy.runInTenant(tenant, (tx) =>
      this.repo.upsertPreference(tx, {
        userSubject: principal.subject,
        category: input.category.trim(),
        inAppEnabled: input.inAppEnabled,
        emailEnabled: input.emailEnabled,
      }),
    );
    return {
      id: saved.id,
      category: saved.category,
      inAppEnabled: saved.inAppEnabled,
      emailEnabled: saved.emailEnabled,
    };
  }
}
