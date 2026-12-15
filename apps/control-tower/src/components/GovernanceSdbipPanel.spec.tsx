import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { GovernanceSdbipPanel } from './GovernanceSdbipPanel';

function mockResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

function createMockFetch(calledOps: string[], submittedBy = 'sdbip-maker'): typeof fetch {
  return ((_url: string, init?: RequestInit) => {
    const body = typeof init?.body === 'string' ? init.body : '';

    if (body.includes('GovernanceSdbipOverview')) {
      calledOps.push('GovernanceSdbipOverview');
      return Promise.resolve(
        mockResponse({
          data: {
            governanceSdbipOverview: {
              totalPerformancePlans: 1,
              approvedPlanVersions: 1,
              draftPlanVersions: 0,
              inReviewPlanVersions: 1,
              supersededPlanVersions: 0,
              totalIndicators: 8,
              activeIndicators: 8,
              totalIndicatorVersions: 8,
              totalBaselines: 8,
              totalTargets: 12,
              totalScorecards: 2,
              totalAllocatedTargetBudgetZar: '525000000.00',
              hasSyntheticData: true,
              isDemonstrationBaseline: true,
            },
          },
        }),
      );
    }

    if (body.includes('GovernancePerformancePlans')) {
      calledOps.push('GovernancePerformancePlans');
      return Promise.resolve(
        mockResponse({
          data: {
            performancePlans: {
              edges: [
                {
                  cursor: 'p-1',
                  node: {
                    id: 'pp-1',
                    code: 'SDBIP-NMA-FY2026-27',
                    name: 'Municipal SDBIP FY2026/27 (NMA Demo)',
                    planScope: 'municipal_sdbip',
                    financialYearEnd: 2027,
                    financialYearLabel: 'FY2026/27',
                    strategicPlanVersionId: 'spv-1',
                    strategicPlanCode: 'IDP-NMA-2023-2027',
                    ownerOrgUnitId: 'ou-1',
                    ownerOrgUnitCode: 'FIN-DEPT',
                    ownerOrgUnitName: 'Finance',
                    responsibleDepartment: 'Office of the Municipal Manager — PMS',
                    description: 'Demo SDBIP',
                    isSynthetic: true,
                    version: 1,
                    createdBy: submittedBy,
                    createdAt: '2026-07-01T00:00:00.000Z',
                    updatedAt: '2026-07-01T00:00:00.000Z',
                    versions: [
                      {
                        id: 'ppv-2',
                        performancePlanId: 'pp-1',
                        versionNumber: 2,
                        title: 'Mid-Year Adjusted SDBIP FY2026/27 (In Review)',
                        status: 'in_review',
                        effectiveFrom: '2027-01-01',
                        effectiveTo: '2027-06-30',
                        mayorApprovalRef: null,
                        councilResolutionRef: null,
                        amendmentReason: 'Mid-year adjustment',
                        approvalNotes: null,
                        documentId: null,
                        documentFilename: null,
                        snapshotSha256: 'a'.repeat(64),
                        isDemonstrationPlan: true,
                        isSynthetic: true,
                        createdBy: submittedBy,
                        submittedBy,
                        submittedAt: '2027-01-02T00:00:00.000Z',
                        approvedBy: null,
                        approvedAt: null,
                        targetCount: 12,
                        scorecardCount: 2,
                        rowVersion: 2,
                        createdAt: '2027-01-01T00:00:00.000Z',
                        updatedAt: '2027-01-02T00:00:00.000Z',
                      },
                    ],
                  },
                },
              ],
              pageInfo: { hasNextPage: false, endCursor: 'p-1' },
            },
          },
        }),
      );
    }

    if (body.includes('GovernanceIndicatorDefinitions')) {
      calledOps.push('GovernanceIndicatorDefinitions');
      return Promise.resolve(
        mockResponse({
          data: {
            indicatorDefinitions: {
              edges: [
                {
                  cursor: 'ind-1',
                  node: {
                    id: 'ind-1',
                    code: 'KPI-WTR-DUR-02',
                    name: 'Mean Time to Restore Priority Water Interruptions (Hours) (Demo)',
                    description: 'Lower-is-better duration indicator',
                    strategicObjectiveId: 'obj-1',
                    strategicObjectiveCode: 'OBJ-WATER-01',
                    keyPerformanceAreaId: 'kpa-1',
                    keyPerformanceAreaCode: 'KPA-BSD',
                    ownerOrgUnitId: 'ou-wtr',
                    ownerOrgUnitCode: 'WATER-ENT',
                    responsibleDepartment: 'Water & Sanitation Services',
                    responsibleOfficialRef: 'ROLE-EXEC-WATER-NMA',
                    reviewerOfficialRef: 'ROLE-PMS-REV-NMA',
                    measurementType: 'duration',
                    targetDirection: 'lower_is_better',
                    reportingFrequency: 'quarterly',
                    aggregationMethod: 'average',
                    unitOfMeasure: 'hours',
                    referenceFrameworkTag: 'M360-DEMO-SDBIP-WTR',
                    isDemonstrationIndicator: true,
                    isActive: true,
                    isSynthetic: true,
                    version: 1,
                    createdBy: submittedBy,
                    createdAt: '2026-07-01T00:00:00.000Z',
                    updatedAt: '2026-07-01T00:00:00.000Z',
                    versions: [
                      {
                        id: 'indv-1',
                        indicatorDefinitionId: 'ind-1',
                        versionNumber: 1,
                        status: 'approved',
                        calculationMethodology: 'Mean elapsed calendar hours to restore water interruptions.',
                        numeratorDefinition: 'Sum of restoration hours',
                        denominatorDefinition: 'Closed priority requests',
                        applicablePopulation: 'Priority water requests',
                        approvedExclusions: 'Planned maintenance',
                        dataSources: [],
                        evidenceRequirements: [],
                        effectiveFrom: '2026-07-01',
                        effectiveTo: '2027-06-30',
                        versionSha256: 'b'.repeat(64),
                        isSynthetic: true,
                        createdBy: submittedBy,
                        createdAt: '2026-07-01T00:00:00.000Z',
                        updatedAt: '2026-07-01T00:00:00.000Z',
                      },
                    ],
                    baselines: [],
                  },
                },
              ],
              pageInfo: { hasNextPage: false, endCursor: 'ind-1' },
            },
          },
        }),
      );
    }

    if (body.includes('GovernanceIndicatorBaselines')) {
      return Promise.resolve(
        mockResponse({
          data: {
            indicatorBaselines: [
              {
                id: 'base-1',
                indicatorDefinitionId: 'ind-1',
                indicatorCode: 'KPI-WTR-DUR-02',
                indicatorName: 'Mean Time to Restore Priority Water Interruptions',
                unitOfMeasure: 'hours',
                financialYearEnd: 2026,
                financialYearLabel: 'FY2025/26',
                baselineValue: '29.4000',
                baselineText: null,
                sourceReference: 'SYNTH-APR-NMA-FY2025-26',
                auditStatus: 'demonstration',
                isVerifiedBaseline: false,
                isSynthetic: true,
                recordedBy: submittedBy,
                createdAt: '2026-07-01T00:00:00.000Z',
                updatedAt: '2026-07-01T00:00:00.000Z',
              },
            ],
          },
        }),
      );
    }

    if (body.includes('GovernanceIndicatorTargets')) {
      return Promise.resolve(
        mockResponse({
          data: {
            indicatorTargets: [
              {
                id: 'tgt-1',
                performancePlanVersionId: 'ppv-2',
                performancePlanCode: 'SDBIP-NMA-FY2026-27',
                performancePlanVersionNumber: 2,
                performancePlanVersionStatus: 'in_review',
                indicatorVersionId: 'indv-1',
                indicatorDefinitionId: 'ind-1',
                indicatorCode: 'KPI-WTR-DUR-02',
                indicatorName: 'Mean Time to Restore Priority Water Interruptions',
                indicatorVersionNumber: 1,
                measurementType: 'duration',
                targetDirection: 'lower_is_better',
                unitOfMeasure: 'hours',
                responsibleDepartment: 'Water & Sanitation Services',
                periodType: 'annual',
                periodCode: 'FY2026/27',
                periodStart: '2026-07-01',
                periodEnd: '2027-06-30',
                targetValue: '24.0000',
                thresholdMin: null,
                thresholdMax: null,
                targetText: null,
                budgetReference: 'SYNTH-VOTE-NMA-WTR-01',
                allocatedBudgetZar: '45000000.00',
                isDemonstrationTarget: true,
                isSynthetic: true,
                version: 1,
                createdBy: submittedBy,
                createdAt: '2026-07-01T00:00:00.000Z',
                updatedAt: '2026-07-01T00:00:00.000Z',
              },
            ],
          },
        }),
      );
    }

    if (body.includes('GovernancePerformanceScorecards')) {
      return Promise.resolve(
        mockResponse({
          data: {
            performanceScorecards: [
              {
                id: 'sc-1',
                code: 'SC-NMA-EXEC-2027',
                name: 'Executive Municipal Scorecard FY2026/27 (NMA Demo)',
                scorecardType: 'municipal_executive',
                performancePlanVersionId: 'ppv-2',
                performancePlanCode: 'SDBIP-NMA-FY2026-27',
                performancePlanVersionNumber: 2,
                ownerOrgUnitId: 'ou-1',
                ownerOrgUnitCode: 'FIN-DEPT',
                geoAreaId: null,
                geoAreaCode: null,
                strategicProgrammeId: null,
                strategicProgrammeCode: null,
                description: 'Executive oversight scorecard',
                indicatorEntries: [
                  {
                    indicatorDefinitionId: 'ind-1',
                    groupName: 'Water & Sanitation Services',
                    weightPct: null,
                    displayOrder: 1,
                  },
                ],
                allowCompositeScore: false,
                compositeMethodologyRef: null,
                isDemonstrationScorecard: true,
                isSynthetic: true,
                version: 1,
                createdBy: submittedBy,
                createdAt: '2026-07-01T00:00:00.000Z',
                updatedAt: '2026-07-01T00:00:00.000Z',
              },
            ],
          },
        }),
      );
    }

    if (body.includes('ApprovePerformancePlanVersion')) {
      calledOps.push('ApprovePerformancePlanVersion');
      return Promise.resolve(
        mockResponse({
          data: {
            approvePerformancePlanVersion: {
              id: 'ppv-2',
              versionNumber: 2,
              status: 'approved',
              mayorApprovalRef: 'SYNTH-MAYOR-SDBIP-2027-01',
              councilResolutionRef: null,
              approvedBy: 'independent-mayor',
              approvedAt: '2027-01-03T00:00:00.000Z',
              snapshotSha256: 'c'.repeat(64),
            },
          },
        }),
      );
    }

    return Promise.resolve(mockResponse({ data: {} }));
  }) as typeof fetch;
}

describe('GovernanceSdbipPanel (Phase 5 Sprint 2)', () => {
  it('renders SDBIP KPIs, C7/C9 disclaimer, plans, and executes independent maker-checker approval', async () => {
    const calledOps: string[] = [];

    render(
      <GovernanceSdbipPanel
        apiUrl="http://localhost:4000/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        currentSubject="independent-mayor"
        permissions={['governance:read', 'governance:manage', 'governance:approve']}
        roles={['tenant_admin']}
        activeView="sdbip_plans"
        fetchImpl={createMockFetch(calledOps, 'sdbip-maker')}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('SDBIP-NMA-FY2026-27')).toBeInTheDocument();
      expect(screen.getByText(/SDBIP & Indicator Configuration Notice/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Approve SDBIP/i }));
    fireEvent.change(screen.getByPlaceholderText('SYNTH-MAYOR-SDBIP-2026-06'), {
      target: { value: 'SYNTH-MAYOR-SDBIP-2027-01' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Confirm SDBIP Approval/i }));

    await waitFor(() => {
      expect(calledOps).toContain('ApprovePerformancePlanVersion');
      expect(screen.getByRole('status')).toHaveTextContent(/Approved SDBIP version v2/i);
    });
  });

  it('enforces maker-checker SoD hint when approver equals submitter and renders indicators, targets & non-composite scorecards', async () => {
    const calledOps: string[] = [];
    const mockFetch = createMockFetch(calledOps, 'same-actor');

    const { rerender } = render(
      <GovernanceSdbipPanel
        apiUrl="http://localhost:4000/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        currentSubject="same-actor"
        permissions={['governance:read', 'governance:approve']}
        roles={['auditor']}
        activeView="sdbip_plans"
        fetchImpl={mockFetch}
      />,
    );

    await waitFor(() => {
      const sodBtn = screen.getByRole('button', { name: /SoD: Independent Approver Required/i });
      expect(sodBtn).toBeDisabled();
    });

    rerender(
      <GovernanceSdbipPanel
        apiUrl="http://localhost:4000/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        currentSubject="same-actor"
        permissions={['governance:read']}
        roles={['auditor']}
        activeView="indicators"
        fetchImpl={mockFetch}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('KPI-WTR-DUR-02')).toBeInTheDocument();
      expect(screen.getByText('Lower is better ↓')).toBeInTheDocument();
    });

    rerender(
      <GovernanceSdbipPanel
        apiUrl="http://localhost:4000/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        currentSubject="same-actor"
        permissions={['governance:read']}
        roles={['auditor']}
        activeView="targets"
        fetchImpl={mockFetch}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('SYNTH-VOTE-NMA-WTR-01')).toBeInTheDocument();
      expect(screen.getByText('SYNTH-APR-NMA-FY2025-26')).toBeInTheDocument();
    });

    rerender(
      <GovernanceSdbipPanel
        apiUrl="http://localhost:4000/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        currentSubject="same-actor"
        permissions={['governance:read']}
        roles={['auditor']}
        activeView="scorecards"
        fetchImpl={mockFetch}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('SC-NMA-EXEC-2027')).toBeInTheDocument();
      expect(screen.getByText(/Composite Scoring Disabled/i)).toBeInTheDocument();
    });
  });
});
