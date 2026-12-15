import {
  createDefaultConnectorRegistry,
  MapSecretResolver,
  SimulatedBillingConnector,
  SimulatedMeteringConnector,
  SsrfSafeHttpClient,
  type ConnectorContext,
  type SimulatedRevenueConnectorConfig,
} from './index.js';

function makeContext(
  config: Partial<SimulatedRevenueConnectorConfig>,
): ConnectorContext<SimulatedRevenueConnectorConfig> {
  return {
    tenantId: '019b1000-0000-7000-8000-000000000001',
    connectorId: '019b1000-0000-7000-8000-000000000099',
    connectorCode: 'synth-billing-test',
    sourceSystemCode: 'synth-billing',
    correlationId: 'test-corr-rev-s1',
    config: {
      metroCode: 'NMA',
      accountCount: 6,
      batchSize: 10,
      includeInvalidSamples: false,
      simulateOutage: false,
      ...config,
    },
    secrets: new MapSecretResolver({}),
    http: new SsrfSafeHttpClient({ connectorKey: 'test-rev-s1', allowedHosts: [] }),
  };
}

describe('@m360/integration-sdk — SimulatedBillingConnector & SimulatedMeteringConnector', () => {
  it('registers both simulated revenue connectors in the default registry', () => {
    const registry = createDefaultConnectorRegistry();
    expect(registry.has('simulated_billing')).toBe(true);
    expect(registry.has('simulated_metering')).toBe(true);
    expect(registry.get('simulated_billing')).toBeInstanceOf(SimulatedBillingConnector);
    expect(registry.get('simulated_metering')).toBeInstanceOf(SimulatedMeteringConnector);
  });

  it('validates config, tests connection, discovers schema, and streams synthetic billing batches', async () => {
    const billing = new SimulatedBillingConnector();
    const ctx = makeContext({ metroCode: 'CPT', accountCount: 6, batchSize: 10 });

    expect((await billing.validateConfiguration(ctx)).valid).toBe(true);
    expect((await billing.validateConfiguration(makeContext({ accountCount: 1 }))).valid).toBe(false);

    const okConn = await billing.testConnection(ctx);
    expect(okConn.connected).toBe(true);
    expect(okConn.status).toBe('healthy');

    const failConn = await billing.testConnection(makeContext({ simulateOutage: true }));
    expect(failConn.connected).toBe(false);
    expect(failConn.httpStatus).toBe(503);

    const badConn = await billing.testConnection(makeContext({ accountCount: 0 }));
    expect(badConn.connected).toBe(false);

    const schema = await billing.discoverSchema(ctx);
    expect(schema.entityName).toBe('billing_account');
    expect(schema.fields.length).toBeGreaterThan(3);

    let totalRecords = 0;
    for await (const batch of billing.fetchRecords(ctx)) {
      expect(batch.records.every((r) => r.isSynthetic)).toBe(true);
      totalRecords += batch.records.length;
    }
    // 6 accounts + 6 properties + 6 tariff versions = 18 synthetic billing records
    expect(totalRecords).toBe(18);

    await expect(async () => {
      for await (const batch of billing.fetchRecords(makeContext({ simulateOutage: true }))) {
        expect(batch).toBeUndefined();
      }
    }).rejects.toThrow(/unavailable/);
  });

  it('validates config, tests connection, discovers schema, and streams synthetic metering batches', async () => {
    const metering = new SimulatedMeteringConnector();
    const ctx = makeContext({ metroCode: 'JHB', accountCount: 6, batchSize: 5 });

    expect((await metering.validateConfiguration(ctx)).valid).toBe(true);
    expect((await metering.validateConfiguration(makeContext({ accountCount: 1 }))).valid).toBe(false);

    const okConn = await metering.testConnection(ctx);
    expect(okConn.connected).toBe(true);

    const failConn = await metering.testConnection(makeContext({ simulateOutage: true }));
    expect(failConn.connected).toBe(false);

    const badConn = await metering.testConnection(makeContext({ accountCount: 0 }));
    expect(badConn.connected).toBe(false);

    const schema = await metering.discoverSchema(ctx);
    expect(schema.entityName).toBe('meter');

    let totalMeters = 0;
    for await (const batch of metering.fetchRecords(ctx)) {
      expect(batch.records.every((r) => r.entityType === 'meter' && r.isSynthetic)).toBe(true);
      totalMeters += batch.records.length;
    }
    // 5 water meters + 6 electricity meters = 11 synthetic meters
    expect(totalMeters).toBe(11);

    await expect(async () => {
      for await (const batch of metering.fetchRecords(makeContext({ simulateOutage: true }))) {
        expect(batch).toBeUndefined();
      }
    }).rejects.toThrow(/unavailable/);
  });
});
