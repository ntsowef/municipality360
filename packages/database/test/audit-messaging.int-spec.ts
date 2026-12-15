import { randomUUID } from 'node:crypto';

import { Client } from 'pg';

import {
  AuditRepository,
  computeRequestHash,
  createTenantClient,
  DEMO_TENANTS,
  IdempotencyRepository,
  InboxRepository,
  OutboxRepository,
  withTenant,
  type TenantClient,
} from '../src/index';
import { startPlatformTestDatabase, type PlatformTestDatabase } from '../src/testing/index';

const TENANT_A = DEMO_TENANTS[0];
const TENANT_B = DEMO_TENANTS[1];

/**
 * Integration tests for Sprint 2 tenant tables (AUD-1..3, MSG-1..3):
 * - Append-only SHA-256 hash-chained audit trail + tamper/gap detection
 * - Transactional outbox rollback atomicity + SKIP LOCKED claiming
 * - Consumer inbox idempotent processing
 * - Mutation Idempotency-Key replay, mismatch conflict, and tenant isolation
 */
describe('audit hash chain, transactional outbox, inbox, and idempotency (integration)', () => {
  let db: PlatformTestDatabase;
  let tenantApp: TenantClient;

  const auditRepo = new AuditRepository();
  const outboxRepo = new OutboxRepository();
  const inboxRepo = new InboxRepository();
  const idempotencyRepo = new IdempotencyRepository();

  beforeAll(async () => {
    db = await startPlatformTestDatabase({ seedDemo: true });
    tenantApp = createTenantClient({ connectionString: db.tenantAppUrl, poolMax: 4 });
  });

  afterAll(async () => {
    await tenantApp.$disconnect();
    await db.stop();
  });

  it('builds a verifiable SHA-256 hash chain across JSONB diffs and blocks UPDATE/DELETE as m360_app', async () => {
    const e1 = await withTenant(tenantApp, TENANT_A.id, (tx) =>
      auditRepo.append(tx, {
        actor: 'analyst-a',
        action: 'org_unit.create',
        objectType: 'OrgUnit',
        objectId: 'unit-1',
        // Nested object with varying key lengths verifies JSONB canonical hashing survives DB round-trip.
        diff: { zebra: 1, a: { longKeyName: true, b: 'two' }, code: 'DEPT-1' },
        correlationId: 'corr-audit-001',
      }),
    );
    const e2 = await withTenant(tenantApp, TENANT_A.id, (tx) =>
      auditRepo.append(tx, {
        actor: 'analyst-a',
        action: 'org_unit.update',
        objectType: 'OrgUnit',
        objectId: 'unit-1',
        diff: { name: { before: 'Old', after: 'New' } },
        correlationId: 'corr-audit-002',
      }),
    );

    expect(e1.seq).toBe(1n);
    expect(e2.seq).toBe(2n);
    expect(e2.prevHash).toBe(e1.hash);

    const check = await withTenant(tenantApp, TENANT_A.id, (tx) => auditRepo.verifyChain(tx));
    expect(check).toEqual({ valid: true, checkedCount: 2, brokenAtSeq: null, reason: null });

    // Tenant B's audit chain is completely isolated from Tenant A.
    const checkB = await withTenant(tenantApp, TENANT_B.id, (tx) => auditRepo.verifyChain(tx));
    expect(checkB).toEqual({ valid: true, checkedCount: 0, brokenAtSeq: null, reason: null });

    // Append-only enforcement: m360_app cannot UPDATE or DELETE audit_event rows.
    await expect(
      withTenant(
        tenantApp,
        TENANT_A.id,
        (tx) => tx.db.$executeRaw`UPDATE tenant.audit_event SET actor = 'tampered' WHERE id = ${e1.id}::uuid`,
      ),
    ).rejects.toThrow();
    await expect(
      withTenant(
        tenantApp,
        TENANT_A.id,
        (tx) => tx.db.$executeRaw`DELETE FROM tenant.audit_event WHERE id = ${e1.id}::uuid`,
      ),
    ).rejects.toThrow();
  });

  it('detects tampering when a superuser alters an audit row directly (bypassing trigger)', async () => {
    const e1 = await withTenant(tenantApp, TENANT_B.id, (tx) =>
      auditRepo.append(tx, {
        actor: 'admin-b',
        action: 'tenant.configure',
        objectType: 'Tenant',
        objectId: TENANT_B.id,
        diff: { setting: 'original' },
        correlationId: 'corr-tamper-1',
      }),
    );
    await withTenant(tenantApp, TENANT_B.id, (tx) =>
      auditRepo.append(tx, {
        actor: 'admin-b',
        action: 'tenant.configure',
        objectType: 'Tenant',
        objectId: TENANT_B.id,
        diff: { setting: 'second' },
        correlationId: 'corr-tamper-2',
      }),
    );

    // Simulate a rogue DBA disabling the trigger to modify historical evidence.
    const su = new Client({ connectionString: db.tenantSuperuserUrl });
    await su.connect();
    try {
      await su.query('ALTER TABLE tenant.audit_event DISABLE TRIGGER audit_event_append_only');
      await su.query(
        `UPDATE tenant.audit_event SET diff = '{"setting":"forged"}'::jsonb WHERE id = $1::uuid`,
        [e1.id],
      );
      await su.query('ALTER TABLE tenant.audit_event ENABLE TRIGGER audit_event_append_only');
    } finally {
      await su.end();
    }

    const verify = await withTenant(tenantApp, TENANT_B.id, (tx) => auditRepo.verifyChain(tx));
    expect(verify.valid).toBe(false);
    expect(verify.brokenAtSeq).toBe(1n);
    expect(verify.reason).toContain('Hash mismatch');
  });

  it('guarantees transactional outbox atomicity on rollback and claims committed rows with SKIP LOCKED', async () => {
    // 1. Rolled-back transaction must leave zero outbox events.
    await expect(
      withTenant(tenantApp, TENANT_A.id, async (tx) => {
        await outboxRepo.publish(tx, {
          topic: 'org_unit.created',
          payload: { code: 'ROLLED-BACK' },
          correlationId: 'corr-rb-1',
        });
        throw new Error('simulated failure after outbox insert');
      }),
    ).rejects.toThrow('simulated failure');

    const afterRollback = await withTenant(tenantApp, TENANT_A.id, (tx) =>
      outboxRepo.claimPendingBatch(tx, 10),
    );
    expect(afterRollback).toEqual([]);

    // 2. Committed transaction writes an outbox event that can be claimed and marked published.
    const published = await withTenant(tenantApp, TENANT_A.id, (tx) =>
      outboxRepo.publish(tx, {
        topic: 'org_unit.created',
        payload: { code: 'COMMITTED-1' },
        correlationId: 'corr-ok-1',
      }),
    );

    const claimed = await withTenant(tenantApp, TENANT_A.id, async (tx) => {
      const batch = await outboxRepo.claimPendingBatch(tx, 10);
      await outboxRepo.markPublished(
        tx,
        batch.map((b) => b.id),
      );
      return batch;
    });
    expect(claimed).toHaveLength(1);
    expect(claimed[0]?.id).toBe(published.id);

    // Claiming again returns empty because it is already published.
    const secondClaim = await withTenant(tenantApp, TENANT_A.id, (tx) =>
      outboxRepo.claimPendingBatch(tx, 10),
    );
    expect(secondClaim).toEqual([]);
  });

  it('executes consumer side-effects exactly once via tenant.inbox on duplicate delivery', async () => {
    const eventId = randomUUID();
    let executions = 0;

    const first = await withTenant(tenantApp, TENANT_A.id, (tx) =>
      inboxRepo.processOnce(tx, 'test-consumer', eventId, () => {
        executions += 1;
        return Promise.resolve('done');
      }),
    );
    const second = await withTenant(tenantApp, TENANT_A.id, (tx) =>
      inboxRepo.processOnce(tx, 'test-consumer', eventId, () => {
        executions += 1;
        return Promise.resolve('should-not-run');
      }),
    );

    expect(first).toEqual({ processed: true, result: 'done' });
    expect(second).toEqual({ processed: false });
    expect(executions).toBe(1);
  });

  it('replays identical Idempotency-Key requests, rejects payload mismatches, and isolates keys per tenant', async () => {
    const hash1 = computeRequestHash('createOrgUnit', { code: 'DEP-1', name: 'One' });
    const hash2 = computeRequestHash('createOrgUnit', { code: 'DEP-1', name: 'Different' });

    const d1 = await withTenant(tenantApp, TENANT_A.id, async (tx) => {
      const decision = await idempotencyRepo.begin<{ id: string }>(tx, 'idem-key-1', hash1);
      if (decision.kind === 'proceed') {
        await idempotencyRepo.complete(tx, 'idem-key-1', { id: 'created-a' });
      }
      return decision;
    });
    expect(d1).toEqual({ kind: 'proceed' });

    // Same key + same hash -> replay
    const replay = await withTenant(tenantApp, TENANT_A.id, (tx) =>
      idempotencyRepo.begin<{ id: string }>(tx, 'idem-key-1', hash1),
    );
    expect(replay).toEqual({ kind: 'replay', response: { id: 'created-a' } });

    // Same key + different payload -> CONFLICT (PAYLOAD_MISMATCH)
    const mismatch = await withTenant(tenantApp, TENANT_A.id, (tx) =>
      idempotencyRepo.begin<{ id: string }>(tx, 'idem-key-1', hash2),
    );
    expect(mismatch).toEqual({ kind: 'conflict', reason: 'PAYLOAD_MISMATCH' });

    // Same key in Tenant B is isolated and proceeds independently.
    const tenantBProceed = await withTenant(tenantApp, TENANT_B.id, (tx) =>
      idempotencyRepo.begin<{ id: string }>(tx, 'idem-key-1', hash2),
    );
    expect(tenantBProceed).toEqual({ kind: 'proceed' });
  });
});
