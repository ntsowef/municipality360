import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  createTenantClient,
  DEMO_TENANTS,
  JobExecutionRepository,
  NotificationChannel,
  NotificationRepository,
  OutboxRepository,
  withTenant,
  type TenantClient,
} from '@m360/database';
import { startPlatformTestDatabase, type PlatformTestDatabase } from '@m360/database/testing';
import { DomainEventJob, QueueName } from '@m360/shared-types';
import { Queue, QueueEvents } from 'bullmq';
import type { StartedTestContainer } from 'testcontainers';

import { DOMAIN_EVENTS_CONSUMER_NAME } from '../src/processors/domain-events.processor';
import { OutboxRelayService } from '../src/services/outbox-relay.service';
import { WorkerModule } from '../src/worker.module';
import { startValkey, VALKEY_TEST_PASSWORD } from './valkey';

const TENANT_A = DEMO_TENANTS[0];
const TENANT_B = DEMO_TENANTS[1];

/**
 * Integration: end-to-end transactional outbox relay (Valkey leader lock + SKIP LOCKED)
 * and idempotent inbox consumer on real PostGIS + Valkey (E4-3, E4-4).
 */
describe('outbox relay and idempotent inbox consumer (integration: PostGIS + Valkey)', () => {
  let db: PlatformTestDatabase;
  let valkey: StartedTestContainer;
  let tenantApp: TenantClient;
  let worker: INestApplicationContext;
  let relay: OutboxRelayService;
  let queue: Queue;
  let events: QueueEvents;
  let notifQueue: Queue;
  let notifEvents: QueueEvents;
  const outboxRepo = new OutboxRepository();
  const notifRepo = new NotificationRepository();
  const jobExecRepo = new JobExecutionRepository();

  beforeAll(async () => {
    [db, valkey] = await Promise.all([startPlatformTestDatabase({ seedDemo: true }), startValkey()]);
    tenantApp = createTenantClient({ connectionString: db.tenantAppUrl, poolMax: 2 });

    const connection = {
      host: valkey.getHost(),
      port: valkey.getMappedPort(6379),
      password: VALKEY_TEST_PASSWORD,
    };

    Object.assign(process.env, {
      LOG_LEVEL: 'silent',
      VALKEY_HOST: connection.host,
      VALKEY_PORT: String(connection.port),
      VALKEY_PASSWORD: VALKEY_TEST_PASSWORD,
      PLATFORM_DATABASE_URL: db.appUrl,
      TENANT_POOL_DATABASE_URL: db.tenantAppUrl,
      // Disable background interval so this suite drives relayOnce() deterministically.
      OUTBOX_POLL_INTERVAL_MS: '0',
      SMTP_ENABLED: 'false',
    });

    worker = await NestFactory.createApplicationContext(WorkerModule, { logger: false });
    await worker.init();
    relay = worker.get(OutboxRelayService);

    queue = new Queue(QueueName.DomainEvents, { connection, prefix: 'm360' });
    events = new QueueEvents(QueueName.DomainEvents, { connection, prefix: 'm360' });
    notifQueue = new Queue(QueueName.Notifications, { connection, prefix: 'm360' });
    notifEvents = new QueueEvents(QueueName.Notifications, { connection, prefix: 'm360' });
    await Promise.all([events.waitUntilReady(), notifEvents.waitUntilReady()]);
  });

  afterAll(async () => {
    await Promise.all([events.close(), notifEvents.close()]);
    await Promise.all([queue.close(), notifQueue.close()]);
    await worker.close();
    await tenantApp.$disconnect();
    await Promise.all([db.stop(), valkey.stop()]);
  });

  it('leaves zero outbox events on rollback, relays committed events, and deduplicates redeliveries via inbox', async () => {
    // 1. Rolled-back transaction writes zero outbox events.
    await expect(
      withTenant(tenantApp, TENANT_A.id, async (tx) => {
        await outboxRepo.publish(tx, {
          topic: 'org_unit.created',
          payload: { rolledBack: true },
          correlationId: 'corr-worker-rb-1',
        });
        throw new Error('rollback test');
      }),
    ).rejects.toThrow('rollback test');

    const emptyPass = await relay.relayOnce();
    expect(emptyPass).toEqual({ acquiredLock: true, relayed: 0, failed: 0 });

    // 2. Committed outbox event is relayed to BullMQ and processed exactly once.
    const event = await withTenant(tenantApp, TENANT_A.id, (tx) =>
      outboxRepo.publish(tx, {
        topic: 'org_unit.created',
        payload: { orgUnitCode: 'RELAY-TEST' },
        correlationId: 'corr-worker-ok-1',
      }),
    );

    const pass = await relay.relayOnce();
    expect(pass).toEqual({ acquiredLock: true, relayed: 1, failed: 0 });

    const job = await queue.getJob(event.id);
    expect(job).toBeDefined();
    const firstResult = await job!.waitUntilFinished(events, 30_000);
    expect(firstResult).toEqual({
      eventId: event.id,
      topic: 'org_unit.created',
      tenantId: TENANT_A.id,
      correlationId: 'corr-worker-ok-1',
      processed: true,
    });

    // 3. Simulating at-least-once redelivery with a new BullMQ jobId but same eventId -> inbox skips side-effect.
    const redeliveryJob = await queue.add(
      DomainEventJob.OutboxEvent,
      {
        idempotencyKey: `${event.id}-redelivery`,
        correlationId: 'corr-worker-ok-1',
        tenantId: TENANT_A.id,
        requestedAt: new Date().toISOString(),
        payload: { eventId: event.id, topic: 'org_unit.created', data: { orgUnitCode: 'RELAY-TEST' } },
      },
      { jobId: `${event.id}-redelivery` },
    );
    const secondResult = await redeliveryJob.waitUntilFinished(events, 30_000);
    expect(secondResult).toMatchObject({ eventId: event.id, processed: false });

    // 4. Inbox row exists in demo-a and is invisible to demo-b (forced RLS).
    const inboxA = await withTenant(tenantApp, TENANT_A.id, (tx) =>
      tx.db.inbox.findUnique({
        where: {
          municipalityId_consumer_eventId: {
            municipalityId: TENANT_A.id,
            consumer: DOMAIN_EVENTS_CONSUMER_NAME,
            eventId: event.id,
          },
        },
      }),
    );
    const inboxB = await withTenant(tenantApp, TENANT_B.id, (tx) => tx.db.inbox.findMany());
    expect(inboxA).not.toBeNull();
    expect(inboxB).toEqual([]);

    // 5. Job execution history was recorded in demo-a and stays invisible to demo-b.
    const execsA = await withTenant(tenantApp, TENANT_A.id, (tx) =>
      jobExecRepo.list(tx, { queueName: QueueName.DomainEvents, first: 10 }),
    );
    const execsB = await withTenant(tenantApp, TENANT_B.id, (tx) => jobExecRepo.list(tx, { first: 10 }));
    expect(execsA.items.some((e) => e.jobId === event.id && e.status === 'completed')).toBe(true);
    expect(execsB.items).toEqual([]);
  });

  it('routes notification.dispatch outbox events to notifications queue, delivers email, and logs job execution', async () => {
    const created = await withTenant(tenantApp, TENANT_A.id, async (tx) => {
      const notif = await notifRepo.create(tx, {
        recipientSubject: 'admin-a',
        channel: NotificationChannel.email,
        category: 'operations',
        title: 'Worker Dispatch Test',
        body: 'Outbox-routed notification',
        correlationId: 'corr-notif-worker-1',
      });
      const outbox = await outboxRepo.publish(tx, {
        topic: 'notification.dispatch',
        payload: {
          notificationId: notif.id,
          channel: 'email',
          recipientSubject: 'admin-a',
          recipientEmail: 'demo-a-admin@synthetic.m360.invalid',
          title: 'Worker Dispatch Test',
          body: 'Outbox-routed notification',
        },
        correlationId: 'corr-notif-worker-1',
      });
      return { notif, outbox };
    });

    const pass = await relay.relayOnce();
    expect(pass).toEqual({ acquiredLock: true, relayed: 1, failed: 0 });

    const job = await notifQueue.getJob(created.outbox.id);
    expect(job).toBeDefined();
    const result = await job!.waitUntilFinished(notifEvents, 30_000);
    expect(result).toEqual({
      notificationId: created.notif.id,
      channel: 'email',
      delivered: true,
    });

    const updated = await withTenant(tenantApp, TENANT_A.id, (tx) =>
      tx.db.notification.findUnique({ where: { id: created.notif.id } }),
    );
    expect(updated?.status).toBe('sent');
    expect(updated?.sentAt).not.toBeNull();

    const notifExecs = await withTenant(tenantApp, TENANT_A.id, (tx) =>
      jobExecRepo.list(tx, { queueName: QueueName.Notifications, first: 10 }),
    );
    expect(notifExecs.items.some((e) => e.jobId === created.outbox.id && e.status === 'completed')).toBe(
      true,
    );
  });

  it('fails malformed domain event envelopes once without retrying', async () => {
    const badId = 'bad-domain-event-0001';
    const job = await queue.add(
      DomainEventJob.OutboxEvent,
      { idempotencyKey: badId, correlationId: 'corr-bad-1', tenantId: null, payload: {} },
      { jobId: badId, attempts: 5, backoff: { type: 'exponential', delay: 50 } },
    );
    await expect(job.waitUntilFinished(events, 30_000)).rejects.toThrow('Invalid domain event envelope');
    const failed = await queue.getJob(badId);
    expect(failed?.attemptsMade).toBe(1);
    expect(await failed?.getState()).toBe('failed');
  });
});
