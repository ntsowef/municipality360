import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ServiceControlTowerPanel } from './ServiceControlTowerPanel';

function mockResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

function buildMockFetch(overrides?: { onMutation?: (query: string) => void }): typeof fetch {
  return ((_url: string, init?: RequestInit) => {
    const body = typeof init?.body === 'string' ? init.body : '';

    if (body.includes('ServiceControlTower(') || body.includes('query ServiceControlTower')) {
      return Promise.resolve(
        mockResponse({
          data: {
            serviceControlTower: {
              periodCode: '2026-11',
              asOf: '2026-11-15T10:00:00.000Z',
              totalRequests: 12,
              openBacklogCount: 7,
              resolvedCount: 5,
              reportedResolvedCount: 5,
              verifiedResolvedCount: 1,
              pendingVerificationCount: 2,
              rejectedVerificationCount: 1,
              reopenedAfterVerificationCount: 1,
              verificationRatePct: '20.00',
              slaEvaluatedCount: 8,
              slaMetCount: 4,
              slaBreachedCount: 4,
              slaCompliancePct: '50.00',
              avgResolutionMinutes: '420.50',
              reopenedCount: 1,
              reopenRatePct: '20.00',
              activeRepeatFailureCount: 1,
              missingEvidenceCount: 1,
              activeEscalationCount: 4,
              citizenFeedbackCount: 6,
              avgCitizenRating: '3.67',
              citizenConfirmationRatePct: '66.67',
              usesDemonstrationStandards: true,
              hasSyntheticData: true,
              wardPerformance: [
                {
                  id: 'perf-w14',
                  periodCode: '2026-11',
                  scopeType: 'ward',
                  scopeKey: 'ward:Ward 14',
                  scopeLabel: 'Ward 14',
                  contractorRef: null,
                  totalRequests: 6,
                  openBacklogCount: 4,
                  resolvedCount: 2,
                  reportedResolvedCount: 2,
                  verifiedResolvedCount: 1,
                  verificationRatePct: '50.00',
                  slaEvaluatedCount: 4,
                  slaMetCount: 2,
                  slaCompliancePct: '50.00',
                  avgResolutionMinutes: '380.00',
                  reopenedCount: 0,
                  reopenRatePct: '0.00',
                  repeatFailureCount: 1,
                  missingEvidenceCount: 1,
                  avgCitizenRating: '3.50',
                  citizenFeedbackCount: 2,
                  citizenConfirmationRatePct: '50.00',
                  isDemonstrationStandards: true,
                  isSynthetic: true,
                  computedAt: '2026-11-15T10:00:00.000Z',
                },
              ],
              regionalPerformance: [
                {
                  id: 'perf-reg-1',
                  periodCode: '2026-11',
                  scopeType: 'region',
                  scopeKey: 'region:Region A — Central Metro',
                  scopeLabel: 'Region A — Central Metro',
                  contractorRef: null,
                  totalRequests: 12,
                  openBacklogCount: 7,
                  resolvedCount: 5,
                  reportedResolvedCount: 5,
                  verifiedResolvedCount: 1,
                  verificationRatePct: '20.00',
                  slaEvaluatedCount: 8,
                  slaMetCount: 4,
                  slaCompliancePct: '50.00',
                  avgResolutionMinutes: '420.50',
                  reopenedCount: 1,
                  reopenRatePct: '20.00',
                  repeatFailureCount: 1,
                  missingEvidenceCount: 1,
                  avgCitizenRating: '3.67',
                  citizenFeedbackCount: 6,
                  citizenConfirmationRatePct: '66.67',
                  isDemonstrationStandards: true,
                  isSynthetic: true,
                  computedAt: '2026-11-15T10:00:00.000Z',
                },
              ],
              departmentalPerformance: [
                {
                  id: 'perf-dept-1',
                  periodCode: '2026-11',
                  scopeType: 'department',
                  scopeKey: 'department:Water & Sanitation Utility',
                  scopeLabel: 'Water & Sanitation Utility',
                  contractorRef: null,
                  totalRequests: 5,
                  openBacklogCount: 3,
                  resolvedCount: 2,
                  reportedResolvedCount: 2,
                  verifiedResolvedCount: 0,
                  verificationRatePct: '0.00',
                  slaEvaluatedCount: 0,
                  slaMetCount: 0,
                  slaCompliancePct: null,
                  avgResolutionMinutes: null,
                  reopenedCount: 1,
                  reopenRatePct: '50.00',
                  repeatFailureCount: 1,
                  missingEvidenceCount: 1,
                  avgCitizenRating: null,
                  citizenFeedbackCount: 0,
                  citizenConfirmationRatePct: null,
                  isDemonstrationStandards: true,
                  isSynthetic: true,
                  computedAt: '2026-11-15T10:00:00.000Z',
                },
              ],
              contractorPerformance: [
                {
                  id: 'perf-ctr-1',
                  periodCode: '2026-11',
                  scopeType: 'contractor',
                  scopeKey: 'contractor:CTR-STORM-03',
                  scopeLabel: 'Coastal Drainage Contractors',
                  contractorRef: 'CTR-STORM-03',
                  totalRequests: 1,
                  openBacklogCount: 0,
                  resolvedCount: 1,
                  reportedResolvedCount: 1,
                  verifiedResolvedCount: 0,
                  verificationRatePct: '0.00',
                  slaEvaluatedCount: 1,
                  slaMetCount: 1,
                  slaCompliancePct: '100.00',
                  avgResolutionMinutes: '180.00',
                  reopenedCount: 0,
                  reopenRatePct: '0.00',
                  repeatFailureCount: 0,
                  missingEvidenceCount: 0,
                  avgCitizenRating: '4.00',
                  citizenFeedbackCount: 1,
                  citizenConfirmationRatePct: '100.00',
                  isDemonstrationStandards: true,
                  isSynthetic: true,
                  computedAt: '2026-11-15T10:00:00.000Z',
                },
              ],
              categoryPerformance: [],
              repeatFailures: [
                {
                  id: 'rf-1',
                  clusterKey: 'rf:san-sewer:ward-14',
                  serviceCategoryId: 'cat-san',
                  serviceCategoryCode: 'SAN-SEWER',
                  serviceDomain: 'sanitation',
                  geoAreaId: null,
                  assetReferenceId: null,
                  ward: 'Ward 14',
                  region: 'Region A — Central Metro',
                  occurrenceCount: 2,
                  firstReportedAt: '2026-11-04T08:00:00.000Z',
                  lastReportedAt: '2026-11-14T09:00:00.000Z',
                  centroidLat: -33.96,
                  centroidLng: 25.6,
                  radiusMeters: 150,
                  relatedRequestRefs: ['SR-NMA-2026-4011', 'SR-NMA-2026-4012'],
                  relatedWorkOrderRefs: ['WO-NMA-2026-5011'],
                  severity: 'high',
                  status: 'open',
                  summary:
                    '2 sanitation overflow faults within 150m over 10 days (open duplicates excluded).',
                  indicatorOnly: true,
                  reviewedBy: null,
                  reviewedAt: null,
                  reviewNote: null,
                  version: 1,
                  isSynthetic: true,
                },
              ],
              geographicIntelligence: {
                suppressionThreshold: 5,
                smallCountSuppressionApplied: true,
                suppressedWardCount: 1,
                privacyNotice:
                  'Aggregated to ward level (~1 km centroid precision). Wards with fewer than 5 requests are suppressed.',
                wards: [
                  {
                    ward: 'Ward 14',
                    region: 'Region A — Central Metro',
                    geoAreaId: null,
                    centroidLat: -33.96,
                    centroidLng: 25.6,
                    totalRequests: 6,
                    openBacklogCount: 4,
                    breachedSlaCount: 2,
                    repeatFailureCount: 1,
                    verifiedResolutionCount: 1,
                    suppressedSmallCount: false,
                    hotSpotLevel: 'critical',
                  },
                  {
                    ward: 'Ward 2',
                    region: 'Region B — Coastal',
                    geoAreaId: null,
                    centroidLat: -33.98,
                    centroidLng: 25.66,
                    totalRequests: null,
                    openBacklogCount: null,
                    breachedSlaCount: null,
                    repeatFailureCount: null,
                    verifiedResolutionCount: null,
                    suppressedSmallCount: true,
                    hotSpotLevel: 'suppressed',
                  },
                ],
              },
              methodology: [
                {
                  code: 'SVC-IND-01',
                  name: 'Independent Resolution Verification Rate',
                  formula: '(verified_resolved_count / reported_resolved_count) * 100',
                  numerator: 'Verified resolutions',
                  denominator: 'Reported resolutions',
                  exclusionsAndNullRule: 'Returns NULL when reported_resolved_count = 0.',
                  c9Notice: 'Internal QA indicator; reported CRM closures never equal verified completions.',
                },
              ],
            },
          },
        }),
      );
    }

    if (body.includes('ServiceResolutions')) {
      return Promise.resolve(
        mockResponse({
          data: {
            serviceResolutions: [
              {
                id: 'res-6004',
                resolutionRef: 'RES-NMA-2026-6004',
                serviceRequestId: 'sr-4003',
                serviceRequestRef: 'SR-NMA-2026-4003',
                serviceCategory: 'STORMWATER',
                serviceSubcategory: 'STORM-DRAIN',
                ward: 'Ward 14',
                department: 'Roads & Stormwater',
                workOrderId: 'wo-5003',
                workOrderRef: 'WO-NMA-2026-5003',
                reportedResolutionAt: '2026-11-14T14:30:00.000Z',
                reportedBy: 'crew-storm-03',
                reportedSummary: 'Stormwater culvert cleared and grating reinstalled.',
                contractorRef: 'CTR-STORM-03',
                contractorName: 'Coastal Drainage Contractors',
                verificationStatus: 'pending_verification',
                isVerifiedResolution: false,
                verifiedBy: null,
                verifiedAt: null,
                verificationNote: null,
                acceptedEvidenceCount: 1,
                totalEvidenceCount: 2,
                version: 1,
                isSynthetic: true,
                evidence: [
                  {
                    id: 'ev-1',
                    serviceResolutionId: 'res-6004',
                    workOrderId: 'wo-5003',
                    documentId: null,
                    documentFilename: null,
                    evidenceType: 'geo_checkin',
                    title: 'GPS Crew Check-in at Culvert',
                    description: 'Check-in confirmed within 15m.',
                    externalReference: 'GPS-6004-A',
                    evidenceSha256: null,
                    capturedAt: '2026-11-14T14:25:00.000Z',
                    capturedBy: 'crew-storm-03',
                    latitude: -33.96,
                    longitude: 25.6,
                    reviewStatus: 'accepted',
                    reviewedBy: 'qa-lead-01',
                    reviewedAt: '2026-11-14T16:00:00.000Z',
                    reviewNote: 'Coordinates verified.',
                    isSynthetic: true,
                  },
                  {
                    id: 'ev-2',
                    serviceResolutionId: 'res-6004',
                    workOrderId: 'wo-5003',
                    documentId: null,
                    documentFilename: 'job-card-6004.pdf',
                    evidenceType: 'contractor_job_card',
                    title: 'Signed Stormwater Job Card',
                    description: null,
                    externalReference: 'JC-6004-B',
                    evidenceSha256: null,
                    capturedAt: '2026-11-14T14:29:00.000Z',
                    capturedBy: 'crew-storm-03',
                    latitude: null,
                    longitude: null,
                    reviewStatus: 'pending',
                    reviewedBy: null,
                    reviewedAt: null,
                    reviewNote: null,
                    isSynthetic: true,
                  },
                ],
              },
            ],
          },
        }),
      );
    }

    if (body.includes('ServiceCitizenFeedback')) {
      return Promise.resolve(
        mockResponse({
          data: {
            serviceCitizenFeedback: [
              {
                id: 'fb-1',
                feedbackRef: 'FB-NMA-2026-7001',
                serviceRequestId: 'sr-4002',
                serviceRequestRef: 'SR-NMA-2026-4002',
                serviceCategory: 'WASTE',
                serviceResolutionId: 'res-6001',
                resolutionRef: 'RES-NMA-2026-6001',
                channel: 'sms_survey',
                rating: 5,
                resolutionConfirmedByCitizen: true,
                commentRedacted: 'Refuse bins cleared promptly by municipal truck.',
                ward: 'Ward 14',
                region: 'Region A — Central Metro',
                submittedAt: '2026-11-14T17:00:00.000Z',
                isSynthetic: true,
              },
            ],
          },
        }),
      );
    }

    if (body.includes('ServiceReports')) {
      return Promise.resolve(
        mockResponse({
          data: {
            serviceReports: {
              edges: [
                {
                  cursor: 'rep-1',
                  node: {
                    id: 'rep-1',
                    dataset: 'service_control_tower_executive',
                    format: 'xlsx',
                    status: 'completed',
                    requestedBy: 'admin-a',
                    documentId: 'doc-1',
                    rowCount: 42,
                    errorSummary: null,
                    downloadPath: '/api/v1/service/reports/rep-1/download',
                    createdAt: '2026-11-15T09:00:00.000Z',
                    completedAt: '2026-11-15T09:00:04.000Z',
                  },
                },
              ],
              pageInfo: { hasNextPage: false, endCursor: 'rep-1' },
            },
          },
        }),
      );
    }

    if (body.includes('VerifyServiceResolution')) {
      overrides?.onMutation?.('VerifyServiceResolution');
      return Promise.resolve(
        mockResponse({
          data: {
            verifyServiceResolution: {
              id: 'res-6004',
              resolutionRef: 'RES-NMA-2026-6004',
              verificationStatus: 'verified',
              isVerifiedResolution: true,
              verifiedBy: 'qa-verifier-01',
              verifiedAt: '2026-11-15T10:15:00.000Z',
              verificationNote: 'Independent QA check complete.',
              version: 2,
            },
          },
        }),
      );
    }

    if (body.includes('RequestServiceReport')) {
      overrides?.onMutation?.('RequestServiceReport');
      return Promise.resolve(
        mockResponse({
          data: {
            requestServiceReport: {
              id: 'rep-2',
              dataset: 'service_control_tower_executive',
              format: 'xlsx',
              status: 'queued',
              requestedBy: 'admin-a',
              createdAt: '2026-11-15T10:20:00.000Z',
            },
          },
        }),
      );
    }

    return Promise.resolve(mockResponse({ data: {} }));
  }) as typeof fetch;
}

describe('ServiceControlTowerPanel (Phase 4B Sprint 6)', () => {
  it('renders executive KPIs, C9 demo warning, switchable performance leaderboards, and indicator methodology', async () => {
    render(
      <ServiceControlTowerPanel
        apiUrl="http://localhost:3100/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        permissions={['service:read', 'service:manage']}
        activeSection="control_tower"
        fetchImpl={buildMockFetch()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/Service Delivery Control Tower · Period 2026-11/i)).toBeInTheDocument();
    });

    expect(screen.getByText(/Demonstration SLA Targets Active/i)).toBeInTheDocument();
    expect(screen.getByText(/verified \/ 5 reported/i)).toBeInTheDocument();
    expect(screen.getByText('Ward 14')).toBeInTheDocument();
    expect(screen.getByText('SVC-IND-01')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Recompute Performance Rollups/i })).toBeInTheDocument();

    // Switch to Contractor Completion Assurance tab
    fireEvent.click(screen.getByRole('tab', { name: /Contractors \(1\)/i }));
    expect(screen.getByText('Coastal Drainage Contractors')).toBeInTheDocument();
    expect(screen.getByText('CTR-STORM-03')).toBeInTheDocument();
  });

  it('renders verification queue with SoD enforcement, repeat failure indicators, and zero-PII citizen feedback', async () => {
    const mutations: string[] = [];
    render(
      <ServiceControlTowerPanel
        apiUrl="http://localhost:3100/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        permissions={['service:read', 'service:verify', 'service:manage']}
        activeSection="verification"
        fetchImpl={buildMockFetch({ onMutation: (m) => mutations.push(m) })}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('RES-NMA-2026-6004')).toBeInTheDocument();
    });

    expect(screen.getByText('Reported Only (Unverified)')).toBeInTheDocument();
    expect(screen.getByText('SAN-SEWER')).toBeInTheDocument();
    expect(screen.getByText('Indicator Only — Review Required')).toBeInTheDocument();
    expect(screen.getByText('FB-NMA-2026-7001')).toBeInTheDocument();

    // Open inline verification form and submit
    fireEvent.click(screen.getByRole('button', { name: /Verify \/ Decide/i }));
    expect(screen.getByText(/Segregation of Duties Enforced/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Verification Note/i), {
      target: { value: 'Independent site verification passed.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Submit Verification/i }));

    await waitFor(() => {
      expect(mutations).toContain('VerifyServiceResolution');
    });
  });

  it('renders Service Map with POPIA small-count (<5) suppression and locks toggle for read-only analysts', async () => {
    render(
      <ServiceControlTowerPanel
        apiUrl="http://localhost:3100/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        permissions={['service:read']}
        activeSection="service_map"
        fetchImpl={buildMockFetch()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/Ward Service Delivery Hotspot Map/i)).toBeInTheDocument();
    });

    expect(screen.getByText('Small-Count Suppression Locked On')).toBeInTheDocument();
    expect(screen.getByText('Ward 14')).toBeInTheDocument();
    expect(screen.getByText('Ward 2')).toBeInTheDocument();
    expect(screen.getAllByText('Suppressed (< 5)').length).toBeGreaterThanOrEqual(2);
  });

  it('queues OWASP-safe service report packs and renders authenticated download links', async () => {
    const mutations: string[] = [];
    render(
      <ServiceControlTowerPanel
        apiUrl="http://localhost:3100/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        permissions={['service:read']}
        activeSection="reports"
        fetchImpl={buildMockFetch({ onMutation: (m) => mutations.push(m) })}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/Generated Service Assurance Reports \(1\)/i)).toBeInTheDocument();
    });

    const downloadLink = screen.getByRole('link', { name: /Download/i });
    expect(downloadLink).toHaveAttribute(
      'href',
      'http://localhost:3100/api/v1/service/reports/rep-1/download',
    );

    fireEvent.click(screen.getByRole('button', { name: /Queue Service Report/i }));

    await waitFor(() => {
      expect(mutations).toContain('RequestServiceReport');
    });
  });
});
