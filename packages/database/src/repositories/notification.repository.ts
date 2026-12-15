import type {
  Notification,
  NotificationPreference,
  Prisma as TenantPrisma,
} from '../generated/tenant-prisma/client.js';
import { NotificationChannel, NotificationStatus } from '../generated/tenant-prisma/enums.js';
import type { TenantTx } from '../tenant/tenant-context.js';

export interface CreateNotificationData {
  recipientSubject: string;
  recipientEmailHash?: string | null;
  channel: NotificationChannel;
  category: string;
  title: string;
  body: string;
  correlationId: string;
  isSynthetic?: boolean;
}

export interface ListNotificationsOptions {
  recipientSubject: string;
  channel?: NotificationChannel | null;
  unreadOnly?: boolean;
  first: number;
  afterCreatedAt?: Date | null;
}

/**
 * Tenant-scoped repository for in-app and email notifications (`tenant.notification` & `notification_preference`).
 */
export class NotificationRepository {
  async create(tx: TenantTx, data: CreateNotificationData): Promise<Notification> {
    return tx.db.notification.create({
      data: {
        municipalityId: tx.tenantId,
        recipientSubject: data.recipientSubject,
        recipientEmailHash: data.recipientEmailHash ?? null,
        channel: data.channel,
        category: data.category,
        title: data.title,
        body: data.body,
        status:
          data.channel === NotificationChannel.in_app ? NotificationStatus.sent : NotificationStatus.pending,
        sentAt: data.channel === NotificationChannel.in_app ? new Date() : null,
        correlationId: data.correlationId,
        isSynthetic: data.isSynthetic ?? false,
      },
    });
  }

  async findById(tx: TenantTx, id: string): Promise<Notification | null> {
    return tx.db.notification.findFirst({ where: { id, municipalityId: tx.tenantId } });
  }

  async listForRecipient(
    tx: TenantTx,
    options: ListNotificationsOptions,
  ): Promise<{ items: Notification[]; hasNextPage: boolean }> {
    const andClauses: TenantPrisma.NotificationWhereInput[] = [
      { municipalityId: tx.tenantId },
      { recipientSubject: options.recipientSubject },
    ];
    if (options.channel) andClauses.push({ channel: options.channel });
    if (options.unreadOnly) andClauses.push({ readAt: null });
    if (options.afterCreatedAt) andClauses.push({ createdAt: { lt: options.afterCreatedAt } });

    const rows = await tx.db.notification.findMany({
      where: { AND: andClauses },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: options.first + 1,
    });
    const hasNextPage = rows.length > options.first;
    return { items: hasNextPage ? rows.slice(0, options.first) : rows, hasNextPage };
  }

  async countUnread(tx: TenantTx, recipientSubject: string): Promise<number> {
    return tx.db.notification.count({
      where: {
        municipalityId: tx.tenantId,
        recipientSubject,
        channel: NotificationChannel.in_app,
        readAt: null,
      },
    });
  }

  async markRead(tx: TenantTx, id: string, recipientSubject: string): Promise<Notification | null> {
    const existing = await tx.db.notification.findFirst({
      where: { id, municipalityId: tx.tenantId, recipientSubject },
    });
    if (!existing) return null;
    return tx.db.notification.update({
      where: { id: existing.id },
      data: { status: NotificationStatus.read, readAt: existing.readAt ?? new Date() },
    });
  }

  async markAllRead(tx: TenantTx, recipientSubject: string): Promise<number> {
    const now = new Date();
    const res = await tx.db.notification.updateMany({
      where: {
        municipalityId: tx.tenantId,
        recipientSubject,
        channel: NotificationChannel.in_app,
        readAt: null,
      },
      data: { status: NotificationStatus.read, readAt: now },
    });
    return res.count;
  }

  async markDelivered(tx: TenantTx, id: string): Promise<void> {
    await tx.db.notification.updateMany({
      where: { id, municipalityId: tx.tenantId },
      data: { status: NotificationStatus.sent, sentAt: new Date(), failureReason: null },
    });
  }

  async markFailed(tx: TenantTx, id: string, reason: string): Promise<void> {
    await tx.db.notification.updateMany({
      where: { id, municipalityId: tx.tenantId },
      data: { status: NotificationStatus.failed, failureReason: reason.slice(0, 500) },
    });
  }

  async listPreferences(tx: TenantTx, userSubject: string): Promise<NotificationPreference[]> {
    return tx.db.notificationPreference.findMany({
      where: { municipalityId: tx.tenantId, userSubject },
      orderBy: { category: 'asc' },
    });
  }

  async upsertPreference(
    tx: TenantTx,
    input: { userSubject: string; category: string; inAppEnabled: boolean; emailEnabled: boolean },
  ): Promise<NotificationPreference> {
    return tx.db.notificationPreference.upsert({
      where: {
        municipalityId_userSubject_category: {
          municipalityId: tx.tenantId,
          userSubject: input.userSubject,
          category: input.category,
        },
      },
      create: {
        municipalityId: tx.tenantId,
        userSubject: input.userSubject,
        category: input.category,
        inAppEnabled: input.inAppEnabled,
        emailEnabled: input.emailEnabled,
      },
      update: {
        inAppEnabled: input.inAppEnabled,
        emailEnabled: input.emailEnabled,
      },
    });
  }
}
