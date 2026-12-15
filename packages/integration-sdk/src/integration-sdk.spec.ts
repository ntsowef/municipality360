import { Readable } from 'node:stream';

import {
  CircuitBreaker,
  classifyConnectorError,
  classifyHttpStatus,
  computeBackoffDelayMs,
  computeSyncIdempotencyKey,
  computeWebhookSignature,
  ConnectorError,
  createDefaultConnectorRegistry,
  CsvFileConnector,
  EnvSecretResolver,
  generateSyntheticMunicipalDataset,
  inferSchemaFromRecords,
  JsonFileConnector,
  MapSecretResolver,
  RestApiConnector,
  SA_METRO_CODES,
  SimulatedCrmConnector,
  SimulatedFsmConnector,
  SsrfSafeHttpClient,
  startSimulatedMunicipalHttpServer,
  TokenBucketRateLimiter,
  validateSecretReference,
  verifyWebhookRequest,
  WebhookReceiverConnector,
  type ConnectorContext,
  type RestApiConnectorConfig,
  type SimulatedConnectorConfig,
  type SourceRecordBatch,
} from './index.js';

function makeContext<TConfig>(
  config: TConfig,
  overrides: Partial<ConnectorContext<TConfig>> = {},
): ConnectorContext<TConfig> {
  const http =
    overrides.http ??
    new SsrfSafeHttpClient({
      connectorKey: 'test-conn',
      allowedHosts: ['127.0.0.1', 'api.example.gov.za'],
      allowLocalHttpForTests: true,
      maxRetries: 2,
      backoffBaseMs: 10,
      sleepImpl: () => Promise.resolve(),
      jitterFn: () => 0,
    });
  return {
    tenantId: '019b1000-0000-7000-8000-000000000001',
    municipalityCode: 'NMA',
    connectorId: '019b1000-0000-7000-8000-000000000111',
    connectorCode: 'test-conn',
    sourceSystemCode: 'synth-crm',
    correlationId: 'corr-sdk-test-001',
    config,
    secrets: overrides.secrets ?? new MapSecretResolver({ 'env:API_KEY': 'test-key-123' }),
    http,
    ...overrides,
  };
}

describe('@m360/integration-sdk', () => {
  describe('secrets & error classification', () => {
    it('accepts safe secret references and rejects inline credentials/URIs/keys', async () => {
      expect(validateSecretReference('env:M360_CRM_API_KEY').valid).toBe(true);
      expect(validateSecretReference('vault:secret/m360/nma/crm-key').valid).toBe(true);
      expect(validateSecretReference('M360_CRM_KEY').valid).toBe(true);

      expect(validateSecretReference('https://user:pass@crm.local').valid).toBe(false);
      expect(validateSecretReference('Bearer eyJhbGciOiJIUzI1NiJ9').valid).toBe(false);
      expect(validateSecretReference('-----BEGIN PRIVATE KEY-----').valid).toBe(false);
      expect(validateSecretReference('').valid).toBe(false);

      const envResolver = new EnvSecretResolver({ M360_TEST_SECRET: 'resolved-val' });
      await expect(envResolver.resolve('env:M360_TEST_SECRET')).resolves.toBe('resolved-val');
      await expect(envResolver.resolve('M360_MISSING')).resolves.toBeNull();
      await expect(envResolver.resolve('Bearer raw-token')).rejects.toThrow(ConnectorError);

      const mapResolver = new MapSecretResolver({ KEY_A: 'val-a' });
      await expect(mapResolver.resolve('env:KEY_A')).resolves.toBe('val-a');
      await expect(mapResolver.resolve('https://inline')).rejects.toThrow(ConnectorError);
    });

    it('classifies HTTP statuses and errors accurately', () => {
      expect(classifyHttpStatus(401)).toEqual({ code: 'AUTH_FAILED', retryable: false });
      expect(classifyHttpStatus(403)).toEqual({ code: 'AUTH_FAILED', retryable: false });
      expect(classifyHttpStatus(408)).toEqual({ code: 'TIMEOUT', retryable: true });
      expect(classifyHttpStatus(429)).toEqual({ code: 'RATE_LIMITED', retryable: true });
      expect(classifyHttpStatus(503)).toEqual({ code: 'UPSTREAM_UNAVAILABLE', retryable: true });
      expect(classifyHttpStatus(400)).toEqual({ code: 'CONFIG_INVALID', retryable: false });

      const err = new ConnectorError('TIMEOUT', 'timed out', { retryable: true, httpStatus: 408 });
      expect(classifyConnectorError(err)).toEqual({
        code: 'TIMEOUT',
        retryable: true,
        message: 'timed out',
        httpStatus: 408,
      });
      const abort = new Error('aborted');
      abort.name = 'AbortError';
      expect(classifyConnectorError(abort).code).toBe('TIMEOUT');
      expect(classifyConnectorError('raw').retryable).toBe(false);
    });
  });

  describe('resilience: circuit breaker, rate limiter, backoff, schema inference', () => {
    it('opens circuit breaker after threshold and transitions to half_open after cooldown', async () => {
      let now = 1_000;
      const breaker = new CircuitBreaker({
        key: 'conn-1',
        failureThreshold: 2,
        cooldownMs: 5_000,
        now: () => now,
      });

      await breaker.assertCanAttempt();
      await breaker.recordFailure('UPSTREAM_UNAVAILABLE');
      expect((await breaker.snapshot()).state).toBe('closed');
      await breaker.recordFailure('UPSTREAM_UNAVAILABLE');
      expect((await breaker.snapshot()).state).toBe('open');
      await expect(breaker.assertCanAttempt()).rejects.toMatchObject({ code: 'CIRCUIT_OPEN' });

      now += 5_001;
      expect((await breaker.snapshot()).state).toBe('half_open');
      await breaker.assertCanAttempt();
      await breaker.recordSuccess();
      expect((await breaker.snapshot()).state).toBe('closed');
    });

    it('throttles via TokenBucketRateLimiter and computes deterministic backoff & idempotency keys', async () => {
      let sleptMs = 0;
      let now = 0;
      const limiter = new TokenBucketRateLimiter(1, {
        now: () => now,
        sleep: (ms) => {
          sleptMs += ms;
          now += ms;
          return Promise.resolve();
        },
      });
      await limiter.acquire();
      expect(sleptMs).toBe(0);
      await limiter.acquire();
      expect(sleptMs).toBeGreaterThan(0);

      expect(computeBackoffDelayMs(1, 100, 10_000, () => 0)).toBe(100);
      expect(computeBackoffDelayMs(3, 100, 10_000, () => 1)).toBe(500);
      const k1 = computeSyncIdempotencyKey({
        tenantId: 'A',
        connectorId: 'B',
        triggerType: 'manual',
        windowKey: '2026-12-14',
      });
      const k2 = computeSyncIdempotencyKey({
        tenantId: 'a',
        connectorId: 'b',
        triggerType: 'manual',
        windowKey: '2026-12-14',
      });
      expect(k1).toBe(k2);
    });

    it('infers stable schema hashes and detects schema drift', () => {
      const s1 = inferSchemaFromRecords('sr', [
        { id: '1', created_at: '2026-12-01T08:00:00Z', priority: 1, active: true },
        { id: '2', created_at: '2026-12-01T09:00:00Z', priority: 2, active: false },
      ]);
      const s2 = inferSchemaFromRecords('sr', [
        { active: true, priority: 1, created_at: '2026-12-01T08:00:00Z', id: '1' },
      ]);
      const sDrift = inferSchemaFromRecords('sr', [
        { id: '1', created_at: '2026-12-01T08:00:00Z', priority: 1, active: true, extra_col: 'new' },
      ]);
      expect(s1.schemaHash).toBe(s2.schemaHash);
      expect(sDrift.schemaHash).not.toBe(s1.schemaHash);
    });
  });

  describe('SSRF & DNS-rebinding defense', () => {
    it('blocks non-allowlisted hosts, private IPs, and DNS rebinding to 169.254.169.254 / 10.x', async () => {
      const client = new SsrfSafeHttpClient({
        connectorKey: 'ssrf-test',
        allowedHosts: ['api.municipality.gov.za'],
        dnsLookupImpl: (host) =>
          Promise.resolve(
            host === 'api.municipality.gov.za'
              ? [{ address: '169.254.169.254', family: 4 }]
              : [{ address: '10.0.0.5', family: 4 }],
          ),
      });

      await expect(client.assertUrlAllowed('http://api.municipality.gov.za/v1')).rejects.toMatchObject({
        code: 'SSRF_BLOCKED',
      });
      await expect(client.assertUrlAllowed('https://evil.example.com/v1')).rejects.toMatchObject({
        code: 'SSRF_BLOCKED',
      });
      await expect(client.assertUrlAllowed('https://api.municipality.gov.za/v1')).rejects.toMatchObject({
        code: 'DNS_REBINDING_BLOCKED',
      });
    });

    it('blocks unsafe cross-host redirects', async () => {
      const client = new SsrfSafeHttpClient({
        connectorKey: 'redirect-test',
        allowedHosts: ['api.municipality.gov.za'],
        dnsLookupImpl: () => Promise.resolve([{ address: '196.25.1.10', family: 4 }]),
        fetchImpl: () =>
          Promise.resolve(
            new Response(null, {
              status: 302,
              headers: { location: 'http://169.254.169.254/latest/meta-data' },
            }),
          ),
      });

      await expect(client.request('https://api.municipality.gov.za/v1')).rejects.toMatchObject({
        code: 'SSRF_BLOCKED',
      });
    });
  });

  describe('RestApiConnector against local simulated municipal HTTP server', () => {
    it('paginates records, handles transient 503 with retry, detects schema drift, and trips circuit on outage', async () => {
      const server = await startSimulatedMunicipalHttpServer({
        metroCode: 'JHB',
        seed: 20270111,
        recordCount: 25,
        apiKey: 'secret-jhb-key',
      });

      try {
        const connector = new RestApiConnector();
        const cfg: RestApiConnectorConfig = {
          baseUrl: server.baseUrl,
          endpointPath: '/api/v1/service-requests',
          healthPath: '/health',
          allowedHosts: ['127.0.0.1'],
          authType: 'api_key',
          secretRef: 'env:JHB_SIM_KEY',
          apiKeyHeader: 'x-api-key',
          paginationStrategy: 'page',
          pageParam: 'page',
          pageSizeParam: 'pageSize',
          cursorParam: 'cursor',
          pageSize: 10,
          maxPages: 10,
          recordsPath: 'data',
          idField: 'ticket_no',
          updatedAtField: 'updated_on',
          incrementalParam: 'updatedSince',
          entityType: 'service_request',
          isSynthetic: true,
        };

        const http = new SsrfSafeHttpClient({
          connectorKey: 'rest-jhb',
          allowedHosts: ['127.0.0.1'],
          allowLocalHttpForTests: true,
          maxRetries: 2,
          backoffBaseMs: 5,
          circuitBreakerThreshold: 2,
          circuitBreakerCooldownMs: 60_000,
          sleepImpl: () => Promise.resolve(),
          jitterFn: () => 0,
        });

        const ctx = makeContext(cfg, {
          http,
          secrets: new MapSecretResolver({ 'env:JHB_SIM_KEY': 'secret-jhb-key' }),
        });

        expect((await connector.validateConfiguration(ctx)).valid).toBe(true);
        const health = await connector.testConnection(ctx);
        expect(health.connected).toBe(true);
        expect(health.status).toBe('healthy');

        const schemaBefore = await connector.discoverSchema(ctx);
        expect(schemaBefore.fields.some((f) => f.name === 'ticket_no')).toBe(true);

        // Inject 1 transient 503 failure -> succeeds via automatic retry
        server.setFailNextRequests(1);
        const batches: SourceRecordBatch[] = [];
        for await (const batch of connector.fetchRecords(ctx)) {
          batches.push(batch);
        }
        expect(batches.length).toBe(3);
        const total = batches.reduce((acc, b) => acc + b.records.length, 0);
        expect(total).toBe(server.dataset.crmRecords.length);

        // Toggle schema drift and verify schemaHash changes
        server.setSchemaDrift(true);
        const schemaAfter = await connector.discoverSchema(ctx);
        expect(schemaAfter.schemaHash).not.toBe(schemaBefore.schemaHash);

        // Sustained outage opens circuit breaker
        server.setOutageMode(true);
        const failingHealth = await connector.testConnection(ctx);
        expect(failingHealth.connected).toBe(false);
        expect(failingHealth.status).toBe('failing');
        expect((await http.circuitBreaker.snapshot()).state).toBe('open');
      } finally {
        await server.close();
      }
    });
  });

  describe('WebhookReceiverConnector & HMAC replay protection', () => {
    it('verifies valid HMAC signatures and rejects tampered payloads, stale timestamps, or bad signatures', async () => {
      const connector = new WebhookReceiverConnector();
      const secret = 'whsec_test_municipal_secret_2026';
      const nowMs = 1_797_200_000_000;
      const tsSec = Math.floor(nowMs / 1000);
      const rawBody = JSON.stringify({
        eventType: 'service_request.updated',
        records: [{ ticket_no: 'SYN-NMA-SR-00001', source_status: 'RESOLVED', is_synthetic: true }],
      });
      const sig = computeWebhookSignature(secret, tsSec, rawBody);

      const ctx = makeContext(
        {
          secretRef: 'env:WH_SECRET',
          toleranceSeconds: 300,
          maxPayloadBytes: 1024 * 1024,
          entityType: 'service_request',
          idField: 'ticket_no',
          isSynthetic: true,
        },
        { secrets: new MapSecretResolver({ 'env:WH_SECRET': secret }) },
      );

      expect((await connector.testConnection(ctx)).connected).toBe(true);

      const ingested = await connector.ingestWebhookPayload(
        ctx,
        rawBody,
        { signature: sig, timestamp: String(tsSec), deliveryId: 'deliv-0001' },
        nowMs,
      );
      expect(ingested.deliveryId).toBe('deliv-0001');
      expect(ingested.batch.records).toHaveLength(1);
      expect(ingested.batch.records[0]?.externalId).toBe('SYN-NMA-SR-00001');

      // Tampered payload rejected
      await expect(
        connector.ingestWebhookPayload(
          ctx,
          `${rawBody} `,
          { signature: sig, timestamp: String(tsSec), deliveryId: 'deliv-0002' },
          nowMs,
        ),
      ).rejects.toMatchObject({ code: 'WEBHOOK_SIGNATURE_INVALID' });

      // Stale timestamp rejected
      const staleTs = tsSec - 600;
      const staleSig = computeWebhookSignature(secret, staleTs, rawBody);
      expect(() =>
        verifyWebhookRequest({
          secret,
          rawBody,
          signatureHeader: staleSig,
          timestampHeader: String(staleTs),
          deliveryIdHeader: 'deliv-stale',
          toleranceSeconds: 300,
          nowMs,
        }),
      ).toThrow(ConnectorError);
    });
  });

  describe('CsvFileConnector & JsonFileConnector streaming', () => {
    it('streams CSV into bounded batches and infers schema', async () => {
      const csv = [
        'ticket_no,department,priority,created_on,is_synthetic',
        'SYN-CPT-1,Water,HIGH,2026-12-01T08:00:00Z,true',
        'SYN-CPT-2,Energy,MEDIUM,2026-12-01T09:00:00Z,true',
        'SYN-CPT-3,Roads,LOW,2026-12-01T10:00:00Z,true',
      ].join('\n');

      const connector = new CsvFileConnector();
      const ctx = makeContext({
        delimiter: ',',
        quote: '"',
        hasHeader: true,
        trim: true,
        skipEmptyLines: true,
        batchSize: 2,
        idField: 'ticket_no',
        updatedAtField: 'created_on',
        entityType: 'service_request',
        isSynthetic: true,
        streamFactory: () => Readable.from([csv]),
      });

      const batches: SourceRecordBatch[] = [];
      for await (const b of connector.fetchRecords(ctx)) batches.push(b);
      expect(batches).toHaveLength(2);
      expect(batches[0]?.records).toHaveLength(2);
      expect(batches[1]?.records).toHaveLength(1);
      expect(batches[0]?.records[0]?.externalId).toBe('SYN-CPT-1');

      const schema = await connector.discoverSchema(ctx);
      expect(schema.fields.map((f) => f.name)).toContain('ticket_no');
    });

    it('parses JSON arrays and streaming NDJSON', async () => {
      const ndjson = [
        JSON.stringify({ work_order_no: 'WO-1', status: 'OPEN', is_synthetic: true }),
        JSON.stringify({ work_order_no: 'WO-2', status: 'COMPLETED', is_synthetic: true }),
        JSON.stringify({ work_order_no: 'WO-3', status: 'IN_PROGRESS', is_synthetic: true }),
      ].join('\n');

      const connector = new JsonFileConnector();
      const ndjsonCtx = makeContext({
        format: 'ndjson' as const,
        batchSize: 2,
        idField: 'work_order_no',
        entityType: 'work_order',
        content: ndjson,
        isSynthetic: true,
      });

      const batches: SourceRecordBatch[] = [];
      for await (const b of connector.fetchRecords(ndjsonCtx)) batches.push(b);
      expect(batches).toHaveLength(2);
      expect(batches.reduce((s, b) => s + b.records.length, 0)).toBe(3);

      const jsonCtx = makeContext({
        format: 'json' as const,
        recordsPath: 'payload.items',
        batchSize: 10,
        idField: 'work_order_no',
        entityType: 'work_order',
        content: JSON.stringify({ payload: { items: [{ work_order_no: 'WO-9', status: 'OPEN' }] } }),
        isSynthetic: true,
      });
      const jsonSchema = await connector.discoverSchema(jsonCtx);
      expect(jsonSchema.sampleRecordCount).toBe(1);
    });
  });

  describe('Simulated CRM & FSM connectors and 8-metro deterministic generator', () => {
    it('generates deterministic zero-PII datasets across all 8 South African metros with ground truth', async () => {
      for (const metro of SA_METRO_CODES) {
        const d1 = generateSyntheticMunicipalDataset({ metroCode: metro, seed: 42, recordCount: 20 });
        const d2 = generateSyntheticMunicipalDataset({ metroCode: metro, seed: 42, recordCount: 20 });
        expect(d1.crmRecords).toEqual(d2.crmRecords);
        expect(d1.fsmRecords).toEqual(d2.fsmRecords);
        expect(d1.groundTruth.length).toBeGreaterThanOrEqual(10);
        expect(d1.crmRecords[0]).toMatchObject({ is_synthetic: true, data_origin: 'synthetic' });
      }

      const crm = new SimulatedCrmConnector();
      const fsm = new SimulatedFsmConnector();
      const simCfg: SimulatedConnectorConfig = {
        metroCode: 'NMA',
        seed: 20261214,
        recordCount: 20,
        batchSize: 10,
        includeSchemaDrift: false,
        simulateOutage: false,
      };
      const crmBatches: SourceRecordBatch[] = [];
      for await (const b of crm.fetchRecords(makeContext(simCfg))) crmBatches.push(b);
      const fsmBatches: SourceRecordBatch[] = [];
      for await (const b of fsm.fetchRecords(makeContext(simCfg))) fsmBatches.push(b);
      expect(crmBatches.length).toBeGreaterThanOrEqual(2);
      expect(fsmBatches.length).toBeGreaterThanOrEqual(2);

      // Outage mode fails cleanly as retryable UPSTREAM_UNAVAILABLE
      const outageCtx = makeContext({ ...simCfg, simulateOutage: true });
      expect((await crm.testConnection(outageCtx)).status).toBe('failing');
      await expect(async () => {
        for await (const batch of fsm.fetchRecords(outageCtx)) {
          expect(batch).toBeUndefined();
        }
      }).rejects.toMatchObject({ code: 'UPSTREAM_UNAVAILABLE', retryable: true });

      const registry = createDefaultConnectorRegistry();
      expect(registry.listRegisteredTypes()).toEqual([
        'csv_file',
        'excel_file',
        'graphql',
        'json_file',
        'rest_api',
        'sftp',
        'simulated_billing',
        'simulated_crm',
        'simulated_fsm',
        'simulated_metering',
        'webhook',
      ]);
      expect(registry.has('rest_api')).toBe(true);
      expect(registry.has('sap_odata')).toBe(false);
      expect(registry.get('rest_api').connectorType).toBe('rest_api');
      expect(() => registry.get('sap_odata')).toThrow(ConnectorError);

      // Validate/test/discover on simulated CRM & FSM
      expect((await crm.validateConfiguration(makeContext(simCfg))).valid).toBe(true);
      expect((await crm.testConnection(makeContext(simCfg))).connected).toBe(true);
      expect((await crm.discoverSchema(makeContext(simCfg))).fields.length).toBeGreaterThan(5);
      expect((await fsm.validateConfiguration(makeContext(simCfg))).valid).toBe(true);
      expect((await fsm.testConnection(makeContext(simCfg))).connected).toBe(true);
      expect((await fsm.testConnection(outageCtx)).status).toBe('failing');
      expect((await fsm.discoverSchema(makeContext(simCfg))).fields.length).toBeGreaterThan(5);
      expect((await crm.validateConfiguration(makeContext({ ...simCfg, recordCount: 1 }))).valid).toBe(false);
      expect((await fsm.validateConfiguration(makeContext({ ...simCfg, recordCount: 1 }))).valid).toBe(false);
      expect((await crm.testConnection(makeContext({ ...simCfg, recordCount: 1 }))).connected).toBe(false);
      expect((await fsm.testConnection(makeContext({ ...simCfg, recordCount: 1 }))).connected).toBe(false);
    });
  });

  describe('extended connector edge cases & pagination modes', () => {
    it('covers REST cursor, offset, link_header, ETag 304, OAuth2/basic/bearer/custom_header, and config validation errors', async () => {
      const connector = new RestApiConnector();

      // Config validation failures
      const badCtx = makeContext({
        baseUrl: 'https://api.example.gov.za',
        endpointPath: '/items',
        allowedHosts: ['api.example.gov.za'],
        authType: 'custom_header',
        paginationStrategy: 'page',
        pageParam: 'page',
        pageSizeParam: 'size',
        cursorParam: 'cursor',
        pageSize: 10,
        maxPages: 5,
        recordsPath: 'data',
        idField: 'id',
        entityType: 'item',
        isSynthetic: false,
      } as RestApiConnectorConfig);
      expect((await connector.validateConfiguration(badCtx)).valid).toBe(false);
      expect((await connector.testConnection(badCtx)).connected).toBe(false);

      const badOauth = makeContext({
        baseUrl: 'https://api.example.gov.za',
        endpointPath: '/items',
        allowedHosts: ['api.example.gov.za'],
        authType: 'oauth2_client_credentials',
        secretRef: 'Bearer bad-inline',
        paginationStrategy: 'page',
        pageParam: 'page',
        pageSizeParam: 'size',
        cursorParam: 'cursor',
        pageSize: 10,
        maxPages: 5,
        recordsPath: 'data',
        idField: 'id',
        entityType: 'item',
        isSynthetic: false,
      } as RestApiConnectorConfig);
      expect((await connector.validateConfiguration(badOauth)).valid).toBe(false);

      // Cursor pagination + OAuth2 client credentials
      let callNum = 0;
      const mockHttp = new SsrfSafeHttpClient({
        connectorKey: 'rest-oauth',
        allowedHosts: ['api.example.gov.za'],
        dnsLookupImpl: () => Promise.resolve([{ address: '196.25.1.10', family: 4 }]),
        fetchImpl: (url) => {
          callNum += 1;
          const urlStr = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
          if (urlStr.includes('/oauth/token')) {
            return Promise.resolve(
              new Response(JSON.stringify({ access_token: 'tok-abc' }), { status: 200 }),
            );
          }
          if (urlStr.includes('cursor=c2')) {
            return Promise.resolve(
              new Response(JSON.stringify({ items: [{ id: '2', updated: '2026-12-02T00:00:00Z' }] }), {
                status: 200,
              }),
            );
          }
          return Promise.resolve(
            new Response(
              JSON.stringify({ items: [{ id: '1', updated: '2026-12-01T00:00:00Z' }], nextCursor: 'c2' }),
              { status: 200 },
            ),
          );
        },
      });
      const oauthCtx = makeContext(
        {
          baseUrl: 'https://api.example.gov.za',
          endpointPath: '/items',
          allowedHosts: ['api.example.gov.za'],
          authType: 'oauth2_client_credentials' as const,
          secretRef: 'env:OAUTH_SECRET',
          oauthTokenUrl: 'https://api.example.gov.za/oauth/token',
          oauthClientId: 'm360-client',
          oauthScope: 'read',
          apiKeyHeader: 'x-api-key',
          paginationStrategy: 'cursor' as const,
          pageParam: 'page',
          pageSizeParam: 'limit',
          cursorParam: 'cursor',
          pageSize: 1,
          maxPages: 5,
          recordsPath: 'items',
          nextCursorPath: 'nextCursor',
          idField: 'id',
          updatedAtField: 'updated',
          incrementalParam: 'since',
          entityType: 'item',
          queryParams: { status: 'open' },
          isSynthetic: false,
        },
        {
          http: mockHttp,
          secrets: new MapSecretResolver({ 'env:OAUTH_SECRET': 's3cr3t' }),
        },
      );
      const oauthBatches: SourceRecordBatch[] = [];
      for await (const b of connector.fetchRecords(oauthCtx, {
        watermarkTimestamp: '2026-11-01T00:00:00Z',
      })) {
        oauthBatches.push(b);
      }
      expect(oauthBatches).toHaveLength(2);
      expect(callNum).toBe(3);

      // Link header pagination + Basic auth + 304 Not Modified
      let linkCalls = 0;
      const linkHttp = new SsrfSafeHttpClient({
        connectorKey: 'rest-link',
        allowedHosts: ['api.example.gov.za'],
        dnsLookupImpl: () => Promise.resolve([{ address: '196.25.1.10', family: 4 }]),
        fetchImpl: (url) => {
          linkCalls += 1;
          const urlStr = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
          if (urlStr.includes('etag-check')) {
            return Promise.resolve(new Response(null, { status: 304 }));
          }
          if (linkCalls === 1) {
            return Promise.resolve(
              new Response(JSON.stringify([{ id: 'a' }]), {
                status: 200,
                headers: { link: '<https://api.example.gov.za/items?page=2>; rel="next"' },
              }),
            );
          }
          return Promise.resolve(new Response(JSON.stringify([{ id: 'b' }]), { status: 200 }));
        },
      });
      const linkCtx = makeContext(
        {
          baseUrl: 'https://api.example.gov.za',
          endpointPath: '/items',
          allowedHosts: ['api.example.gov.za'],
          authType: 'basic' as const,
          secretRef: 'env:BASIC_CRED',
          apiKeyHeader: 'x-api-key',
          paginationStrategy: 'link_header' as const,
          pageParam: 'page',
          pageSizeParam: 'limit',
          cursorParam: 'cursor',
          pageSize: 1,
          maxPages: 5,
          recordsPath: 'data',
          idField: 'id',
          entityType: 'item',
          isSynthetic: false,
        },
        { http: linkHttp, secrets: new MapSecretResolver({ 'env:BASIC_CRED': 'user:pass' }) },
      );
      const linkBatches: SourceRecordBatch[] = [];
      for await (const b of connector.fetchRecords(linkCtx)) linkBatches.push(b);
      expect(linkBatches).toHaveLength(2);

      // 304 Not Modified yields 0 batches
      const etagBatches: SourceRecordBatch[] = [];
      for await (const b of connector.fetchRecords(
        {
          ...linkCtx,
          config: { ...linkCtx.config, endpointPath: '/etag-check', authType: 'bearer_token' as const },
        },
        { etag: '"v1"' },
      )) {
        etagBatches.push(b);
      }
      expect(etagBatches).toHaveLength(0);
    });

    it('covers CSV, JSON, and Webhook validation, testConnection, and error branches', async () => {
      const csv = new CsvFileConnector();
      const validCsvCtx = makeContext({
        delimiter: ',',
        quote: '"',
        hasHeader: true,
        trim: true,
        skipEmptyLines: true,
        batchSize: 50,
        idField: 'id',
        entityType: 'rec',
        isSynthetic: true,
      });
      expect((await csv.testConnection(validCsvCtx)).connected).toBe(true);
      const emptyCsv: SourceRecordBatch[] = [];
      for await (const b of csv.fetchRecords(validCsvCtx)) emptyCsv.push(b);
      expect(emptyCsv).toHaveLength(0);
      expect((await csv.testConnection(makeContext({ ...validCsvCtx.config, batchSize: 0 }))).connected).toBe(
        false,
      );

      const json = new JsonFileConnector();
      const validJsonCtx = makeContext({
        format: 'json' as const,
        batchSize: 50,
        idField: 'id',
        entityType: 'rec',
        isSynthetic: true,
      });
      expect((await json.testConnection(validJsonCtx)).connected).toBe(true);
      expect(
        (await json.testConnection(makeContext({ ...validJsonCtx.config, batchSize: 0 }))).connected,
      ).toBe(false);
      await expect(async () => {
        for await (const b of json.fetchRecords(
          makeContext({ ...validJsonCtx.config, content: '{invalid-json' }),
        )) {
          expect(b).toBeUndefined();
        }
      }).rejects.toMatchObject({ code: 'PARSE_ERROR' });

      const wh = new WebhookReceiverConnector();
      const badWhCtx = makeContext({
        secretRef: 'https://bad-secret',
        toleranceSeconds: 300,
        maxPayloadBytes: 2048,
        entityType: 'evt',
        idField: 'id',
        isSynthetic: true,
      });
      expect((await wh.testConnection(badWhCtx)).connected).toBe(false);
      const okWhCtx = makeContext(
        {
          secretRef: 'env:WH_OK',
          toleranceSeconds: 300,
          maxPayloadBytes: 1024,
          entityType: 'evt',
          idField: 'id',
          allowedEventTypes: ['ticket.created'],
          isSynthetic: true,
        },
        { secrets: new MapSecretResolver({ 'env:WH_OK': 'wh-sec' }) },
      );
      expect((await wh.discoverSchema(okWhCtx)).sampleRecordCount).toBe(0);
      const whIter: SourceRecordBatch[] = [];
      for await (const b of wh.fetchRecords(okWhCtx)) whIter.push(b);
      expect(whIter).toHaveLength(0);

      // Oversized webhook rejected
      await expect(
        wh.ingestWebhookPayload(okWhCtx, 'x'.repeat(2048), {
          signature: 'sha256=00',
          timestamp: '100',
          deliveryId: 'd-big',
        }),
      ).rejects.toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });

      // Invalid webhook JSON, disallowed event type, array payload, missing secret, bad headers
      const nowSec = Math.floor(Date.now() / 1000);
      const badJson = '{oops';
      await expect(
        wh.ingestWebhookPayload(okWhCtx, badJson, {
          signature: computeWebhookSignature('wh-sec', nowSec, badJson),
          timestamp: String(nowSec),
          deliveryId: 'deliv-bad-json',
        }),
      ).rejects.toMatchObject({ code: 'PARSE_ERROR' });

      const disallowed = JSON.stringify({ eventType: 'evil.event', id: '1' });
      await expect(
        wh.ingestWebhookPayload(okWhCtx, disallowed, {
          signature: computeWebhookSignature('wh-sec', nowSec, disallowed),
          timestamp: String(nowSec),
          deliveryId: 'deliv-disallowed',
        }),
      ).rejects.toMatchObject({ code: 'SCHEMA_INVALID' });

      const arrPayload = JSON.stringify([{ id: 'arr-1', timestamp: '2026-12-14T00:00:00Z' }]);
      const arrResult = await wh.ingestWebhookPayload(okWhCtx, arrPayload, {
        signature: computeWebhookSignature('wh-sec', nowSec, arrPayload),
        timestamp: String(nowSec),
        deliveryId: 'deliv-arr-1',
        eventType: 'ticket.created',
      });
      expect(arrResult.batch.records).toHaveLength(1);

      const singleObjPayload = JSON.stringify({ eventType: 'ticket.created', id: 'single-1' });
      const singleRes = await wh.ingestWebhookPayload(okWhCtx, singleObjPayload, {
        signature: computeWebhookSignature('wh-sec', nowSec, singleObjPayload),
        timestamp: String(nowSec),
        deliveryId: 'deliv-single-1',
      });
      expect(singleRes.batch.records[0]?.externalId).toBe('single-1');

      const missingSecCtx = makeContext(okWhCtx.config, { secrets: new MapSecretResolver({}) });
      expect((await wh.testConnection(missingSecCtx)).connected).toBe(false);
      await expect(
        wh.ingestWebhookPayload(missingSecCtx, singleObjPayload, {
          signature: 'sha256=00',
          timestamp: String(nowSec),
          deliveryId: 'deliv-nosec',
        }),
      ).rejects.toMatchObject({ code: 'AUTH_FAILED' });

      // CSV without header + malformed CSV + invalid JSON NDJSON line + simulated server work-orders + 401/404
      const noHeaderCsv = makeContext({
        ...validCsvCtx.config,
        hasHeader: false,
        content: 'v1,v2\nv3,v4',
      });
      const noHeaderBatches: SourceRecordBatch[] = [];
      for await (const b of csv.fetchRecords(noHeaderCsv)) noHeaderBatches.push(b);
      expect(noHeaderBatches[0]?.records[0]?.payload).toHaveProperty('col_0', 'v1');

      await expect(async () => {
        for await (const b of json.fetchRecords(
          makeContext({ ...validJsonCtx.config, format: 'ndjson' as const, content: 'not-json' }),
        )) {
          expect(b).toBeUndefined();
        }
      }).rejects.toMatchObject({ code: 'PARSE_ERROR' });

      const srv = await startSimulatedMunicipalHttpServer({
        metroCode: 'CPT',
        apiKey: 'cpt-key',
        recordCount: 16,
      });
      try {
        const res401 = await fetch(`${srv.baseUrl}/health`);
        expect(res401.status).toBe(401);
        const res404 = await fetch(`${srv.baseUrl}/unknown`, { headers: { 'x-api-key': 'cpt-key' } });
        expect(res404.status).toBe(404);
        const resWo = await fetch(`${srv.baseUrl}/api/v1/work-orders?page=1&pageSize=5`, {
          headers: { 'x-api-key': 'cpt-key' },
        });
        expect(resWo.status).toBe(200);
        expect(srv.getRequestCount()).toBe(3);
      } finally {
        await srv.close();
      }

      // Streamed JSON & non-array schema error + REST offset & custom_header branches
      const streamedJsonBatches: SourceRecordBatch[] = [];
      for await (const b of json.fetchRecords(
        makeContext({
          ...validJsonCtx.config,
          streamFactory: () =>
            Readable.from([JSON.stringify({ id: 'single-obj', updatedAt: '2026-12-01T00:00:00Z' })]),
          updatedAtField: 'updatedAt',
        }),
      )) {
        streamedJsonBatches.push(b);
      }
      expect(streamedJsonBatches[0]?.records[0]?.externalId).toBe('single-obj');

      await expect(async () => {
        for await (const b of json.fetchRecords(
          makeContext({ ...validJsonCtx.config, recordsPath: 'missing.path', content: '{"a":1}' }),
        )) {
          expect(b).toBeUndefined();
        }
      }).rejects.toMatchObject({ code: 'SCHEMA_INVALID' });

      const offsetHttp = new SsrfSafeHttpClient({
        connectorKey: 'rest-offset',
        allowedHosts: ['api.example.gov.za'],
        dnsLookupImpl: () => Promise.resolve([{ address: '196.25.1.10', family: 4 }]),
        fetchImpl: () =>
          Promise.resolve(new Response(JSON.stringify({ data: [{ id: 'o1' }] }), { status: 200 })),
      });
      const offsetCtx = makeContext(
        {
          baseUrl: 'https://api.example.gov.za',
          endpointPath: '/items',
          allowedHosts: ['api.example.gov.za'],
          authType: 'custom_header' as const,
          secretRef: 'env:CUSTOM_KEY',
          customHeaderName: 'x-muni-token',
          apiKeyHeader: 'x-api-key',
          paginationStrategy: 'offset' as const,
          pageParam: 'offset',
          pageSizeParam: 'limit',
          cursorParam: 'cursor',
          pageSize: 10,
          maxPages: 2,
          recordsPath: 'data',
          idField: 'id',
          entityType: 'item',
          isSynthetic: false,
        },
        { http: offsetHttp, secrets: new MapSecretResolver({ 'env:CUSTOM_KEY': 'tok-123' }) },
      );
      const offsetBatches: SourceRecordBatch[] = [];
      for await (const b of new RestApiConnector().fetchRecords(offsetCtx)) offsetBatches.push(b);
      expect(offsetBatches).toHaveLength(1);
    });
  });
});
