import { createHash } from 'node:crypto';

import type { AuditEvent, Prisma as TenantPrisma } from '../generated/tenant-prisma/client.js';
import type { TenantTx } from '../tenant/tenant-context.js';

export const GENESIS_AUDIT_HASH = '0'.repeat(64);

/**
 * Deterministic JSON serialiser (keys sorted lexicographically at every depth) so hashes remain
 * identical before and after a PostgreSQL `JSONB` round-trip.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'boolean' || typeof value === 'number') return JSON.stringify(value);
  if (typeof value === 'string') return JSON.stringify(value);
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record)
      .filter((k) => record[k] !== undefined)
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(record[k])}`).join(',')}}`;
  }
  if (typeof value === 'bigint') return JSON.stringify(value.toString());
  return 'null';
}

export interface AuditHashInput {
  municipalityId: string;
  seq: bigint;
  at: Date;
  actor: string;
  action: string;
  objectType: string;
  objectId: string;
  diff: unknown;
  correlationId: string;
  prevHash: string;
}

export function computeAuditEventHash(input: AuditHashInput): string {
  const canonical = canonicalJson({
    municipalityId: input.municipalityId,
    seq: input.seq.toString(),
    at: input.at.toISOString(),
    actor: input.actor,
    action: input.action,
    objectType: input.objectType,
    objectId: input.objectId,
    diff: input.diff ?? null,
    correlationId: input.correlationId,
  });
  return createHash('sha256').update(`${input.prevHash}|${canonical}`, 'utf8').digest('hex');
}

export interface AppendAuditEventInput {
  actor: string;
  action: string;
  objectType: string;
  objectId: string;
  diff?: Record<string, unknown> | null;
  correlationId: string;
  at?: Date;
}

export interface ListAuditEventsOptions {
  first: number;
  afterSeq?: bigint | null;
  action?: string;
  objectType?: string;
  actor?: string;
}

export interface AuditChainVerificationResult {
  valid: boolean;
  checkedCount: number;
  brokenAtSeq: bigint | null;
  reason: string | null;
}

/**
 * Append-only, hash-chained audit event repository (AUD-1, AUD-2, AUD-3).
 * Accepts `TenantTx` only so every read and write is bound by forced RLS.
 */
export class AuditRepository {
  async append(tx: TenantTx, input: AppendAuditEventInput): Promise<AuditEvent> {
    // Serialise chain extension per tenant inside the transaction so concurrent writes never collide on seq/prevHash.
    await tx.db
      .$executeRaw`SELECT pg_advisory_xact_lock(hashtext('m360_audit_chain'), hashtext(${tx.tenantId}))`;

    const latest = await tx.db.auditEvent.findFirst({
      where: { municipalityId: tx.tenantId },
      orderBy: { seq: 'desc' },
      select: { seq: true, hash: true },
    });

    const seq = latest ? latest.seq + 1n : 1n;
    const prevHash = latest ? latest.hash : GENESIS_AUDIT_HASH;
    const at = input.at ?? new Date();
    const diffValue = input.diff ?? null;

    const hash = computeAuditEventHash({
      municipalityId: tx.tenantId,
      seq,
      at,
      actor: input.actor,
      action: input.action,
      objectType: input.objectType,
      objectId: input.objectId,
      diff: diffValue,
      correlationId: input.correlationId,
      prevHash,
    });

    return tx.db.auditEvent.create({
      data: {
        municipalityId: tx.tenantId,
        seq,
        at,
        actor: input.actor,
        action: input.action,
        objectType: input.objectType,
        objectId: input.objectId,
        ...(diffValue !== null ? { diff: diffValue as TenantPrisma.InputJsonValue } : {}),
        correlationId: input.correlationId,
        prevHash,
        hash,
      },
    });
  }

  async list(
    tx: TenantTx,
    options: ListAuditEventsOptions,
  ): Promise<{ items: AuditEvent[]; hasNextPage: boolean }> {
    const rows = await tx.db.auditEvent.findMany({
      where: {
        municipalityId: tx.tenantId,
        ...(options.afterSeq !== null && options.afterSeq !== undefined
          ? { seq: { lt: options.afterSeq } }
          : {}),
        ...(options.action ? { action: options.action } : {}),
        ...(options.objectType ? { objectType: options.objectType } : {}),
        ...(options.actor ? { actor: options.actor } : {}),
      },
      orderBy: { seq: 'desc' },
      take: options.first + 1,
    });
    const hasNextPage = rows.length > options.first;
    return { items: hasNextPage ? rows.slice(0, options.first) : rows, hasNextPage };
  }

  /**
   * Walks the tenant's entire audit chain in ascending sequence order, checking:
   * 1. Contiguous sequence numbers starting at 1 (detects deletions / gaps).
   * 2. `prev_hash` linkage to the preceding event's `hash` (or genesis zeros at seq 1).
   * 3. Recomputed `SHA-256` matches stored `hash` (detects field or diff tampering).
   */
  async verifyChain(tx: TenantTx, batchSize = 500): Promise<AuditChainVerificationResult> {
    let expectedSeq = 1n;
    let expectedPrevHash = GENESIS_AUDIT_HASH;
    let checkedCount = 0;
    let lastSeq = 0n;

    for (;;) {
      const batch = await tx.db.auditEvent.findMany({
        where: { municipalityId: tx.tenantId, seq: { gt: lastSeq } },
        orderBy: { seq: 'asc' },
        take: batchSize,
      });
      if (batch.length === 0) break;

      for (const row of batch) {
        if (row.seq !== expectedSeq) {
          return {
            valid: false,
            checkedCount,
            brokenAtSeq: expectedSeq,
            reason: `Sequence gap detected: expected seq ${expectedSeq.toString()}, found ${row.seq.toString()}.`,
          };
        }
        if (row.prevHash !== expectedPrevHash) {
          return {
            valid: false,
            checkedCount,
            brokenAtSeq: row.seq,
            reason: `Broken prev_hash link at seq ${row.seq.toString()}.`,
          };
        }
        const recomputed = computeAuditEventHash({
          municipalityId: row.municipalityId,
          seq: row.seq,
          at: row.at,
          actor: row.actor,
          action: row.action,
          objectType: row.objectType,
          objectId: row.objectId,
          diff: row.diff,
          correlationId: row.correlationId,
          prevHash: row.prevHash,
        });
        if (recomputed !== row.hash) {
          return {
            valid: false,
            checkedCount,
            brokenAtSeq: row.seq,
            reason: `Hash mismatch at seq ${row.seq.toString()} (tampered record).`,
          };
        }
        expectedPrevHash = row.hash;
        expectedSeq += 1n;
        checkedCount += 1;
        lastSeq = row.seq;
      }
    }

    return { valid: true, checkedCount, brokenAtSeq: null, reason: null };
  }
}
