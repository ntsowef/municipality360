import type { TenantTx } from '../tenant/tenant-context.js';

/**
 * Consumer inbox repository guaranteeing at-least-once BullMQ delivery yields an exactly-once
 * database side-effect (ADR-0017, MSG-2).
 */
export class InboxRepository {
  /**
   * Records `(municipality_id, consumer, event_id)` in `tenant.inbox` inside the current transaction.
   * If already processed, skips `work` and returns `{ processed: false }`.
   */
  async processOnce<T>(
    tx: TenantTx,
    consumer: string,
    eventId: string,
    work: (tx: TenantTx) => Promise<T>,
  ): Promise<{ processed: true; result: T } | { processed: false }> {
    const inserted = await tx.db.$queryRaw<{ event_id: string }[]>`
      INSERT INTO tenant.inbox (municipality_id, consumer, event_id)
      VALUES (${tx.tenantId}::uuid, ${consumer}, ${eventId}::uuid)
      ON CONFLICT (municipality_id, consumer, event_id) DO NOTHING
      RETURNING event_id::text AS event_id
    `;
    if (inserted.length === 0) {
      return { processed: false };
    }
    const result = await work(tx);
    return { processed: true, result };
  }
}
