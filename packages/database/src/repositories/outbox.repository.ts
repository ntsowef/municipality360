import type { OutboxEvent, Prisma as TenantPrisma } from '../generated/tenant-prisma/client.js';
import type { TenantTx } from '../tenant/tenant-context.js';

export interface PublishOutboxEventInput {
  topic: string;
  payload: Record<string, unknown>;
  correlationId: string;
}

export interface ClaimedOutboxEvent {
  id: string;
  municipalityId: string;
  topic: string;
  payload: unknown;
  correlationId: string;
  createdAt: Date;
  attempts: number;
}

/**
 * Transactional outbox repository (ADR-0017, MSG-1).
 * Events are written inside the same `withTenant` transaction as the domain change and relayed asynchronously.
 */
export class OutboxRepository {
  async publish(tx: TenantTx, input: PublishOutboxEventInput): Promise<OutboxEvent> {
    return tx.db.outboxEvent.create({
      data: {
        municipalityId: tx.tenantId,
        topic: input.topic,
        payload: input.payload as TenantPrisma.InputJsonValue,
        correlationId: input.correlationId,
      },
    });
  }

  /**
   * Claims unpublished outbox rows using `FOR UPDATE SKIP LOCKED` inside the active tenant transaction.
   * Must be called inside `withTenant` and followed by `markPublished` / `markFailed` before commit.
   */
  async claimPendingBatch(tx: TenantTx, limit = 50, maxAttempts = 10): Promise<ClaimedOutboxEvent[]> {
    const rows = await tx.db.$queryRaw<
      {
        id: string;
        municipality_id: string;
        topic: string;
        payload: unknown;
        correlation_id: string;
        created_at: Date;
        attempts: number;
      }[]
    >`
      SELECT id::text AS id,
             municipality_id::text AS municipality_id,
             topic,
             payload,
             correlation_id,
             created_at,
             attempts
        FROM tenant.outbox_event
       WHERE municipality_id = ${tx.tenantId}::uuid
         AND published_at IS NULL
         AND attempts < ${maxAttempts}
       ORDER BY created_at ASC
       LIMIT ${limit}
       FOR UPDATE SKIP LOCKED
    `;
    return rows.map((r) => ({
      id: r.id,
      municipalityId: r.municipality_id,
      topic: r.topic,
      payload: r.payload,
      correlationId: r.correlation_id,
      createdAt: r.created_at,
      attempts: r.attempts,
    }));
  }

  async markPublished(tx: TenantTx, eventIds: readonly string[]): Promise<number> {
    if (eventIds.length === 0) return 0;
    const res = await tx.db.outboxEvent.updateMany({
      where: {
        municipalityId: tx.tenantId,
        id: { in: [...eventIds] },
      },
      data: {
        publishedAt: new Date(),
        attempts: { increment: 1 },
        lastError: null,
      },
    });
    return res.count;
  }

  async markFailed(tx: TenantTx, eventId: string, errorMessage: string): Promise<void> {
    await tx.db.outboxEvent.updateMany({
      where: {
        municipalityId: tx.tenantId,
        id: eventId,
      },
      data: {
        attempts: { increment: 1 },
        lastError: errorMessage.slice(0, 2000),
      },
    });
  }
}
