import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ResearchSourcesPanel } from './ResearchSourcesPanel';

function mockResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

describe('ResearchSourcesPanel (Phase 2 Sprint 1 Data Sources, Datasets & Import Jobs)', () => {
  it('renders registered public data sources with SSRF hosts, POPIA-blocked datasets, and bounded CSV import trigger', async () => {
    const mockFetch = ((_url: string, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? init.body : '';

      if (body.includes('ResearchDataSources')) {
        return Promise.resolve(
          mockResponse({
            data: {
              researchDataSources: {
                edges: [
                  {
                    cursor: 'nt',
                    node: {
                      id: 'src-1',
                      code: 'nt_municipal_finance_api',
                      name: 'National Treasury Municipal Finance Data API',
                      publishingOrganisation: 'National Treasury of South Africa',
                      category: 'public_finance',
                      baseUrl: 'https://municipaldata.treasury.gov.za/api',
                      allowedHosts: ['municipaldata.treasury.gov.za'],
                      dataFormat: 'JSON / CSV',
                      integrationType: 'rest_api',
                      authType: 'none',
                      secretRef: null,
                      publicationFrequency: 'Quarterly (S71) & Annual (AFS)',
                      enabled: true,
                      lastSuccessfulImportAt: '2026-12-13T08:00:00Z',
                      lastAttemptedImportAt: '2026-12-13T08:00:00Z',
                      lastAvailablePeriod: 'FY2024',
                      consecutiveFailures: 0,
                      lastErrorMessage: null,
                      ownershipClass: 'public_attributed',
                      usageTerms: 'Attribution required.',
                      dataQualityNotes: 'Line items and subtotals are mixed.',
                      syncScheduleCron: '0 2 * * *',
                      autoIncrementalSync: true,
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'nt' },
              },
            },
          }),
        );
      }

      if (body.includes('ResearchDatasets')) {
        return Promise.resolve(
          mockResponse({
            data: {
              researchDatasets: {
                edges: [
                  {
                    cursor: 'officials',
                    node: {
                      id: 'ds-off',
                      dataSourceId: 'src-1',
                      dataSourceCode: 'nt_municipal_finance_api',
                      code: 'officials',
                      name: 'Municipal Officials',
                      description: null,
                      category: 'excluded_personal_data',
                      schemaVersion: 'v1',
                      format: 'json',
                      updateCycle: 'unknown',
                      enabled: false,
                      isBlocked: true,
                      blockReason: 'Permanently excluded under POPIA personal-data minimisation.',
                      availablePeriodsJson: null,
                      dimensionsJson: null,
                      measuresJson: null,
                      lastSyncedAt: '2026-12-13T08:00:00Z',
                      lastAvailablePeriod: null,
                    },
                  },
                  {
                    cursor: 'repmaint_v2',
                    node: {
                      id: 'ds-rm',
                      dataSourceId: 'src-1',
                      dataSourceCode: 'nt_municipal_finance_api',
                      code: 'repmaint_v2',
                      name: 'Repairs and Maintenance (v2)',
                      description: null,
                      category: 'public_finance_v2',
                      schemaVersion: 'v2',
                      format: 'json/csv',
                      updateCycle: 'quarter',
                      enabled: true,
                      isBlocked: false,
                      blockReason: null,
                      availablePeriodsJson: [
                        { financialYearEnd: 2023, amountType: 'AUDA', periodLength: 'year' },
                      ],
                      dimensionsJson: ['demarcation', 'item'],
                      measuresJson: ['amount'],
                      lastSyncedAt: '2026-12-13T08:00:00Z',
                      lastAvailablePeriod: 'FY2024',
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'repmaint_v2' },
              },
            },
          }),
        );
      }

      if (body.includes('ResearchImportJobs')) {
        return Promise.resolve(
          mockResponse({
            data: {
              researchImportJobs: {
                edges: [
                  {
                    cursor: 'j1',
                    node: {
                      id: 'job-12345678',
                      dataSourceCode: 'nt_municipal_finance_api',
                      datasetCode: 'repmaint_v2',
                      batchId: 'b-1',
                      importMode: 'bulk_csv',
                      status: 'completed',
                      demarcationCodes: ['JHB', 'CPT'],
                      financialYears: [2023],
                      checkpointJson: { completedSlices: ['2023:JHB', '2023:CPT'] },
                      recordsExtracted: 32,
                      recordsLoaded: 32,
                      recordsRejected: 0,
                      attemptCount: 1,
                      cancelRequested: false,
                      correlationId: 'corr-1',
                      requestedBy: 'plat-admin',
                      startedAt: '2026-12-13T08:00:00Z',
                      finishedAt: '2026-12-13T08:00:05Z',
                      errorMessage: null,
                      createdAt: '2026-12-13T08:00:00Z',
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'j1' },
              },
            },
          }),
        );
      }

      if (body.includes('StartResearchImport')) {
        return Promise.resolve(
          mockResponse({
            data: {
              startResearchImport: {
                id: 'job-87654321',
                dataSourceCode: 'nt_municipal_finance_api',
                datasetCode: 'repmaint_v2',
                importMode: 'bulk_csv',
                status: 'queued',
                demarcationCodes: ['JHB'],
                financialYears: [2023],
                createdAt: '2026-12-13T09:00:00Z',
              },
            },
          }),
        );
      }

      if (body.includes('ResearchIngestionMetrics')) {
        return Promise.resolve(
          mockResponse({
            data: {
              researchIngestionMetrics: {
                totalSources: 9,
                enabledSources: 6,
                healthySources: 6,
                totalDatasets: 12,
                activeDatasets: 11,
                blockedDatasets: 1,
                totalSilverRows: '993084',
                openRejectedRecords: 1,
                totalImportJobs: 2,
                completedImportJobs: 2,
                failedImportJobs: 0,
              },
            },
          }),
        );
      }

      if (body.includes('ResearchRejectedRecords')) {
        return Promise.resolve(
          mockResponse({
            data: {
              researchRejectedRecords: {
                edges: [
                  {
                    cursor: 'rej-1',
                    node: {
                      id: 'rej-1',
                      batchId: 'b-1',
                      jobId: 'job-12345678',
                      cube: 'repmaint_v2',
                      rowRef: 'csv1:42',
                      reasonCode: 'INVALID_DECIMAL_VALUE',
                      reasonDetail: 'Non-numeric amount "N/A"',
                      rawPayloadJson: { amount: 'N/A' },
                      status: 'open',
                      triagedBy: null,
                      triagedAt: null,
                      triageNotes: null,
                      quarantinedAt: '2026-12-13T08:05:00Z',
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'rej-1' },
              },
            },
          }),
        );
      }

      if (body.includes('ResearchFinancialPeriods')) {
        return Promise.resolve(
          mockResponse({
            data: {
              researchFinancialPeriods: [
                {
                  id: 'fp-1',
                  financialYearEnd: 2023,
                  periodLength: 'year',
                  financialPeriod: 2023,
                  periodLabel: 'FY2022/23 Annual',
                  startDate: '2022-07-01',
                  endDate: '2023-06-30',
                  quarterNumber: null,
                  isAnnual: true,
                  isAuditAdjustment: false,
                },
              ],
            },
          }),
        );
      }

      if (body.includes('TriggerIncrementalSync')) {
        return Promise.resolve(
          mockResponse({
            data: {
              triggerIncrementalSync: {
                jobId: 'ds-delta-nt-1',
                queue: 'ingest',
                jobName: 'research.data_source.incremental_sync',
              },
            },
          }),
        );
      }

      if (body.includes('TriageRejectedRecord')) {
        return Promise.resolve(
          mockResponse({
            data: {
              triageRejectedRecord: {
                id: 'rej-1',
                status: 'dismissed',
                triagedBy: 'plat-admin',
                triagedAt: '2026-12-13T09:10:00Z',
                triageNotes: 'Dismissed after review.',
              },
            },
          }),
        );
      }

      return Promise.resolve(mockResponse({ data: {} }));
    }) as unknown as typeof fetch;

    render(
      <ResearchSourcesPanel
        apiUrl="http://127.0.0.1:36400/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        canManagePipeline={true}
        fetchImpl={mockFetch}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('National Treasury Municipal Finance Data API')).toBeInTheDocument();
      expect(screen.getByText('municipaldata.treasury.gov.za')).toBeInTheDocument();
      expect(screen.getByText('Active Silver Facts')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Incremental Delta Sync/i }));
    await waitFor(() => {
      expect(screen.getByText(/Queued incremental delta sync/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('tab', { name: /Datasets/i }));
    await waitFor(() => {
      expect(screen.getByText('POPIA Blocked')).toBeInTheDocument();
      expect(screen.getByText('repmaint_v2')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('tab', { name: /Import Jobs/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Start Bounded Import/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Start Bounded Import/i }));
    await waitFor(() => {
      expect(screen.getByText(/Queued bulk_csv import job/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('tab', { name: /Quarantine/i }));
    await waitFor(() => {
      expect(screen.getByText('INVALID_DECIMAL_VALUE')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Dismiss/i }));
    await waitFor(() => {
      expect(screen.getByText(/Quarantined record marked as dismissed/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('tab', { name: /Periods/i }));
    await waitFor(() => {
      expect(screen.getByText('FY2022/23 Annual')).toBeInTheDocument();
    });
  });
});
