import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ConnectCanonicalQualityPanel } from './ConnectCanonicalQualityPanel';
import { ConnectSchemaMappingPanel } from './ConnectSchemaMappingPanel';

function jsonResponse(payload: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve(payload),
    text: () => Promise.resolve(JSON.stringify(payload)),
  } as unknown as Response;
}

describe('Phase 3 Sprint 2 M360 Connect Control Tower Panels', () => {
  it('renders Schema Registry versions and runs side-effect-free Mapping Preview', async () => {
    const fetchMock: jest.MockedFunction<typeof fetch> = jest.fn(
      (_url: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as { query?: string };
        const q = body.query ?? '';
        if (q.includes('sourceSchemas')) {
          return Promise.resolve(
            jsonResponse({
              data: {
                sourceSchemas: {
                  edges: [
                    {
                      cursor: 'c1',
                      node: {
                        id: 'sch-1',
                        sourceSystemId: 'ss-1',
                        sourceSystemCode: 'synth-crm',
                        sourceSystemName: 'NMA Simulated CRM',
                        code: 'synth-crm-service-request',
                        entityName: 'service_request',
                        description: 'Synthetic CRM schema',
                        activeVersionNumber: 1,
                        status: 'active',
                        isSynthetic: true,
                        createdAt: '2026-12-14T08:00:00Z',
                        updatedAt: '2026-12-14T08:00:00Z',
                        versions: [
                          {
                            id: 'sv-1',
                            sourceSchemaId: 'sch-1',
                            versionNumber: 1,
                            schemaHash: 'a'.repeat(64),
                            fieldsJson: [{ name: 'ticket_no', dataType: 'string', required: true }],
                            compatibilityMode: 'backward',
                            compatibilityReportJson: null,
                            status: 'active',
                            effectiveFrom: '2026-12-14T08:00:00Z',
                            effectiveTo: null,
                            createdBy: 'seed',
                            activatedBy: 'seed',
                            activatedAt: '2026-12-14T08:00:00Z',
                            createdAt: '2026-12-14T08:00:00Z',
                          },
                        ],
                      },
                    },
                  ],
                  pageInfo: { hasNextPage: false, endCursor: 'c1' },
                },
              },
            }),
          );
        }
        if (q.includes('mappingDefinitions')) {
          return Promise.resolve(
            jsonResponse({
              data: {
                mappingDefinitions: {
                  edges: [
                    {
                      cursor: 'm1',
                      node: {
                        id: 'map-1',
                        sourceSystemId: 'ss-1',
                        sourceSystemCode: 'synth-crm',
                        sourceSystemName: 'NMA Simulated CRM',
                        sourceSchemaId: 'sch-1',
                        code: 'synth-crm-to-service-request',
                        name: 'SynthCRM → Canonical ServiceRequest v1',
                        targetEntity: 'service_request',
                        description: null,
                        activeVersionNumber: 1,
                        status: 'active',
                        isSynthetic: true,
                        createdAt: '2026-12-14T08:00:00Z',
                        updatedAt: '2026-12-14T08:00:00Z',
                        versions: [
                          {
                            id: 'mv-1',
                            mappingDefinitionId: 'map-1',
                            versionNumber: 1,
                            sourceSchemaVersionId: 'sv-1',
                            configJson: {},
                            configSha256: 'b'.repeat(64),
                            status: 'active',
                            createdBy: 'seed',
                            approvedBy: 'seed',
                            approvedAt: '2026-12-14T08:00:00Z',
                            activatedAt: '2026-12-14T08:00:00Z',
                            createdAt: '2026-12-14T08:00:00Z',
                            fieldMappings: [],
                            valueMappings: [],
                          },
                        ],
                      },
                    },
                  ],
                  pageInfo: { hasNextPage: false, endCursor: 'm1' },
                },
              },
            }),
          );
        }
        if (q.includes('mappingPreview')) {
          return Promise.resolve(
            jsonResponse({
              data: {
                mappingPreview: {
                  targetEntity: 'service_request',
                  configValid: true,
                  configIssues: [],
                  totalRecords: 1,
                  succeededCount: 1,
                  failedCount: 0,
                  warningCount: 0,
                  rows: [
                    {
                      recordIndex: 0,
                      ok: true,
                      mappedRecord: { externalReference: 'SYN-PREVIEW-001', normalisedStatus: 'in_progress' },
                      errors: [],
                      warnings: [],
                    },
                  ],
                },
              },
            }),
          );
        }
        return Promise.resolve(jsonResponse({ data: {} }));
      },
    );

    const { rerender } = render(
      <ConnectSchemaMappingPanel
        mode="schemas"
        apiUrl="http://localhost:4000/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        canManage={true}
        fetchImpl={fetchMock}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('synth-crm-service-request')).toBeInTheDocument();
    });

    rerender(
      <ConnectSchemaMappingPanel
        mode="mappings"
        apiUrl="http://localhost:4000/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        canManage={true}
        fetchImpl={fetchMock}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('SynthCRM → Canonical ServiceRequest v1')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Run Mapping Preview/i }));
    await waitFor(() => {
      expect(screen.getByText(/Side-effect-free preview complete/i)).toBeInTheDocument();
    });
  });

  it('displays 8-dimension DQ scorecard with Accuracy N/A (unverified) and reprocesses rejected records', async () => {
    const fetchMock: jest.MockedFunction<typeof fetch> = jest.fn(
      (_url: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as { query?: string };
        const q = body.query ?? '';
        if (q.includes('dataQualitySummary')) {
          return Promise.resolve(
            jsonResponse({
              data: {
                dataQualitySummary: {
                  totalReports: 2,
                  totalRecordsEvaluated: 42,
                  validCount: 40,
                  validWithWarningsCount: 0,
                  rejectedCount: 1,
                  quarantinedCount: 1,
                  pendingVerificationCount: 0,
                  openRejectedRecords: 1,
                  completenessScore: '97.62',
                  validityScore: '100.00',
                  consistencyScore: '100.00',
                  uniquenessScore: '100.00',
                  timelinessScore: '100.00',
                  referentialIntegrityScore: '100.00',
                  geographicValidityScore: '95.00',
                  accuracyScore: null,
                  recentReports: [],
                },
              },
            }),
          );
        }
        if (q.includes('validationRules')) {
          return Promise.resolve(
            jsonResponse({
              data: {
                validationRules: {
                  edges: [
                    {
                      cursor: 'r1',
                      node: {
                        id: 'rule-1',
                        code: 'DQ-SR-003',
                        name: 'SA WGS 84 geographic coordinate bounds',
                        description: null,
                        targetEntity: 'service_request',
                        dimension: 'geographic_validity',
                        severity: 'error',
                        failureOutcome: 'quarantined',
                        isActive: true,
                        version: 1,
                        isSynthetic: true,
                        createdAt: '2026-12-14T08:00:00Z',
                      },
                    },
                  ],
                  pageInfo: { hasNextPage: false, endCursor: 'r1' },
                },
              },
            }),
          );
        }
        if (q.includes('rejectedRecords')) {
          return Promise.resolve(
            jsonResponse({
              data: {
                rejectedRecords: {
                  edges: [
                    {
                      cursor: 'rej-1',
                      node: {
                        id: 'rej-1',
                        syncExecutionId: 'ex-1',
                        connectorId: 'c-1',
                        sourceSystemId: 'ss-1',
                        targetEntity: 'service_request',
                        sourceRecordRef: 'SYN-BAD-GEO-01',
                        classification: 'quarantined',
                        reasonCodes: ['DQ-SR-003'],
                        validationEvidenceJson: {},
                        rawPayloadJson: { ticket_no: 'SYN-BAD-GEO-01', latitude: 0, longitude: 0 },
                        correctedPayloadJson: null,
                        bronzeStorageKey: 'tenants/t/bronze/1.gz',
                        status: 'open',
                        attemptCount: 0,
                        reprocessedCanonicalId: null,
                        reprocessedBy: null,
                        reprocessedAt: null,
                        dismissedReason: null,
                        isSynthetic: true,
                        createdAt: '2026-12-14T08:00:00Z',
                      },
                    },
                  ],
                  pageInfo: { hasNextPage: false, endCursor: 'rej-1' },
                },
              },
            }),
          );
        }
        if (q.includes('reprocessRejectedRecord')) {
          return Promise.resolve(
            jsonResponse({
              data: {
                reprocessRejectedRecord: {
                  succeeded: true,
                  canonicalEntityId: 'sr-promoted-1',
                  diagnostics: [],
                  record: {
                    id: 'rej-1',
                    status: 'reprocessed',
                    attemptCount: 1,
                    reprocessedCanonicalId: 'sr-promoted-1',
                    reprocessedBy: 'ops',
                    reprocessedAt: '2026-12-14T09:00:00Z',
                  },
                },
              },
            }),
          );
        }
        return Promise.resolve(jsonResponse({ data: {} }));
      },
    );

    render(
      <ConnectCanonicalQualityPanel
        mode="quality"
        apiUrl="http://localhost:4000/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        canSync={true}
        canManage={true}
        fetchImpl={fetchMock}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('N/A (unverified)')).toBeInTheDocument();
      expect(screen.getByText('SYN-BAD-GEO-01')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Correct & Reprocess/i }));
    fireEvent.click(screen.getByRole('button', { name: /Reprocess to Silver/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/Record reprocessed cleanly into Canonical Silver entity sr-promoted-1/i),
      ).toBeInTheDocument();
    });
  });
});
