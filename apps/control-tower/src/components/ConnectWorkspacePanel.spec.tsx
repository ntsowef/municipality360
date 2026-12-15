import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ConnectWorkspacePanel } from './ConnectWorkspacePanel';

function mockResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(typeof body === 'string' ? body : JSON.stringify(body)),
  } as unknown as Response;
}

describe('ConnectWorkspacePanel (M360 Connect Sprint 1)', () => {
  it('renders health overview, source systems, connectors (secretRef only), runs test/sync, and ingests CSV to Bronze', async () => {
    const calls: { url: string; body: string }[] = [];

    const mockFetch = ((url: string, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? init.body : '';
      calls.push({ url, body });

      if (url.endsWith('/api/v1/connect/ingest/file')) {
        return Promise.resolve(
          mockResponse({
            executionId: 'exec-csv-1',
            status: 'completed',
            duplicate: false,
            recordsReceived: 2,
            recordsStored: 2,
            batchesProcessed: 1,
            schemaDriftDetected: false,
            bronzeObjectKeys: ['tenants/t1/bronze/connect/synth-crm-csv-drop/file.csv.gz'],
          }),
        );
      }

      if (body.includes('ConnectIntegrationHealth')) {
        return Promise.resolve(
          mockResponse({
            data: {
              integrationHealth: {
                totalSourceSystems: 2,
                totalConnectors: 3,
                activeConnectors: 3,
                healthyConnectors: 2,
                degradedConnectors: 0,
                failingConnectors: 0,
                lateConnectors: 1,
                pausedConnectors: 0,
                executionsLast24h: 4,
                failedExecutionsLast24h: 0,
                recordsReceivedLast24h: 120,
                recordsRejectedLast24h: 0,
                syntheticConnectors: 3,
                liveConnectors: 0,
                connectors: [
                  {
                    connectorId: 'conn-1',
                    connectorCode: 'synth-crm-sync',
                    connectorName: 'NMA Simulated CRM Sync',
                    connectorType: 'simulated_crm',
                    connectorStatus: 'simulated',
                    sourceSystemId: 'sys-1',
                    sourceSystemCode: 'synth-crm',
                    sourceSystemName: 'NMA Simulated CRM (SynthCRM)',
                    department: 'Customer Care',
                    effectiveHealthStatus: 'healthy',
                    circuitState: 'closed',
                    consecutiveFailures: 0,
                    expectedFreshnessMinutes: 60,
                    freshnessLagSeconds: 120,
                    lastSyncedAt: '2026-12-14T08:00:00Z',
                    lastSuccessfulSyncAt: '2026-12-14T08:00:00Z',
                    lastHealthCheckAt: '2026-12-14T08:01:00Z',
                    lastLatencyMs: 14,
                    lastMessage: 'Simulated CRM online',
                    schemaDriftDetected: false,
                    isSynthetic: true,
                  },
                ],
              },
            },
          }),
        );
      }

      if (body.includes('ConnectSourceSystems')) {
        return Promise.resolve(
          mockResponse({
            data: {
              sourceSystems: {
                edges: [
                  {
                    cursor: 'c1',
                    node: {
                      id: 'sys-1',
                      code: 'synth-crm',
                      name: 'NMA Simulated CRM (SynthCRM)',
                      orgUnitId: null,
                      municipalEntity: 'Metro Core',
                      department: 'Customer Care',
                      category: 'crm',
                      vendor: 'Municipal360 Synthetic',
                      systemVersion: '1.0-sim',
                      environment: 'simulated',
                      description: 'Synthetic CRM',
                      businessOwner: 'Customer Services',
                      technicalOwner: 'ICT Integrations',
                      authoritativeDomains: ['service_requests'],
                      integrationMethods: ['rest_api', 'webhook'],
                      dataClassification: 'internal',
                      operationalStatus: 'simulated',
                      readOnlyMode: true,
                      authorisationRef: null,
                      isSynthetic: true,
                      version: 1,
                      createdAt: '2026-12-14T07:00:00Z',
                      updatedAt: '2026-12-14T07:00:00Z',
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'c1' },
              },
            },
          }),
        );
      }

      if (body.includes('ConnectConnectors')) {
        return Promise.resolve(
          mockResponse({
            data: {
              connectors: {
                edges: [
                  {
                    cursor: 'k1',
                    node: {
                      id: 'conn-1',
                      sourceSystemId: 'sys-1',
                      sourceSystemCode: 'synth-crm',
                      sourceSystemName: 'NMA Simulated CRM (SynthCRM)',
                      code: 'synth-crm-csv-drop',
                      name: 'NMA CRM CSV Drop',
                      connectorType: 'csv_file',
                      status: 'simulated',
                      dataFormat: 'csv',
                      targetEntity: 'service_request',
                      expectedFreshnessMinutes: 1440,
                      readOnly: true,
                      lastSyncedAt: '2026-12-14T08:00:00Z',
                      lastSuccessfulSyncAt: '2026-12-14T08:00:00Z',
                      lastHealthCheckAt: '2026-12-14T08:01:00Z',
                      lastHealthStatus: 'healthy',
                      consecutiveFailures: 0,
                      circuitState: 'closed',
                      circuitOpenedAt: null,
                      isSynthetic: true,
                      version: 1,
                      activeConfiguration: {
                        id: 'cfg-1',
                        version: 1,
                        configJson: { delimiter: ',' },
                        configSha256: 'a'.repeat(64),
                        allowedHosts: [],
                        timeoutMs: 15000,
                        maxRetries: 3,
                        backoffBaseMs: 500,
                        rateLimitPerMinute: 120,
                        circuitBreakerThreshold: 5,
                        circuitBreakerCooldownMs: 60000,
                        isActive: true,
                        createdBy: 'seed',
                        effectiveFrom: '2026-12-14T07:00:00Z',
                      },
                      activeCredentialRef: {
                        id: 'cred-1',
                        authType: 'api_key',
                        secretRef: 'env:M360_DEMO_CRM_KEY',
                        headerName: 'x-api-key',
                        rotationPolicyDays: 90,
                        lastRotatedAt: null,
                        expiresAt: null,
                        isActive: true,
                      },
                      schedule: {
                        id: 'sch-1',
                        cronExpression: '0 */6 * * *',
                        timezone: 'Africa/Johannesburg',
                        syncMode: 'incremental',
                        enabled: false,
                        version: 1,
                      },
                      checkpoint: null,
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'k1' },
              },
            },
          }),
        );
      }

      if (body.includes('ConnectSyncExecutions')) {
        return Promise.resolve(
          mockResponse({
            data: {
              syncExecutions: {
                edges: [
                  {
                    cursor: 'e1',
                    node: {
                      id: 'exec-1',
                      connectorId: 'conn-1',
                      triggerType: 'manual',
                      status: 'completed',
                      idempotencyKey: 'idem-1',
                      correlationId: 'corr-1',
                      requestedBy: 'op-a',
                      startedAt: '2026-12-14T08:00:00Z',
                      finishedAt: '2026-12-14T08:00:02Z',
                      durationMs: 210,
                      recordsReceived: 30,
                      recordsStored: 30,
                      recordsRejected: 0,
                      batchesProcessed: 1,
                      bytesReceived: '4096',
                      bronzeObjectKeys: ['tenants/t1/bronze/connect/batch-0000.json.gz'],
                      schemaHash: 'b'.repeat(64),
                      schemaDriftDetected: false,
                      errorCategory: null,
                      errorSummary: null,
                      attemptNumber: 1,
                      replayedFromExecutionId: null,
                      isSynthetic: true,
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'e1' },
              },
            },
          }),
        );
      }

      if (body.includes('ConnectIntegrationEvents')) {
        return Promise.resolve(
          mockResponse({
            data: {
              integrationEvents: {
                edges: [],
                pageInfo: { hasNextPage: false, endCursor: null },
              },
            },
          }),
        );
      }

      if (body.includes('ConnectTestConnector')) {
        return Promise.resolve(
          mockResponse({
            data: {
              testConnector: {
                connectorId: 'conn-1',
                connectorCode: 'synth-crm-sync',
                connected: true,
                status: 'healthy',
                latencyMs: 11,
                httpStatus: 200,
                circuitState: 'closed',
                message: 'Simulated CRM online (8 metros available)',
                checkedAt: '2026-12-14T08:05:00Z',
              },
            },
          }),
        );
      }

      if (body.includes('ConnectStartSynchronization')) {
        return Promise.resolve(
          mockResponse({
            data: {
              startSynchronization: {
                id: 'exec-new-99',
                connectorId: 'conn-1',
                triggerType: 'manual',
                status: 'queued',
                idempotencyKey: 'idem-99',
                startedAt: '2026-12-14T08:06:00Z',
                isSynthetic: true,
              },
            },
          }),
        );
      }

      return Promise.resolve(mockResponse({ data: {} }));
    }) as unknown as typeof fetch;

    render(
      <ConnectWorkspacePanel
        apiUrl="http://localhost:4000/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        permissions={['connect:read', 'connect:manage', 'connect:sync']}
        licensedFeatures={['connect.connector_health', 'connect.ingestion_pipelines']}
        fetchImpl={mockFetch}
      />,
    );

    // Health KPI cards & connector row render
    await waitFor(() => {
      expect(screen.getByText(/2 healthy/i)).toBeInTheDocument();
      expect(screen.getByText('NMA Simulated CRM Sync')).toBeInTheDocument();
    });

    // Test Connection button invokes testConnector mutation
    fireEvent.click(screen.getByRole('button', { name: /^Test$/i }));
    await waitFor(() => {
      expect(screen.getByText(/Connection test \[synth-crm-sync\]: HEALTHY/i)).toBeInTheDocument();
    });

    // Start Sync button invokes startSynchronization mutation
    fireEvent.click(screen.getByRole('button', { name: /^Sync$/i }));
    await waitFor(() => {
      expect(screen.getByText(/Queued incremental synchronisation/i)).toBeInTheDocument();
    });

    // Switch to Source Systems tab
    fireEvent.click(screen.getByRole('tab', { name: /Source Systems/i }));
    await waitFor(() => {
      expect(screen.getByText('READ-ONLY')).toBeInTheDocument();
      expect(screen.getByText('service_requests')).toBeInTheDocument();
    });

    // Switch to Connectors & Config tab — shows secretRef, never raw secrets
    fireEvent.click(screen.getByRole('tab', { name: /Connectors & Config/i }));
    await waitFor(() => {
      expect(screen.getByText('env:M360_DEMO_CRM_KEY')).toBeInTheDocument();
      expect(screen.getByText(/Symbolic reference only — never raw secret/i)).toBeInTheDocument();
    });

    // Switch to Sync History & File Ingest tab and submit CSV upload
    fireEvent.click(screen.getByRole('tab', { name: /Sync History & File Ingest/i }));
    await waitFor(() => {
      expect(screen.getByText(/CSV \/ JSON \/ NDJSON File Ingestion/i)).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Ingest to Bronze/i }));
    await waitFor(() => {
      expect(screen.getByText(/Ingested 2 CSV record\(s\) into Bronze storage/i)).toBeInTheDocument();
    });

    expect(calls.some((c) => c.url.endsWith('/api/v1/connect/ingest/file'))).toBe(true);
  });
});
