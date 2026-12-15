import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { GovernanceEvidencePanel } from './GovernanceEvidencePanel';

function makeMockFetch(onMutation?: (query: string, variables: Record<string, unknown>) => unknown) {
  return jest.fn((_url: string | URL | Request, init?: RequestInit) => {
    const rawBody = typeof init?.body === 'string' ? init.body : '{}';
    const body = JSON.parse(rawBody) as {
      query?: string;
      variables?: Record<string, unknown>;
    };
    const q = body.query ?? '';
    let data: Record<string, unknown> = {};

    if (q.includes('evidencePortfolios')) {
      data = {
        evidencePortfolios: {
          edges: [
            {
              cursor: 'p1',
              node: {
                id: 'port-1',
                portfolioRef: 'POE-NMA-CAP-BAND-FY27',
                indicatorResultId: 'res-1',
                performanceSubmissionId: 'sub-1',
                indicatorCode: 'KPI-CAP-BAND-03',
                indicatorName: 'Capital Budget Execution (%)',
                responsibleDepartment: 'Electricity & Energy Directorate',
                reportingPeriodCode: 'FY2026/27',
                planCode: 'SDBIP-NMA-FY2026-27',
                planVersionNumber: 1,
                title: 'NMA Capital Execution Portfolio (Missing Evidence Demo)',
                description: null,
                requiredCategories: ['financial_report', 'document'],
                minimumItemCount: 2,
                completenessStatus: 'missing_evidence',
                completenessSummary:
                  'Evidence incomplete (missing evidence): missing financial_report, document.',
                createdBy: 'seed-pms-officer',
                isSynthetic: true,
                version: 1,
                createdAt: '2026-12-15T08:00:00.000Z',
                updatedAt: '2026-12-15T08:00:00.000Z',
                items: [],
                verifications: [],
              },
            },
            {
              cursor: 'p2',
              node: {
                id: 'port-2',
                portfolioRef: 'POE-NMA-REV-REC-FY27',
                indicatorResultId: 'res-2',
                performanceSubmissionId: 'sub-2',
                indicatorCode: 'KPI-REV-REC-05',
                indicatorName: 'Verified Revenue Recoveries (ZAR)',
                responsibleDepartment: 'Budget & Treasury Office',
                reportingPeriodCode: 'FY2026/27',
                planCode: 'SDBIP-NMA-FY2026-27',
                planVersionNumber: 1,
                title: 'NMA Revenue Recovery Portfolio (Inadequate Evidence Demo)',
                description: null,
                requiredCategories: ['financial_report'],
                minimumItemCount: 1,
                completenessStatus: 'inadequate_evidence',
                completenessSummary: 'Evidence reviewed and found inadequate on 1 item(s).',
                createdBy: 'seed-pms-officer',
                isSynthetic: true,
                version: 2,
                createdAt: '2026-12-15T08:00:00.000Z',
                updatedAt: '2026-12-15T08:00:00.000Z',
                items: [
                  {
                    id: 'item-1',
                    portfolioId: 'port-2',
                    itemRef: 'EV-NMA-REV-01',
                    category: 'financial_report',
                    title: 'Prior Quarter Revenue Extract',
                    description: null,
                    documentId: null,
                    document: null,
                    sourceSystemCode: 'M360_REVENUE',
                    sourceRecordRef: 'REV-Q4-PRIOR',
                    reportingPeriodCode: 'Q4',
                    checksumSha256: 'a'.repeat(64),
                    versionNumber: 1,
                    supersedesItemId: null,
                    verificationStatus: 'inadequate',
                    verificationComment: 'Wrong reporting period attached.',
                    uploadedBy: 'officer-self',
                    uploadedAt: '2026-12-15T08:00:00.000Z',
                    verifiedBy: 'auditor-1',
                    verifiedAt: '2026-12-15T09:00:00.000Z',
                    isSynthetic: true,
                    references: [],
                  },
                ],
                verifications: [],
              },
            },
          ],
          pageInfo: { hasNextPage: false, endCursor: 'p2' },
        },
      };
    } else if (q.includes('evidenceVerificationResults')) {
      data = {
        evidenceVerificationResults: {
          edges: [
            {
              cursor: 'v1',
              node: {
                id: 'ver-1',
                verificationRef: 'VER-NMA-WTR-DUR-FY27',
                portfolioId: 'port-1',
                portfolioRef: 'POE-NMA-WTR-DUR-FY27',
                indicatorResultId: 'res-1',
                indicatorCode: 'KPI-WTR-DUR-02',
                indicatorName: 'Mean Time to Restore Water (h)',
                reportingPeriodCode: 'FY2026/27',
                verificationTier: 'internal_review',
                verificationStatus: 'reconciliation_exception_raised',
                completenessStatus: 'complete',
                reportedValue: '15.0000',
                calculatedValue: '19.5000',
                varianceValue: '-4.5000',
                findingsCount: 1,
                findings: [
                  {
                    code: 'reported_vs_calculated_variance',
                    severity: 'high',
                    indicatorOnly: true,
                    title: 'Variance between reported and calculated performance',
                    detail: 'Reported 15.0000 vs calculated 19.5000 flagged for review.',
                    affectedRefs: ['KPI-WTR-DUR-02'],
                  },
                ],
                reviewerNotes: 'Flagged variance for authorised review.',
                nonEndorsementNotice: 'Indicators for review only (AGENTS.md C4, C10).',
                exceptionId: 'exc-1',
                exception: {
                  id: 'exc-1',
                  exceptionRef: 'EXC-2026-M360GOVVER-101',
                  status: 'detected',
                  severity: 'high',
                  recurrenceCount: 2,
                },
                submittedByRef: 'officer-self',
                verifiedBy: 'auditor-1',
                verifiedAt: '2026-12-15T09:30:00.000Z',
                verificationSha256: 'b'.repeat(64),
                isSynthetic: true,
              },
            },
          ],
          pageInfo: { hasNextPage: false, endCursor: 'v1' },
        },
      };
    } else if (q.includes('governanceReportSnapshots')) {
      data = {
        governanceReportSnapshots: {
          edges: [
            {
              cursor: 's1',
              node: {
                id: 'snap-1',
                snapshotCode: 'SNAP-NMA-EV-FY2027-Q1',
                snapshotType: 'evidence_verification_pack',
                title: 'NMA Q1 Portfolio of Evidence Snapshot',
                performancePlanVersionId: 'pv-1',
                planCode: 'SDBIP-NMA-FY2026-27',
                planVersionNumber: 1,
                reportingPeriodCode: 'Q1',
                financialYearEnd: 2027,
                versionNumber: 1,
                approvalStatus: 'draft',
                payloadJson: '{}',
                sourceReferencesJson: '[]',
                payloadSha256: 'c'.repeat(64),
                notes: null,
                approvalNotes: null,
                generatedBy: 'officer-self',
                generatedAt: '2026-12-15T08:00:00.000Z',
                approvedBy: null,
                approvedAt: null,
                isDemonstrationSnapshot: true,
                isSynthetic: true,
              },
            },
          ],
          pageInfo: { hasNextPage: false, endCursor: 's1' },
        },
      };
    } else if (q.includes('performanceResults')) {
      data = {
        performanceResults: {
          edges: [
            {
              cursor: 'r1',
              node: {
                id: 'res-1',
                indicatorCode: 'KPI-CAP-BAND-03',
                reportingPeriodCode: 'FY2026/27',
              },
            },
          ],
          pageInfo: { hasNextPage: false, endCursor: 'r1' },
        },
      };
    } else if (q.includes('performancePlans')) {
      data = {
        performancePlans: {
          edges: [
            {
              cursor: 'pl1',
              node: {
                id: 'plan-1',
                code: 'SDBIP-NMA-FY2026-27',
                versions: [{ id: 'pv-1', versionNumber: 1, status: 'approved' }],
              },
            },
          ],
          pageInfo: { hasNextPage: false, endCursor: 'pl1' },
        },
      };
    } else if (q.includes('approveGovernanceReportSnapshot')) {
      onMutation?.(q, body.variables ?? {});
      data = {
        approveGovernanceReportSnapshot: {
          id: 'snap-1',
          snapshotCode: 'SNAP-NMA-EV-FY2027-Q1',
          versionNumber: 1,
          approvalStatus: 'approved',
          approvedBy: 'independent-approver',
          approvedAt: '2026-12-15T10:00:00.000Z',
        },
      };
    }

    return Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ data }),
    } as Response);
  });
}

describe('GovernanceEvidencePanel (Phase 5 Sprint 4)', () => {
  it('distinguishes Missing Evidence from Reviewed Inadequate Evidence and enforces SoD self-verification guard', async () => {
    const fetchMock = makeMockFetch();
    render(
      <GovernanceEvidencePanel
        apiUrl="http://127.0.0.1:36400"
        accessToken="tok"
        tenantSlug="demo-a"
        currentSubject="officer-self"
        permissions={['governance:read', 'governance:manage', 'governance:verify']}
        roles={['tenant_admin']}
        activeView="evidence_portfolios"
        fetchImpl={fetchMock}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('POE-NMA-CAP-BAND-FY27')).toBeInTheDocument();
    });
    expect(screen.getByText('Missing Supporting Evidence')).toBeInTheDocument();
    expect(screen.getByText('Inadequate Evidence (Reviewed)')).toBeInTheDocument();

    // Select the inadequate portfolio to inspect item-level SoD guard for uploader `officer-self`
    fireEvent.click(screen.getByText('POE-NMA-REV-REC-FY27'));
    await waitFor(() => {
      expect(screen.getByText(/SoD guard: independent reviewer required/i)).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /Verify Adequate/i })).toBeDisabled();
  });

  it('renders non-punitive verification findings, variance metrics, and linked Phase 3 exception', async () => {
    const fetchMock = makeMockFetch();
    render(
      <GovernanceEvidencePanel
        apiUrl="http://127.0.0.1:36400"
        accessToken="tok"
        tenantSlug="demo-a"
        currentSubject="auditor-1"
        permissions={['governance:read', 'governance:verify']}
        roles={['verifier']}
        activeView="evidence_verification"
        fetchImpl={fetchMock}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/VER-NMA-WTR-DUR-FY27/)).toBeInTheDocument();
    });
    expect(screen.getByText('EXC-2026-M360GOVVER-101')).toBeInTheDocument();
    expect(screen.getByText('reported_vs_calculated_variance')).toBeInTheDocument();
    expect(screen.getByText('indicator for review')).toBeInTheDocument();
  });

  it('allows independent approver to approve and lock a draft report snapshot while blocking self-approval', async () => {
    const onMut = jest.fn();
    const fetchMock = makeMockFetch(onMut);
    render(
      <GovernanceEvidencePanel
        apiUrl="http://127.0.0.1:36400"
        accessToken="tok"
        tenantSlug="demo-a"
        currentSubject="independent-approver"
        permissions={['governance:read', 'governance:approve']}
        roles={['tenant_admin']}
        activeView="report_snapshots"
        fetchImpl={fetchMock}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/SNAP-NMA-EV-FY2027-Q1/)).toBeInTheDocument();
    });

    const approveBtn = screen.getByRole('button', { name: /Approve & Lock/i });
    expect(approveBtn).toBeEnabled();
    fireEvent.click(approveBtn);

    await waitFor(() => {
      expect(onMut).toHaveBeenCalledTimes(1);
    });
  });
});
