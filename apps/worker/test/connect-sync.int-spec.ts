import { Test } from '@nestjs/testing';
import {
  ConnectorAuthType,
  ConnectorRepository,
  ConnectorStatus,
  ConnectorType,
  createTenantClient,
  DEMO_TENANTS,
  IntegrationHealthRepository,
  OutboxRepository,
  SourceSystemRepository,
  SyncExecutionRepository,
  SyncTriggerType,
  withTenant,
} from '@m360/database';
import { startPlatformTestDatabase, type PlatformTestDatabase } from '@m360/database/testing';
import {
  canonicalStableJson,
  computeSha256Hex,
  MapSecretResolver,
  startSimulatedMunicipalHttpServer,
} from '@m360/integration-sdk';
import { DomainEvent } from '@m360/shared-types';
import type { TenantObjectStorage } from '@m360/storage';
import type { StartedTestContainer } from 'testcontainers';

import { ConnectSyncService } from '../src/services/connect-sync.service';
import { OutboxRelayService } from '../src/services/outbox-relay.service';
import { WORKER_TENANT_STORAGE } from '../src/services/research-export.service';
import { WorkerModule } from '../src/worker.module';
import { startValkey, VALKEY_TEST_PASSWORD } from './valkey';

/**
 * Worker integration test for Phase 3 Sprint 1 M360 Connect:
 * - Outbox relay (`integration.sync_requested`) -> BullMQ `connect-execution` -> `ConnectExecutionProcessor`
 * - Paginated REST sync against local simulated CRM server with transient 503 retry
 * - Idempotent replay (0 duplicate Bronze events on re-delivery or replay)
 * - Schema drift detection
 * - Sustained outage -> circuit breaker open (`failing` + `integration.failed`) -> recovery (`healthy` + `integration.recovered`)
 */
describe('M360 Connect Worker Sync, Outbox Relay, Circuit Breaker & Idempotent Replay (integration)', () => {
  let db: PlatformTestDatabase;
  let valkey: StartedTestContainer;
  let storedKeys: string[] = [];

  beforeAll(async () => {
    [db, valkey] = await Promise.all([startPlatformTestDatabase({ seedDemo: true }), startValkey()]);
  });

  afterAll(async () => {
    await valkey.stop();
    await db.stop();
  });

  it('executes outbox-relayed syncs, handles transient 503 retries, detects drift, opens/recovers circuit breaker, and replays idempotently', async () => {
    storedKeys = [];
    const mockStorage: Partial<TenantObjectStorage> = {
      bucket: 'm360-worker-test-bronze',
      ensureBucket: () => Promise.resolve(),
      putBytes: (tenantId, category, relativeKey, payload) => {
        const buf = typeof payload === 'string' ? Buffer.from(payload, 'utf8') : Buffer.from(payload);
        const key = `tenants/${tenantId.toLowerCase()}/${category}/${relativeKey}`;
        storedKeys.push(key);
        return Promise.resolve({
          bucket: 'm360-worker-test-bronze',
          key,
          sha256: 'b'.repeat(64),
          bytes: buf.byteLength,
        });
      },
      destroy: () => undefined,
    };

    const server = await startSimulatedMunicipalHttpServer({
      metroCode: 'NMA',
      seed: 20261214,
      recordCount: 24,
      apiKey: 'worker-sim-api-key',
    });

    Object.assign(process.env, {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      PLATFORM_DATABASE_URL: db.appUrl,
      TENANT_POOL_DATABASE_URL: db.tenantAppUrl,
      VALKEY_HOST: valkey.getHost(),
      VALKEY_PORT: String(valkey.getMappedPort(6379)),
      VALKEY_PASSWORD: VALKEY_TEST_PASSWORD,
      OUTBOX_POLL_INTERVAL_MS: '0',
      WORKER_METRICS_PORT: '0',
      WORKER_SIM_REST_KEY: 'worker-sim-api-key',
    });

    const moduleRef = await Test.createTestingModule({ imports: [WorkerModule] })
      .overrideProvider(WORKER_TENANT_STORAGE)
      .useValue(mockStorage)
      .compile();
    const app = moduleRef.createNestApplication();
    await app.init();

    const tenantDb = createTenantClient({ connectionString: db.tenantAppUrl, poolMax: 2 });
    const sourceSystemRepo = new SourceSystemRepository();
    const connectorRepo = new ConnectorRepository();
    const syncRepo = new SyncExecutionRepository();
    const healthRepo = new IntegrationHealthRepository();
    const outboxRepo = new OutboxRepository();
    const connectSync = app.get(ConnectSyncService);
    const outboxRelay = app.get(OutboxRelayService);
    const demoA = DEMO_TENANTS[0];

    try {
      // 1. Register REST connector pointing at ephemeral simulated HTTP server
      const { connectorId, executionId } = await withTenant(tenantDb, demoA.id, async (tx) => {
        const crm = await sourceSystemRepo.findByCode(tx, 'synth-crm');
        if (!crm) throw new Error('Seeded synth-crm missing.');

        const restCfg = {
          baseUrl: server.baseUrl,
          endpointPath: '/api/v1/service-requests',
          healthPath: '/health',
          allowedHosts: ['127.0.0.1'],
          authType: 'api_key',
          secretRef: 'env:WORKER_SIM_REST_KEY',
          apiKeyHeader: 'x-api-key',
          paginationStrategy: 'page',
          pageSize: 10,
          maxPages: 10,
          recordsPath: 'data',
          idField: 'ticket_no',
          updatedAtField: 'updated_on',
          entityType: 'service_request',
          isSynthetic: true,
        };
        const conn = await connectorRepo.createWithInitialConfig(tx, {
          sourceSystemId: crm.id,
          code: 'worker-rest-crm',
          name: 'Worker Test REST CRM',
          connectorType: ConnectorType.rest_api,
          status: ConnectorStatus.simulated,
          dataFormat: 'json',
          targetEntity: 'service_request',
          expectedFreshnessMinutes: 60,
          isSynthetic: true,
          configJson: restCfg,
          configSha256: computeSha256Hex(canonicalStableJson(restCfg)),
          allowedHosts: ['127.0.0.1'],
          timeoutMs: 5_000,
          maxRetries: 2,
          backoffBaseMs: 25,
          rateLimitPerMinute: 600,
          circuitBreakerThreshold: 2,
          circuitBreakerCooldownMs: 1_000,
          createdBy: 'worker-int-test',
          credential: {
            authType: ConnectorAuthType.api_key,
            secretRef: 'env:WORKER_SIM_REST_KEY',
            headerName: 'x-api-key',
          },
        });

        const { execution } = await syncRepo.createOrReturnIdempotent(tx, {
          connectorId: conn.id,
          triggerType: SyncTriggerType.manual,
          status: 'queued',
          idempotencyKey: 'worker-outbox-sync-1',
          correlationId: 'corr-worker-connect-1',
          requestedBy: 'worker-int-test',
          isSynthetic: true,
        });

        await outboxRepo.publish(tx, {
          topic: DomainEvent.INTEGRATION_SYNC_REQUESTED,
          payload: {
            eventVersion: 1,
            connectorId: conn.id,
            executionId: execution.id,
            syncMode: 'full',
          },
          correlationId: 'corr-worker-connect-1',
        });

        return { connectorId: conn.id, executionId: execution.id };
      });

      // Inject 1 transient 503 so SDK backoff retry is exercised inside the BullMQ worker!
      server.setFailNextRequests(1);
      const relayResult = await outboxRelay.relayOnce();
      expect(relayResult.relayed).toBeGreaterThanOrEqual(1);

      // Wait for BullMQ ConnectExecutionProcessor to complete the execution
      let completedExec = null;
      for (let i = 0; i < 60; i += 1) {
        completedExec = await withTenant(tenantDb, demoA.id, (tx) => syncRepo.findById(tx, executionId));
        if (completedExec?.status === 'completed' || completedExec?.status === 'failed') break;
        await new Promise((r) => setTimeout(r, 150));
      }
      expect(completedExec?.status).toBe('completed');
      expect(completedExec?.recordsReceived).toBe(server.dataset.crmRecords.length);
      expect(completedExec?.batchesProcessed).toBeGreaterThanOrEqual(3);
      expect(storedKeys.length).toBeGreaterThanOrEqual(3);

      // 2. Idempotent replay: same execution is skipped; new replay execution deduplicates all batches (0 new stored rows!)
      const secrets = new MapSecretResolver({ 'env:WORKER_SIM_REST_KEY': 'worker-sim-api-key' });
      const skipped = await connectSync.executeSync({
        tenantId: demoA.id,
        connectorId,
        executionId,
        syncMode: 'full',
        correlationId: 'corr-worker-replay-1',
        secretResolver: secrets,
      });
      expect(skipped.status).toBe('skipped_already_completed');

      const replayExec = await withTenant(tenantDb, demoA.id, async (tx) => {
        const { execution } = await syncRepo.createOrReturnIdempotent(tx, {
          connectorId,
          triggerType: SyncTriggerType.replay,
          status: 'queued',
          idempotencyKey: 'worker-replay-sync-2',
          correlationId: 'corr-worker-replay-2',
          requestedBy: 'worker-int-test',
          replayedFromExecutionId: executionId,
          attemptNumber: 2,
          isSynthetic: true,
        });
        return execution;
      });
      const replayOut = await connectSync.executeSync({
        tenantId: demoA.id,
        connectorId,
        executionId: replayExec.id,
        syncMode: 'full',
        correlationId: 'corr-worker-replay-2',
        secretResolver: secrets,
      });
      expect(replayOut.duplicateBatchesSkipped).toBe(replayOut.batchesProcessed);
      expect(replayOut.recordsStored).toBe(0);

      // 3. Schema drift detection
      server.setSchemaDrift(true);
      const driftExec = await withTenant(tenantDb, demoA.id, async (tx) => {
        const { execution } = await syncRepo.createOrReturnIdempotent(tx, {
          connectorId,
          triggerType: SyncTriggerType.manual,
          status: 'queued',
          idempotencyKey: 'worker-drift-sync-3',
          correlationId: 'corr-worker-drift-3',
          requestedBy: 'worker-int-test',
          isSynthetic: true,
        });
        return execution;
      });
      const driftOut = await connectSync.executeSync({
        tenantId: demoA.id,
        connectorId,
        executionId: driftExec.id,
        syncMode: 'full',
        correlationId: 'corr-worker-drift-3',
        secretResolver: secrets,
      });
      expect(driftOut.schemaDriftDetected).toBe(true);
      server.setSchemaDrift(false);

      // 4. Sustained outage opens circuit breaker -> recovery closes it and emits integration.recovered
      server.setOutageMode(true);
      for (let k = 1; k <= 2; k += 1) {
        const failExec = await withTenant(tenantDb, demoA.id, async (tx) => {
          const { execution } = await syncRepo.createOrReturnIdempotent(tx, {
            connectorId,
            triggerType: SyncTriggerType.manual,
            status: 'queued',
            idempotencyKey: `worker-outage-${k}`,
            correlationId: `corr-outage-${k}`,
            requestedBy: 'worker-int-test',
            isSynthetic: true,
          });
          return execution;
        });
        await expect(
          connectSync.executeSync({
            tenantId: demoA.id,
            connectorId,
            executionId: failExec.id,
            syncMode: 'full',
            correlationId: `corr-outage-${k}`,
            secretResolver: secrets,
          }),
        ).rejects.toThrow();
      }

      const openConn = await withTenant(tenantDb, demoA.id, (tx) => connectorRepo.findById(tx, connectorId));
      expect(openConn?.circuitState).toBe('open');
      expect(openConn?.lastHealthStatus).toBe('failing');

      server.setOutageMode(false);
      await new Promise((r) => setTimeout(r, 1_100));

      const recExec = await withTenant(tenantDb, demoA.id, async (tx) => {
        const { execution } = await syncRepo.createOrReturnIdempotent(tx, {
          connectorId,
          triggerType: SyncTriggerType.replay,
          status: 'queued',
          idempotencyKey: 'worker-recover-1',
          correlationId: 'corr-recover-1',
          requestedBy: 'worker-int-test',
          isSynthetic: true,
        });
        return execution;
      });
      const recOut = await connectSync.executeSync({
        tenantId: demoA.id,
        connectorId,
        executionId: recExec.id,
        syncMode: 'full',
        correlationId: 'corr-recover-1',
        secretResolver: secrets,
      });
      expect(recOut.recoveredFromFailure).toBe(true);

      const overview = await withTenant(tenantDb, demoA.id, (tx) => healthRepo.getOverview(tx));
      expect(overview.healthyConnectors).toBeGreaterThanOrEqual(1);
    } finally {
      await tenantDb.$disconnect();
      await app.close();
      await server.close();
    }
  });
});
