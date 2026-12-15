import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ConnectControlTowerReportsPanel } from './ConnectControlTowerReportsPanel';

function mockResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(typeof body === 'string' ? body : JSON.stringify(body)),
    blob: () => Promise.resolve(new Blob([typeof body === 'string' ? body : JSON.stringify(body)])),
  } as unknown as Response;
}

describe('ConnectControlTowerReportsPanel (M360 Connect Phase 3 Sprint 6)', () => {
  it('renders the §25 Integration Control Tower KPIs, synthetic banner, methodology table, and SSE live snapshot', async () => {
    const mockFetch = ((url: string, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? init.body : '';

      if (url.includes('/api/v1/connect/events/stream')) {
        return Promise.resolve(
          mockResponse(
            'event: connected\ndata: {"tenantSlug":"demo-a"}\n\n' +
              'id: 42\nevent: connect_event\ndata: {"seq":"42","eventType":"connect.report_requested","objectType":"ExportJob","objectId":"11111111-2222-3333-4444-555555555555","occurredAt":"2026-12-14T18:00:00Z"}\n\n',
          ),
        );
      }

      if (body.includes('ConnectIntegrationControlTower')) {
        return Promise.resolve(
          mockResponse({
            data: {
              integrationControlTower: {
                generatedAt: '2026-12-14T18:00:00Z',
                dataOriginFilter: 'all',
                containsSyntheticData: true,
                containsLiveData: false,
                registeredSourceSystems: 4,
                activeConnectors: 5,
                healthyConnectors: 4,
                degradedConnectors: 1,
                failedConnectors: 0,
                lateConnectors: 0,
                pausedConnectors: 0,
                lastSuccessfulSyncAt: '2026-12-14T17:55:00Z',
                maxFreshnessLagSeconds: 300,
                transactionsReceived: 1250,
                transactionsProcessed: 1240,
                rejectedRecords: 10,
                pendingTransactions: 0,
                reconciliationRatePct: 96.4,
                matchedTransactions: 964,
                missingTransactions: 18,
                potentialDuplicates: 8,
                staleTransactions: 6,
                statusMismatches: 4,
                pendingSynchronisation: 12,
                insufficientDataCount: 0,
                openExceptions: 14,
                criticalExceptions: 2,
                overdueExceptions: 3,
                awaitingVerificationExceptions: 4,
                slaTotalClocks: 20,
                slaMetOrOnTrackClocks: 18,
                slaBreachedClocks: 2,
                slaCompliancePct: 90.0,
                activeEscalations: 2,
                floodSuppressedEscalations: 1,
                syntheticConnectorCount: 5,
                liveConnectorCount: 0,
                connectors: [
                  {
                    connectorId: 'c1',
                    connectorCode: 'synth-crm-sync',
                    connectorName: 'NMA Simulated CRM Sync',
                    connectorType: 'simulated_crm',
                    connectorStatus: 'simulated',
                    sourceSystemId: 's1',
                    sourceSystemCode: 'synth-crm',
                    sourceSystemName: 'SynthCRM',
                    department: 'Customer Care',
                    effectiveHealthStatus: 'healthy',
                    circuitState: 'closed',
                    consecutiveFailures: 0,
                    expectedFreshnessMinutes: 60,
                    freshnessLagSeconds: 300,
                    lastSyncedAt: '2026-12-14T17:55:00Z',
                    lastSuccessfulSyncAt: '2026-12-14T17:55:00Z',
                    lastHealthCheckAt: '2026-12-14T17:58:00Z',
                    lastLatencyMs: 12,
                    lastMessage: 'OK',
                    schemaDriftDetected: false,
                    isSynthetic: true,
                  },
                ],
                methodology: [
                  {
                    metricCode: 'connect.reconciliation_rate_pct',
                    label: 'Reconciliation Rate (%)',
                    formula: 'matched / (matched + unmatched + duplicates + stale + status_mismatch) * 100',
                    sourceTables: ['tenant.reconciliation_result'],
                    caveat: 'Excludes pending_synchronisation within grace period.',
                  },
                ],
              },
            },
          }),
        );
      }

      return Promise.resolve(mockResponse({ data: {} }));
    }) as unknown as typeof fetch;

    render(
      <ConnectControlTowerReportsPanel
        mode="control_tower"
        apiUrl="http://127.0.0.1:36400/graphql"
        accessToken="tok-demo"
        tenantSlug="demo-a"
        sourceSystems={[{ id: 's1', code: 'synth-crm', name: 'SynthCRM' }]}
        fetchImpl={mockFetch}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('96.40%')).toBeInTheDocument();
    });

    expect(screen.getByText(/Synthetic Demonstration Data Included/i)).toBeInTheDocument();
    expect(screen.getByText('Reconciliation Rate (%)')).toBeInTheDocument();
    expect(screen.getByText('90.00%')).toBeInTheDocument();
    expect(screen.getByText('NMA Simulated CRM Sync')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Check Live Event Stream/i }));

    await waitFor(() => {
      expect(screen.getByText('connect.report_requested')).toBeInTheDocument();
    });
  });

  it('queues Connect operational assurance reports and renders audit history in reports mode', async () => {
    const requestedPayloads: string[] = [];
    const mockFetch = ((_url: string, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? init.body : '';
      requestedPayloads.push(body);

      if (body.includes('ConnectRequestReport')) {
        return Promise.resolve(
          mockResponse({
            data: {
              requestConnectReport: {
                id: 'rpt-new-1234',
                dataset: 'connect_control_tower_executive',
                format: 'xlsx',
                status: 'queued',
                requestedBy: 'admin-a',
                documentId: null,
                rowCount: null,
                errorSummary: null,
                downloadPath: null,
                createdAt: '2026-12-14T18:10:00Z',
                completedAt: null,
              },
            },
          }),
        );
      }

      if (body.includes('ConnectReports')) {
        return Promise.resolve(
          mockResponse({
            data: {
              connectReports: {
                edges: [
                  {
                    cursor: 'c1',
                    node: {
                      id: 'rpt-done-1',
                      dataset: 'connect_sla_compliance',
                      format: 'xlsx',
                      status: 'completed',
                      requestedBy: 'admin-a',
                      documentId: 'doc-1',
                      rowCount: 48,
                      errorSummary: null,
                      downloadPath: '/api/v1/connect/reports/rpt-done-1/download',
                      createdAt: '2026-12-14T17:45:00Z',
                      completedAt: '2026-12-14T17:45:05Z',
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'c1' },
              },
            },
          }),
        );
      }

      if (body.includes('ControlTowerAuditEvents')) {
        return Promise.resolve(
          mockResponse({
            data: {
              auditEvents: {
                edges: [
                  {
                    cursor: 'a1',
                    node: {
                      id: 'aud-1',
                      seq: '101',
                      at: '2026-12-14T17:45:00Z',
                      actor: 'admin-a',
                      action: 'connect.report_requested',
                      objectType: 'ExportJob',
                      objectId: 'rpt-done-1',
                      correlationId: 'corr-1',
                      prevHash: '0'.repeat(64),
                      hash: 'a'.repeat(64),
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'a1' },
              },
            },
          }),
        );
      }

      return Promise.resolve(mockResponse({ data: {} }));
    }) as unknown as typeof fetch;

    render(
      <ConnectControlTowerReportsPanel
        mode="reports"
        apiUrl="http://127.0.0.1:36400/graphql"
        accessToken="tok-demo"
        tenantSlug="demo-a"
        sourceSystems={[]}
        fetchImpl={mockFetch}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('connect_sla_compliance')).toBeInTheDocument();
    });
    expect(screen.getByText('connect.report_requested')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Generate Report/i }));

    await waitFor(() => {
      expect(screen.getByText(/Queued report pack "connect_control_tower_executive"/i)).toBeInTheDocument();
    });
    expect(requestedPayloads.some((p) => p.includes('ConnectRequestReport'))).toBe(true);
  });
});
