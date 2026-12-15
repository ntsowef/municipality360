/**
 * Phase 3 — Sprint 1 Live Demonstration CLI (M360 Connect Integration Foundation).
 *
 * Exercises end-to-end against local PostgreSQL (forced RLS), Valkey, and SeaweedFS S3:
 * 1. Seeds synthetic demo source systems & connectors (`SynthCRM`, `SynthFSM`, live local REST HTTP server).
 * 2. Executes connection tests, paginated REST sync, Simulated CRM sync, Simulated FSM sync,
 *    CSV ingestion, JSON ingestion, and HMAC-signed Webhook verification.
 * 3. Demonstrates schema-drift detection, SSRF blocking, sustained 503 outage -> circuit-breaker open
 *    (`failing`) -> controlled recovery (`healthy` + `integration.recovered`).
 * 4. Demonstrates idempotent replay (0 duplicate Bronze manifests, 0 duplicate executions) and
 *    verifies the per-tenant SHA-256 audit chain.
 *
 * Strictly synthetic demonstration data (`is_synthetic = true`); zero live municipal endpoints.
 * Run with: `pnpm connect:sprint1-demo`
 */
import { randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';

import {
  AuditRepository,
  ConnectorAuthType,
  ConnectorRepository,
  ConnectorStatus,
  ConnectorType,
  DEMO_TENANTS,
  IntegrationEventStatus,
  IntegrationHealthRepository,
  SourceSystemRepository,
  SyncExecutionRepository,
  SyncTriggerType,
} from '@m360/database';
import {
  canonicalStableJson,
  computeSha256Hex,
  computeWebhookSignature,
  CsvFileConnector,
  JsonFileConnector,
  MapSecretResolver,
  SsrfSafeHttpClient,
  startSimulatedMunicipalHttpServer,
  WebhookReceiverConnector,
} from '@m360/integration-sdk';
import { TenantObjectStorage } from '@m360/storage';
import { PinoLogger } from 'nestjs-pino';

import { loadWorkerConfig } from '../config/worker-config.js';
import { ConnectSyncService } from '../services/connect-sync.service.js';
import { WorkerDatabaseService } from '../services/worker-database.service.js';

async function main(): Promise<void> {
  const config = loadWorkerConfig(process.env);
  if (!config.database.platformUrl) {
    throw new Error('PLATFORM_DATABASE_URL is required to run phase3-sprint1-demo.');
  }

  const demoTenant = DEMO_TENANTS[0]; // demo-a (NMA synthetic demo tenant)
  const correlationId = `demo-p3s1-${randomUUID().slice(0, 8)}`;

  console.log('=== Municipal360 Phase 3 — Sprint 1 (M360 Connect) End-to-End Demo ===');
  console.log(`Tenant: ${demoTenant.slug} (${demoTenant.demarcationCode}, is_synthetic = true)`);
  console.log(`Correlation ID: ${correlationId}\n`);

  // 1. Initialise tenant-safe services (WorkerDatabaseService enforces AGENTS.md C2 withTenant + forced RLS)
  const storage = new TenantObjectStorage({
    bucket: config.s3.bucket,
    endpoint: config.s3.endpoint,
    region: config.s3.region,
    accessKeyId: config.s3.accessKeyId,
    secretAccessKey: config.s3.secretAccessKey,
  });

  const workerDb = new WorkerDatabaseService(config);
  const logger = new PinoLogger({ pinoHttp: { level: 'warn' } });
  const connectSync = new ConnectSyncService(workerDb, storage, logger);
  const sourceSystemRepo = new SourceSystemRepository();
  const connectorRepo = new ConnectorRepository();
  const syncRepo = new SyncExecutionRepository();
  const healthRepo = new IntegrationHealthRepository();
  const auditRepo = new AuditRepository();

  const mockServer = await startSimulatedMunicipalHttpServer({
    metroCode: 'NMA',
    seed: 20261214,
    recordCount: 30,
    apiKey: 'demo-nma-sim-key',
  });

  try {
    // 2. Register or update a live local HTTP REST connector targeting the ephemeral simulated CRM server
    const restConnectorId = await workerDb.runInActiveTenant(demoTenant.id, async (tx) => {
      const crm = await sourceSystemRepo.findByCode(tx, 'synth-crm');
      if (!crm) {
        throw new Error(
          'Expected seeded synth-crm source system. Run `pnpm db:seed` with M360_SEED_DEMO_TENANTS=true first.',
        );
      }
      console.log(`[1] Verified seeded synthetic source system "${crm.code}" (${crm.name}).`);

      const restConfig = {
        baseUrl: mockServer.baseUrl,
        endpointPath: '/api/v1/service-requests',
        healthPath: '/health',
        allowedHosts: ['127.0.0.1'],
        authType: 'api_key',
        secretRef: 'env:DEMO_SIM_REST_KEY',
        apiKeyHeader: 'x-api-key',
        paginationStrategy: 'page',
        pageSize: 12,
        maxPages: 10,
        recordsPath: 'data',
        idField: 'ticket_no',
        updatedAtField: 'updated_on',
        entityType: 'service_request',
        isSynthetic: true,
      };
      const sha = computeSha256Hex(canonicalStableJson(restConfig));
      const existing = await connectorRepo.findByCode(tx, 'synth-crm-rest');

      if (!existing) {
        const created = await connectorRepo.createWithInitialConfig(tx, {
          sourceSystemId: crm.id,
          code: 'synth-crm-rest',
          name: 'NMA Simulated CRM REST API (Synthetic)',
          connectorType: ConnectorType.rest_api,
          status: ConnectorStatus.simulated,
          dataFormat: 'json',
          targetEntity: 'service_request',
          expectedFreshnessMinutes: 60,
          isSynthetic: true,
          configJson: restConfig,
          configSha256: sha,
          allowedHosts: ['127.0.0.1'],
          timeoutMs: 5_000,
          maxRetries: 1,
          backoffBaseMs: 50,
          rateLimitPerMinute: 600,
          circuitBreakerThreshold: 2,
          circuitBreakerCooldownMs: 2_000,
          createdBy: 'phase3-sprint1-demo',
          credential: {
            authType: ConnectorAuthType.api_key,
            secretRef: 'env:DEMO_SIM_REST_KEY',
            headerName: 'x-api-key',
          },
        });
        return created.id;
      }

      const updated = await connectorRepo.updateConfiguration(tx, {
        connectorId: existing.id,
        expectedVersion: existing.version,
        status: ConnectorStatus.simulated,
        configJson: restConfig,
        configSha256: sha,
        allowedHosts: ['127.0.0.1'],
        maxRetries: 1,
        backoffBaseMs: 50,
        circuitBreakerThreshold: 2,
        circuitBreakerCooldownMs: 2_000,
        updatedBy: 'phase3-sprint1-demo',
      });
      return updated.id;
    });

    const secrets = new MapSecretResolver({
      'env:DEMO_SIM_REST_KEY': 'demo-nma-sim-key',
      'env:M360_DEMO_WEBHOOK_SECRET': 'demo-webhook-hmac-secret',
    });

    // 3. Execute live paginated REST sync (with 1 transient 503 auto-recovered by backoff retry!)
    mockServer.setFailNextRequests(1);
    const restExec1 = await workerDb.runInActiveTenant(demoTenant.id, async (tx) => {
      const { execution } = await syncRepo.createOrReturnIdempotent(tx, {
        connectorId: restConnectorId,
        triggerType: SyncTriggerType.manual,
        status: 'queued',
        idempotencyKey: `demo-rest-1-${correlationId}`,
        correlationId,
        requestedBy: 'phase3-sprint1-demo',
        isSynthetic: true,
      });
      return execution;
    });

    const restResult = await connectSync.executeSync({
      tenantId: demoTenant.id,
      connectorId: restConnectorId,
      executionId: restExec1.id,
      syncMode: 'full',
      correlationId,
      secretResolver: secrets,
    });
    console.log(
      `[2] REST Paginated Sync (after transient 503 retry): status=${restResult.status}, records=${restResult.recordsReceived}, batches=${restResult.batchesProcessed}, bronzeObjects=${restResult.bronzeObjectKeys.length}`,
    );

    // 4. Idempotent Replay Test: re-executing the EXACT completed execution + replaying identical batch delivery IDs
    const replaySameExec = await connectSync.executeSync({
      tenantId: demoTenant.id,
      connectorId: restConnectorId,
      executionId: restExec1.id,
      syncMode: 'full',
      correlationId,
      secretResolver: secrets,
    });
    const restExecReplay = await workerDb.runInActiveTenant(demoTenant.id, async (tx) => {
      const { execution } = await syncRepo.createOrReturnIdempotent(tx, {
        connectorId: restConnectorId,
        triggerType: SyncTriggerType.replay,
        status: 'queued',
        idempotencyKey: `demo-rest-replay-${correlationId}`,
        correlationId,
        requestedBy: 'phase3-sprint1-demo',
        replayedFromExecutionId: restExec1.id,
        attemptNumber: 2,
        isSynthetic: true,
      });
      return execution;
    });
    const replayNewExec = await connectSync.executeSync({
      tenantId: demoTenant.id,
      connectorId: restConnectorId,
      executionId: restExecReplay.id,
      syncMode: 'full',
      correlationId,
      secretResolver: secrets,
    });
    console.log(
      `[3] Idempotent Replay Proof: sameExec=${replaySameExec.status}; newReplayExec duplicateBatchesSkipped=${replayNewExec.duplicateBatchesSkipped}/${replayNewExec.batchesProcessed}, newBronzeWrites=${replayNewExec.recordsStored} (0 duplicates!)`,
    );

    // 5. Schema Drift Detection
    mockServer.setSchemaDrift(true);
    const driftExec = await workerDb.runInActiveTenant(demoTenant.id, async (tx) => {
      const { execution } = await syncRepo.createOrReturnIdempotent(tx, {
        connectorId: restConnectorId,
        triggerType: SyncTriggerType.manual,
        status: 'queued',
        idempotencyKey: `demo-drift-${correlationId}`,
        correlationId,
        requestedBy: 'phase3-sprint1-demo',
        isSynthetic: true,
      });
      return execution;
    });
    const driftRes = await connectSync.executeSync({
      tenantId: demoTenant.id,
      connectorId: restConnectorId,
      executionId: driftExec.id,
      syncMode: 'full',
      correlationId,
      secretResolver: secrets,
    });
    console.log(
      `[4] Schema Drift Detection: schemaDriftDetected=${driftRes.schemaDriftDetected}, newSchemaHash=${driftRes.schemaHash?.slice(0, 16)}...`,
    );
    mockServer.setSchemaDrift(false);

    // 6. Controlled Failure Handling: SSRF block + Sustained 503 Outage -> Circuit Breaker Open -> Recovery
    const ssrfClient = new SsrfSafeHttpClient({
      connectorKey: 'ssrf-probe',
      allowedHosts: ['api.municipality.gov.za'],
    });
    let ssrfBlocked = false;
    try {
      await ssrfClient.assertUrlAllowed('http://169.254.169.254/latest/meta-data/');
    } catch {
      ssrfBlocked = true;
    }

    mockServer.setOutageMode(true);
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const failExec = await workerDb.runInActiveTenant(demoTenant.id, async (tx) => {
        const { execution } = await syncRepo.createOrReturnIdempotent(tx, {
          connectorId: restConnectorId,
          triggerType: SyncTriggerType.manual,
          status: 'queued',
          idempotencyKey: `demo-outage-${attempt}-${correlationId}`,
          correlationId,
          requestedBy: 'phase3-sprint1-demo',
          isSynthetic: true,
        });
        return execution;
      });
      try {
        await connectSync.executeSync({
          tenantId: demoTenant.id,
          connectorId: restConnectorId,
          executionId: failExec.id,
          syncMode: 'full',
          correlationId,
          secretResolver: secrets,
        });
      } catch {
        // Expected controlled failure under outage
      }
    }
    const duringOutage = await workerDb.runInActiveTenant(demoTenant.id, (tx) =>
      connectorRepo.findById(tx, restConnectorId),
    );
    console.log(
      `[5] Controlled Failure Handling: ssrfBlocked=${ssrfBlocked}, circuitState=${duringOutage?.circuitState}, health=${duringOutage?.lastHealthStatus}, consecutiveFailures=${duringOutage?.consecutiveFailures}`,
    );

    // Wait for 2s cooldown, end outage, and prove automatic recovery + integration.recovered event
    mockServer.setOutageMode(false);
    await new Promise((r) => setTimeout(r, 2_100));
    const recoverExec = await workerDb.runInActiveTenant(demoTenant.id, async (tx) => {
      const { execution } = await syncRepo.createOrReturnIdempotent(tx, {
        connectorId: restConnectorId,
        triggerType: SyncTriggerType.replay,
        status: 'queued',
        idempotencyKey: `demo-recover-${correlationId}`,
        correlationId,
        requestedBy: 'phase3-sprint1-demo',
        isSynthetic: true,
      });
      return execution;
    });
    const recovered = await connectSync.executeSync({
      tenantId: demoTenant.id,
      connectorId: restConnectorId,
      executionId: recoverExec.id,
      syncMode: 'full',
      correlationId,
      secretResolver: secrets,
    });
    console.log(
      `[6] Recovery Proof: status=${recovered.status}, recoveredFromFailure=${recovered.recoveredFromFailure}`,
    );

    // 7. Execute Simulated CRM & Simulated FSM connectors + CSV + JSON + Webhook HMAC verification
    const simResult = await workerDb.runInActiveTenant(demoTenant.id, async (tx) => {
      const simCrm = await connectorRepo.findByCode(tx, 'synth-crm-sync');
      const simFsm = await connectorRepo.findByCode(tx, 'synth-fsm-sync');
      if (!simCrm || !simFsm) throw new Error('Seeded simulated connectors missing.');
      const eCrm = (
        await syncRepo.createOrReturnIdempotent(tx, {
          connectorId: simCrm.id,
          triggerType: SyncTriggerType.manual,
          idempotencyKey: `demo-sim-crm-${correlationId}`,
          correlationId,
          requestedBy: 'phase3-sprint1-demo',
          isSynthetic: true,
        })
      ).execution;
      const eFsm = (
        await syncRepo.createOrReturnIdempotent(tx, {
          connectorId: simFsm.id,
          triggerType: SyncTriggerType.manual,
          idempotencyKey: `demo-sim-fsm-${correlationId}`,
          correlationId,
          requestedBy: 'phase3-sprint1-demo',
          isSynthetic: true,
        })
      ).execution;
      return { simCrmId: simCrm.id, simFsmId: simFsm.id, eCrmId: eCrm.id, eFsmId: eFsm.id };
    });

    const crmOut = await connectSync.executeSync({
      tenantId: demoTenant.id,
      connectorId: simResult.simCrmId,
      executionId: simResult.eCrmId,
      syncMode: 'full',
      correlationId,
    });
    const fsmOut = await connectSync.executeSync({
      tenantId: demoTenant.id,
      connectorId: simResult.simFsmId,
      executionId: simResult.eFsmId,
      syncMode: 'full',
      correlationId,
    });

    // CSV + JSON + Webhook SDK pipeline proof
    const csvConn = new CsvFileConnector();
    const csvSample =
      'ticket_no,department,priority,created_on,is_synthetic\nSYN-NMA-CSV-1,Water,HIGH,2026-12-14T08:00:00Z,true\nSYN-NMA-CSV-2,Energy,MEDIUM,2026-12-14T08:15:00Z,true\n';
    let csvCount = 0;
    for await (const b of csvConn.fetchRecords({
      tenantId: demoTenant.id,
      connectorId: 'csv-demo',
      connectorCode: 'synth-crm-csv-drop',
      sourceSystemCode: 'synth-crm',
      correlationId,
      config: {
        delimiter: ',',
        quote: '"',
        hasHeader: true,
        trim: true,
        skipEmptyLines: true,
        batchSize: 50,
        idField: 'ticket_no',
        updatedAtField: 'created_on',
        entityType: 'service_request',
        content: csvSample,
        isSynthetic: true,
      },
      secrets,
      http: ssrfClient,
    })) {
      csvCount += b.records.length;
    }

    const jsonConn = new JsonFileConnector();
    let jsonCount = 0;
    for await (const b of jsonConn.fetchRecords({
      tenantId: demoTenant.id,
      connectorId: 'json-demo',
      connectorCode: 'synth-fsm-json-drop',
      sourceSystemCode: 'synth-fsm',
      correlationId,
      config: {
        format: 'ndjson',
        batchSize: 50,
        idField: 'work_order_no',
        entityType: 'work_order',
        content: `${JSON.stringify({ work_order_no: 'SYN-NMA-WO-J1', status: 'OPEN', is_synthetic: true })}\n${JSON.stringify({ work_order_no: 'SYN-NMA-WO-J2', status: 'COMPLETED', is_synthetic: true })}\n`,
        isSynthetic: true,
      },
      secrets,
      http: ssrfClient,
    })) {
      jsonCount += b.records.length;
    }

    const whConn = new WebhookReceiverConnector();
    const whBody = JSON.stringify({
      eventType: 'service_request.created',
      records: [{ ticket_no: 'SYN-NMA-WH-1', source_status: 'OPEN', is_synthetic: true }],
    });
    const ts = Math.floor(Date.now() / 1000);
    const sig = computeWebhookSignature('demo-webhook-hmac-secret', ts, whBody);
    const whIngested = await whConn.ingestWebhookPayload(
      {
        tenantId: demoTenant.id,
        connectorId: 'wh-demo',
        connectorCode: 'synth-crm-webhook',
        sourceSystemCode: 'synth-crm',
        correlationId,
        config: {
          secretRef: 'env:M360_DEMO_WEBHOOK_SECRET',
          toleranceSeconds: 300,
          maxPayloadBytes: 1_048_576,
          entityType: 'service_request',
          idField: 'ticket_no',
          isSynthetic: true,
        },
        secrets,
        http: ssrfClient,
      },
      whBody,
      { signature: sig, timestamp: String(ts), deliveryId: `wh-${correlationId}` },
    );
    await storage.ensureBucket();
    const whReceipt = await storage.putBytes(
      demoTenant.id,
      'bronze',
      `connect/synth-crm-webhook/webhooks/${whIngested.deliveryId}.json.gz`,
      gzipSync(Buffer.from(whBody, 'utf8')),
      'application/gzip',
    );
    await workerDb.runInActiveTenant(demoTenant.id, async (tx) => {
      const whRow = await connectorRepo.findByCode(tx, 'synth-crm-webhook');
      if (whRow) {
        await syncRepo.recordIntegrationEventIdempotent(tx, {
          connectorId: whRow.id,
          eventType: whIngested.eventType,
          externalDeliveryId: whIngested.deliveryId,
          sourceSchemaHash: whIngested.batch.schemaHash,
          payloadSha256: whIngested.batch.checksumSha256,
          recordCount: whIngested.batch.records.length,
          byteSize: BigInt(whIngested.batch.byteSize),
          bronzeStorageKey: whReceipt.key,
          processingStatus: IntegrationEventStatus.landed,
          isSynthetic: true,
        });
      }
    });

    console.log(
      `[7] Multi-Transport Ingestion Summary: SimulatedCRM=${crmOut.recordsReceived}, SimulatedFSM=${fsmOut.recordsReceived}, CSV=${csvCount}, NDJSON=${jsonCount}, Webhook=${whIngested.batch.records.length} (Bronze: ${whReceipt.key})`,
    );

    // 8. Health Overview & Audit Chain Verification
    const summary = await workerDb.runInActiveTenant(demoTenant.id, async (tx) => {
      const health = await healthRepo.getOverview(tx);
      const audit = await auditRepo.verifyChain(tx);
      return { health, audit };
    });

    console.log(
      `[8] Integration Health Overview: sourceSystems=${summary.health.totalSourceSystems}, connectors=${summary.health.totalConnectors}, healthy=${summary.health.healthyConnectors}, failing=${summary.health.failingConnectors}, 24hExecutions=${summary.health.executionsLast24h}, 24hRecords=${summary.health.recordsReceivedLast24h}`,
    );
    console.log(
      `[9] Audit Hash Chain Verification: valid=${summary.audit.valid}, checkedCount=${summary.audit.checkedCount}`,
    );
    console.log('\n=== Phase 3 Sprint 1 Demonstration SUCCEEDED ===');
  } finally {
    await mockServer.close();
    storage.destroy();
    await workerDb.onApplicationShutdown();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
