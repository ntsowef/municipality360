import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PlatformJob, QueueName, type JobEnvelope, type HeartbeatPayload } from '@m360/shared-types';
import { Queue, QueueEvents } from 'bullmq';
import type { StartedTestContainer } from 'testcontainers';

import { WorkerModule } from '../src/worker.module';
import { startValkey, VALKEY_TEST_PASSWORD } from './valkey';

/** Integration: real Valkey, real BullMQ worker process module, producer as the API would use it. */
describe('worker (integration: Valkey)', () => {
  let valkey: StartedTestContainer;
  let worker: INestApplicationContext;
  let queue: Queue;
  let events: QueueEvents;

  const envelope = (
    key: string,
    overrides: Partial<JobEnvelope<HeartbeatPayload>> = {},
  ): JobEnvelope<HeartbeatPayload> => ({
    idempotencyKey: key,
    correlationId: `corr-${key}`,
    tenantId: null,
    requestedAt: new Date().toISOString(),
    payload: { source: 'integration-test' },
    ...overrides,
  });

  beforeAll(async () => {
    valkey = await startValkey();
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
    });
    worker = await NestFactory.createApplicationContext(WorkerModule, { logger: false });
    await worker.init();
    queue = new Queue(QueueName.Platform, { connection, prefix: 'm360' });
    events = new QueueEvents(QueueName.Platform, { connection, prefix: 'm360' });
    await events.waitUntilReady();
  });

  afterAll(async () => {
    await events.close();
    await queue.close();
    await worker.close();
    await valkey.stop();
  });

  it('processes a heartbeat end to end', async () => {
    const data = envelope('hb-0001-first');
    const job = await queue.add(PlatformJob.Heartbeat, data, { jobId: data.idempotencyKey });
    await expect(job.waitUntilFinished(events, 30_000)).resolves.toMatchObject({
      correlationId: 'corr-hb-0001-first',
    });
  });

  it('ignores a duplicate enqueue with the same idempotency key', async () => {
    const data = envelope('hb-0002-dupe');
    const first = await queue.add(PlatformJob.Heartbeat, data, { jobId: data.idempotencyKey });
    await first.waitUntilFinished(events, 30_000);
    const second = await queue.add(PlatformJob.Heartbeat, data, { jobId: data.idempotencyKey });
    expect(second.id).toBe(first.id);
    const completed = await queue.getJobs(['completed']);
    expect(completed.filter((j) => j.id === data.idempotencyKey)).toHaveLength(1);
  });

  it('fails a malformed job once, without retries, and keeps it for review', async () => {
    const data = envelope('hb-0003-bad', { tenantId: 'not-a-uuid' });
    const job = await queue.add(PlatformJob.Heartbeat, data, {
      jobId: data.idempotencyKey,
      attempts: 5,
      backoff: { type: 'exponential', delay: 100 },
    });
    await expect(job.waitUntilFinished(events, 30_000)).rejects.toThrow('Invalid heartbeat envelope');
    const failed = await queue.getJob(data.idempotencyKey);
    expect(failed?.attemptsMade).toBe(1);
    expect(await failed?.getState()).toBe('failed');
  });
});
