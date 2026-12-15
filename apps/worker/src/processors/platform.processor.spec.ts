import { PlatformJob } from '@m360/shared-types';
import { UnrecoverableError, type Job } from 'bullmq';
import type { PinoLogger } from 'nestjs-pino';

import { PlatformProcessor } from './platform.processor';

const logger = { setContext: jest.fn(), info: jest.fn(), warn: jest.fn() } as unknown as PinoLogger;
const processor = new PlatformProcessor(logger, {
  environment: 'test',
  logLevel: 'silent',
  valkey: { host: 'x', port: 1, password: 'x' },
  concurrency: 1,
  database: { poolMax: 5 },
  outbox: { pollIntervalMs: 0, batchSize: 50 },
  metricsPort: 0,
  smtp: { enabled: false, host: '127.0.0.1', port: 36026, from: 'noreply@m360.invalid' },
  s3: {
    endpoint: 'http://127.0.0.1:36333',
    region: 'af-south-1',
    bucket: 'm360-evidence',
    bronzeBucket: 'm360-bronze',
    accessKeyId: 'm360-local',
    secretAccessKey: 'm360-local',
  },
  mfa: {
    baseUrl: 'https://municipaldata.treasury.gov.za/api',
    maxConcurrency: 2,
    userAgent: 'Municipal360-Research/1.0',
  },
});
const job = (name: string, data: unknown) => ({ id: '1', name, data }) as Job;

const envelope = {
  idempotencyKey: 'heartbeat-2026-12-12T00:00',
  correlationId: 'corr-0000-0001',
  tenantId: null,
  requestedAt: '2026-12-12T08:00:00+02:00',
  payload: { source: 'unit-test' },
};

describe('PlatformProcessor', () => {
  it('processes a valid heartbeat and keeps the correlation id', async () => {
    await expect(processor.process(job(PlatformJob.Heartbeat, envelope))).resolves.toMatchObject({
      correlationId: 'corr-0000-0001',
    });
  });

  it('treats an invalid envelope as unrecoverable (no retries)', async () => {
    await expect(
      processor.process(job(PlatformJob.Heartbeat, { ...envelope, tenantId: 'not-a-uuid' })),
    ).rejects.toBeInstanceOf(UnrecoverableError);
  });

  it('treats an unknown job name as unrecoverable', async () => {
    await expect(processor.process(job('platform.unknown', envelope))).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
  });
});
