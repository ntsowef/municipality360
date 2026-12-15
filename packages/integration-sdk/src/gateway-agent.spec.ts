import {
  gatewayConfigSchema,
  IntegrationGatewayAgent,
  MapSecretResolver,
  type GatewayEnvelope,
} from './index.js';

describe('IntegrationGatewayAgent (Phase 3 §9 Secure Private-Network Gateway)', () => {
  const validConfig = {
    gatewayId: 'gw-nma-01',
    tenantSlug: 'demo-a',
    outboundEndpointUrl: 'https://ingest.m360.local/api/v1/connect/hooks/demo-a/crm',
    transportMode: 'mtls' as const,
    allowedSourceHosts: ['crm.internal.nma.local'],
    allowedDestinationHosts: ['ingest.m360.local'],
    signingSecretRef: 'env:M360_GW_HMAC_SECRET',
    clientCertSecretRef: 'vault:m360/gw/mtls-cert',
    readOnlyMode: true as const,
    maxBufferBatches: 10,
    maxBufferBytes: 1024 * 1024,
  };

  it('rejects non-HTTPS endpoints, non-allowlisted destinations, raw secrets, and non-read-only mode', () => {
    expect(
      gatewayConfigSchema.safeParse({
        ...validConfig,
        outboundEndpointUrl: 'http://ingest.m360.local/hook',
      }).success,
    ).toBe(false);

    expect(
      gatewayConfigSchema.safeParse({
        ...validConfig,
        outboundEndpointUrl: 'https://evil.example.com/hook',
      }).success,
    ).toBe(false);

    expect(
      gatewayConfigSchema.safeParse({
        ...validConfig,
        signingSecretRef: 'Bearer raw-secret-token',
      }).success,
    ).toBe(false);

    expect(
      gatewayConfigSchema.safeParse({
        ...validConfig,
        clientCertSecretRef: '-----BEGIN PRIVATE KEY-----',
      }).success,
    ).toBe(false);

    expect(
      gatewayConfigSchema.safeParse({
        ...validConfig,
        readOnlyMode: false,
      }).success,
    ).toBe(false);
  });

  it('forwards immediately when link is healthy, enforces secret resolution, and caps offline buffer', async () => {
    const emptySecrets = new MapSecretResolver({});
    const noSecretAgent = new IntegrationGatewayAgent(validConfig, emptySecrets, () =>
      Promise.resolve({ accepted: true, statusCode: 202 }),
    );
    await expect(
      noSecretAgent.forwardOrBufferBatch({
        deliveryId: 'del-nosecret',
        connectorCode: 'crm',
        sourceHost: 'crm.internal.nma.local',
        records: [],
      }),
    ).rejects.toThrow(/could not be resolved/i);

    const secrets = new MapSecretResolver({ 'env:M360_GW_HMAC_SECRET': 'gateway-test-hmac-key' });
    let mode: 'ok' | 'http503' | 'throw' = 'ok';
    const smallCapAgent = new IntegrationGatewayAgent(
      { ...validConfig, maxBufferBatches: 1 },
      secrets,
      () => {
        if (mode === 'ok') return Promise.resolve({ accepted: true, statusCode: 202 });
        if (mode === 'http503') {
          return Promise.resolve({ accepted: false, statusCode: 503, message: 'Service Unavailable' });
        }
        return Promise.reject(new Error('ECONNRESET'));
      },
    );

    const direct = await smallCapAgent.forwardOrBufferBatch({
      deliveryId: 'del-direct',
      connectorCode: 'crm',
      sourceHost: 'crm.internal.nma.local',
      records: [
        { externalId: 'SR-0', entityType: 'service_request', payload: { ticket: 'SR-0' }, isSynthetic: true },
      ],
    });
    expect(direct.delivered).toBe(true);
    expect(direct.buffered).toBe(false);
    expect(smallCapAgent.getHealth().totalForwardedBatches).toBe(1);

    // HTTP 503 triggers spooling
    mode = 'http503';
    const buffered1 = await smallCapAgent.forwardOrBufferBatch({
      deliveryId: 'del-cap-1',
      connectorCode: 'crm',
      sourceHost: 'crm.internal.nma.local',
      records: [
        { externalId: 'SR-1', entityType: 'service_request', payload: { ticket: 'SR-1' }, isSynthetic: true },
      ],
    });
    expect(buffered1.buffered).toBe(true);
    expect(smallCapAgent.getHealth().lastErrorMessage).toContain('Service Unavailable');

    // Replay while still returning 503 stops cleanly
    expect(await smallCapAgent.replayBufferedBatches()).toEqual({ replayed: 0, remaining: 1 });

    // Replay when link throws stops cleanly
    mode = 'throw';
    expect(await smallCapAgent.replayBufferedBatches()).toEqual({ replayed: 0, remaining: 1 });
    expect(smallCapAgent.getHealth().lastErrorMessage).toContain('ECONNRESET');

    // Exceeding maxBufferBatches throws explicit backpressure error
    await expect(
      smallCapAgent.forwardOrBufferBatch({
        deliveryId: 'del-cap-2',
        connectorCode: 'crm',
        sourceHost: 'crm.internal.nma.local',
        records: [
          {
            externalId: 'SR-2',
            entityType: 'service_request',
            payload: { ticket: 'SR-2' },
            isSynthetic: true,
          },
        ],
      }),
    ).rejects.toThrow(/buffer capacity exceeded/i);
  });

  it('buffers signed batches during temporary WAN outage and replays deterministically on recovery', async () => {
    const secrets = new MapSecretResolver({ 'env:M360_GW_HMAC_SECRET': 'gateway-test-hmac-key' });
    let linkUp = false;
    const received: GatewayEnvelope[] = [];

    const agent = new IntegrationGatewayAgent(validConfig, secrets, (env) => {
      if (!linkUp) {
        return Promise.reject(new Error('ETIMEDOUT: WAN link unavailable'));
      }
      received.push(env);
      return Promise.resolve({ accepted: true, statusCode: 202 });
    });

    // Rejects unallowlisted internal host (anti-SSRF)
    await expect(
      agent.forwardOrBufferBatch({
        deliveryId: 'del-bad',
        connectorCode: 'crm',
        sourceHost: '169.254.169.254',
        records: [],
      }),
    ).rejects.toThrow(/allowlist/i);

    // Outage: batch 1 & batch 2 spooled safely in buffer (duplicate deliveryId deduplicated)
    const r1 = await agent.forwardOrBufferBatch({
      deliveryId: 'del-001',
      connectorCode: 'crm',
      sourceHost: 'crm.internal.nma.local',
      records: [
        { externalId: 'SR-1', entityType: 'service_request', payload: { ticket: 'SR-1' }, isSynthetic: true },
      ],
    });
    expect(r1.delivered).toBe(false);
    expect(r1.buffered).toBe(true);
    expect(r1.envelope.signatureHmacSha256).toMatch(/^[0-9a-f]{64}$/);

    await agent.forwardOrBufferBatch({
      deliveryId: 'del-001',
      connectorCode: 'crm',
      sourceHost: 'crm.internal.nma.local',
      records: [
        { externalId: 'SR-1', entityType: 'service_request', payload: { ticket: 'SR-1' }, isSynthetic: true },
      ],
    });
    expect(agent.getHealth().bufferedBatches).toBe(1);
    expect(agent.getHealth().status).toBe('degraded_buffering');

    // Recover WAN link -> replay delivers exactly 1 batch and returns gateway to healthy!
    linkUp = true;
    const replayed = await agent.replayBufferedBatches();
    expect(replayed).toEqual({ replayed: 1, remaining: 0 });
    expect(received).toHaveLength(1);
    expect(received[0]?.deliveryId).toBe('del-001');
    expect(agent.getHealth().status).toBe('healthy');
    expect(agent.getHealth().totalReplayedBatches).toBe(1);
  });
});
