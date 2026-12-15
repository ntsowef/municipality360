import { createHash } from 'node:crypto';

import type { Prisma as TenantPrisma } from '../generated/tenant-prisma/client.js';
import { IdempotencyStatus } from '../generated/tenant-prisma/enums.js';
import type { TenantTx } from '../tenant/tenant-context.js';
import { canonicalJson } from './audit.repository.js';

export const DEFAULT_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

export function computeRequestHash(operation: string, payload: unknown): string {
  return createHash('sha256')
    .update(`${operation}|${canonicalJson(payload)}`, 'utf8')
    .digest('hex');
}

export type IdempotencyDecision<T> =
  | { kind: 'proceed' }
  | { kind: 'replay'; response: T }
  | { kind: 'conflict'; reason: 'PAYLOAD_MISMATCH' | 'IN_PROGRESS' };

/**
 * Tenant-scoped `Idempotency-Key` repository (docs/REST_API.md §5, MSG-3).
 * Ensures duplicate retries replay the original response and mismatched payloads return CONFLICT.
 */
export class IdempotencyRepository {
  async begin<T>(
    tx: TenantTx,
    key: string,
    requestHash: string,
    ttlMs = DEFAULT_IDEMPOTENCY_TTL_MS,
  ): Promise<IdempotencyDecision<T>> {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttlMs);

    // Clear an expired key with the same identifier before reserving.
    await tx.db.idempotencyKey.deleteMany({
      where: {
        municipalityId: tx.tenantId,
        key,
        expiresAt: { lte: now },
      },
    });

    const inserted = await tx.db.$queryRaw<{ key: string }[]>`
      INSERT INTO tenant.idempotency_key (municipality_id, key, request_hash, status, expires_at)
      VALUES (${tx.tenantId}::uuid, ${key}, ${requestHash}, 'in_progress'::"tenant"."IdempotencyStatus", ${expiresAt})
      ON CONFLICT (municipality_id, key) DO NOTHING
      RETURNING key
    `;
    if (inserted.length === 1) {
      return { kind: 'proceed' };
    }

    const existing = await tx.db.idempotencyKey.findUnique({
      where: { municipalityId_key: { municipalityId: tx.tenantId, key } },
    });
    if (!existing) {
      return { kind: 'conflict', reason: 'IN_PROGRESS' };
    }
    if (existing.requestHash !== requestHash) {
      return { kind: 'conflict', reason: 'PAYLOAD_MISMATCH' };
    }
    if (existing.status === IdempotencyStatus.in_progress) {
      return { kind: 'conflict', reason: 'IN_PROGRESS' };
    }
    return { kind: 'replay', response: existing.response as T };
  }

  async complete(tx: TenantTx, key: string, response: unknown): Promise<void> {
    await tx.db.idempotencyKey.updateMany({
      where: {
        municipalityId: tx.tenantId,
        key,
      },
      data: {
        status: IdempotencyStatus.completed,
        response: response as TenantPrisma.InputJsonValue,
      },
    });
  }

  async release(tx: TenantTx, key: string): Promise<void> {
    await tx.db.idempotencyKey.deleteMany({
      where: {
        municipalityId: tx.tenantId,
        key,
        status: IdempotencyStatus.in_progress,
      },
    });
  }
}
