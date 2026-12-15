import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { GovernanceWorkspacePanel } from './GovernanceWorkspacePanel';

function mockResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

describe('GovernanceWorkspacePanel (Phase 5 Sprint 1)', () => {
  it('renders M360 Governance KPIs, C7/C9/C10 notice, versioned IDPs, KPAs, objectives, programmes, and enforces SoD hint', async () => {
    const calledOps: string[] = [];

    const mockFetch = ((_url: string, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? init.body : '';

      if (body.includes('GovernanceOverview')) {
        calledOps.push('GovernanceOverview');
        return Promise.resolve(
          mockResponse({
            data: {
              governanceOverview: {
                totalPlans: 2,
                idpPlans: 1,
                approvedVersions: 2,
                draftVersions: 1,
                inReviewVersions: 1,
                supersededVersions: 0,
                totalKpas: 5,
                totalObjectives: 6,
                totalProgrammes: 5,
                totalInitiatives: 6,
                totalObjectiveProgrammeLinks: 8,
                totalIndicativeAllocationZar: '1380000000.00',
                hasSyntheticData: true,
                isDemonstrationBaseline: true,
              },
            },
          }),
        );
      }
      if (body.includes('GovernanceStrategicPlans')) {
        calledOps.push('GovernanceStrategicPlans');
        return Promise.resolve(
          mockResponse({
            data: {
              strategicPlans: {
                edges: [
                  {
                    cursor: 'cur-1',
                    node: {
                      id: 'plan-1',
                      code: 'IDP-NMA-2023-2027',
                      name: 'Integrated Development Plan FY2022/23–FY2026/27 (NMA Demo)',
                      planType: 'idp',
                      municipalEntity: 'Nelson Mandela Bay Core Administration',
                      ownerOrgUnitId: 'ou-fin',
                      ownerOrgUnitCode: 'FIN-DEPT',
                      ownerOrgUnitName: 'Finance Department',
                      cycleStartYear: 2023,
                      cycleEndYear: 2027,
                      cycleLabel: 'FY2022/23–FY2026/27',
                      description: 'Synthetic demonstration IDP',
                      isSynthetic: true,
                      version: 1,
                      createdBy: 'seed-planner-maker',
                      createdAt: '2026-07-01T00:00:00.000Z',
                      updatedAt: '2026-07-01T00:00:00.000Z',
                      versions: [
                        {
                          id: 'ver-2',
                          strategicPlanId: 'plan-1',
                          versionNumber: 2,
                          title: 'Mid-Term IDP Amendment FY2026/27 (In Review)',
                          status: 'in_review',
                          vision: 'Resilient Demo Metro Vision',
                          mission: 'Accountable Demo Mission',
                          strategicPriorities: [
                            { code: 'PRI-01', title: 'Water Reliability', description: null },
                          ],
                          effectiveFrom: '2026-07-01',
                          effectiveTo: '2027-06-30',
                          councilResolutionRef: null,
                          amendmentReason: 'Mid-term budget review',
                          approvalNotes: null,
                          documentId: null,
                          documentFilename: null,
                          snapshotSha256: 'a'.repeat(64),
                          isDemonstrationPlan: true,
                          isSynthetic: true,
                          createdBy: 'planner-maker',
                          submittedBy: 'planner-maker',
                          submittedAt: '2026-07-02T00:00:00.000Z',
                          approvedBy: null,
                          approvedAt: null,
                          kpaCount: 5,
                          objectiveCount: 6,
                          programmeCount: 5,
                          rowVersion: 2,
                          createdAt: '2026-07-01T00:00:00.000Z',
                          updatedAt: '2026-07-02T00:00:00.000Z',
                        },
                      ],
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'cur-1' },
              },
            },
          }),
        );
      }
      if (body.includes('GovernanceKeyPerformanceAreas')) {
        return Promise.resolve(
          mockResponse({
            data: {
              keyPerformanceAreas: [
                {
                  id: 'kpa-1',
                  planVersionId: 'ver-2',
                  planCode: 'IDP-NMA-2023-2027',
                  planName: 'IDP NMA Demo',
                  planVersionNumber: 2,
                  planVersionStatus: 'in_review',
                  code: 'KPA-BSD',
                  name: 'Basic Service Delivery & Infrastructure Assurance (Demo)',
                  description: null,
                  displayOrder: 1,
                  weightPct: '35.00',
                  isDemonstrationKpa: true,
                  isSynthetic: true,
                  objectiveCount: 2,
                  version: 1,
                  createdAt: '2026-07-01T00:00:00.000Z',
                  updatedAt: '2026-07-01T00:00:00.000Z',
                },
              ],
            },
          }),
        );
      }
      if (body.includes('GovernanceStrategicObjectives')) {
        return Promise.resolve(
          mockResponse({
            data: {
              strategicObjectives: [
                {
                  id: 'obj-1',
                  planVersionId: 'ver-2',
                  planCode: 'IDP-NMA-2023-2027',
                  planVersionNumber: 2,
                  planVersionStatus: 'in_review',
                  keyPerformanceAreaId: 'kpa-1',
                  keyPerformanceAreaCode: 'KPA-BSD',
                  keyPerformanceAreaName: 'Basic Service Delivery',
                  code: 'OBJ-WATER-01',
                  name: 'Improve Potable Water Supply Continuity (Demo)',
                  description: null,
                  expectedOutcome: 'Faster verified restoration of water supply.',
                  ownerOrgUnitId: 'ou-wtr',
                  ownerOrgUnitCode: 'WATER-ENT',
                  ownerOrgUnitName: 'Water Utility',
                  responsibleDepartment: 'Water & Sanitation Services',
                  responsibleOfficialRef: 'ROLE-EXEC-WATER-NMA',
                  indicativeBudgetZar: '420000000.00',
                  priorityOrder: 1,
                  isSynthetic: true,
                  linkedProgrammes: [
                    {
                      id: 'lnk-1',
                      targetId: 'prg-1',
                      targetCode: 'PRG-WATER-RES',
                      targetName: 'Water Turnaround',
                      contributionNotes: 'Primary delivery vehicle',
                      allocationWeightPct: '100.00',
                    },
                  ],
                  version: 1,
                  createdAt: '2026-07-01T00:00:00.000Z',
                  updatedAt: '2026-07-01T00:00:00.000Z',
                },
              ],
            },
          }),
        );
      }
      if (body.includes('GovernanceStrategicProgrammes')) {
        return Promise.resolve(
          mockResponse({
            data: {
              strategicProgrammes: [
                {
                  id: 'prg-1',
                  planVersionId: 'ver-2',
                  planCode: 'IDP-NMA-2023-2027',
                  planVersionNumber: 2,
                  planVersionStatus: 'in_review',
                  code: 'PRG-WATER-RES',
                  name: 'Water & Sanitation Infrastructure Turnaround Programme (Demo)',
                  description: null,
                  ownerOrgUnitId: 'ou-wtr',
                  ownerOrgUnitCode: 'WATER-ENT',
                  ownerOrgUnitName: 'Water Utility',
                  responsibleDepartment: 'Water & Sanitation Services',
                  responsibleOfficialRef: 'ROLE-PROG-WATER-NMA',
                  budgetReference: 'SYNTH-VOTE-NMA-WTR-01',
                  indicativeAllocationZar: '390000000.00',
                  startDate: '2022-07-01',
                  endDate: '2027-06-30',
                  status: 'active',
                  isSynthetic: true,
                  initiatives: [
                    {
                      id: 'init-1',
                      strategicProgrammeId: 'prg-1',
                      code: 'INIT-WTR-DMA',
                      name: 'Priority DMA Bulk Meter Calibration (Demo)',
                      description: null,
                      ownerOrgUnitId: 'ou-wtr',
                      ownerOrgUnitCode: 'WATER-ENT',
                      geoAreaId: null,
                      wardCode: 'WARD-01',
                      indicativeBudgetZar: '140000000.00',
                      plannedStartDate: '2025-07-01',
                      plannedEndDate: '2027-06-30',
                      status: 'in_progress',
                      isSynthetic: true,
                      version: 1,
                    },
                  ],
                  linkedObjectives: [
                    {
                      id: 'lnk-1',
                      targetId: 'obj-1',
                      targetCode: 'OBJ-WATER-01',
                      targetName: 'Water Continuity',
                      contributionNotes: 'Primary',
                      allocationWeightPct: '100.00',
                    },
                  ],
                  version: 1,
                  createdAt: '2026-07-01T00:00:00.000Z',
                  updatedAt: '2026-07-01T00:00:00.000Z',
                },
              ],
            },
          }),
        );
      }
      if (body.includes('ApproveStrategicPlanVersion')) {
        calledOps.push('ApproveStrategicPlanVersion');
        return Promise.resolve(
          mockResponse({
            data: {
              approveStrategicPlanVersion: {
                id: 'ver-2',
                versionNumber: 2,
                status: 'approved',
                councilResolutionRef: 'SYNTH-COUNCIL-2026-09',
                approvedBy: 'independent-checker',
                approvedAt: '2026-07-03T00:00:00.000Z',
                snapshotSha256: 'b'.repeat(64),
              },
            },
          }),
        );
      }
      return Promise.resolve(mockResponse({ data: {} }));
    }) as typeof fetch;

    render(
      <GovernanceWorkspacePanel
        apiUrl="http://localhost:4000/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        currentSubject="independent-checker"
        permissions={['governance:read', 'governance:manage', 'governance:approve']}
        roles={['tenant_admin']}
        fetchImpl={mockFetch}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/M360 Governance — Strategic Planning & IDP Foundation/i)).toBeInTheDocument();
      expect(screen.getByText(/Governance Assurance & Synthetic Data Notice/i)).toBeInTheDocument();
      expect(screen.getByText(/Across 5 configurable KPAs/i)).toBeInTheDocument();
    });

    // Switch to Strategic Plans & IDP Versions and execute maker-checker approval
    fireEvent.click(screen.getByRole('tab', { name: /Strategic Plans & IDP Versions/i }));
    await waitFor(() => {
      expect(screen.getByText('IDP-NMA-2023-2027')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Approve Version/i }));
    fireEvent.change(screen.getByPlaceholderText('SYNTH-COUNCIL-2026-01'), {
      target: { value: 'SYNTH-COUNCIL-2026-09' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Confirm Approval/i }));

    await waitFor(() => {
      expect(calledOps).toContain('ApproveStrategicPlanVersion');
      expect(screen.getByRole('status')).toHaveTextContent(/Approved version v2/i);
    });

    // Switch to KPAs & Strategic Objectives tab
    fireEvent.click(screen.getByRole('tab', { name: /KPAs & Strategic Objectives/i }));
    await waitFor(() => {
      expect(screen.getAllByText('KPA-BSD').length).toBeGreaterThanOrEqual(2);
      expect(screen.getByText('OBJ-WATER-01')).toBeInTheDocument();
    });

    // Switch to Programmes, Initiatives & Alignment tab
    fireEvent.click(screen.getByRole('tab', { name: /Programmes, Initiatives & Alignment/i }));
    await waitFor(() => {
      expect(screen.getByText('PRG-WATER-RES')).toBeInTheDocument();
      expect(screen.getByText('INIT-WTR-DMA')).toBeInTheDocument();
    });
  });

  it('hides admin synthetic import and disables self-approval when currentSubject matches submittedBy', async () => {
    const mockFetch = ((_url: string, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? init.body : '';
      if (body.includes('GovernanceOverview')) {
        return Promise.resolve(
          mockResponse({
            data: {
              governanceOverview: {
                totalPlans: 1,
                idpPlans: 1,
                approvedVersions: 0,
                draftVersions: 0,
                inReviewVersions: 1,
                supersededVersions: 0,
                totalKpas: 1,
                totalObjectives: 1,
                totalProgrammes: 1,
                totalInitiatives: 0,
                totalObjectiveProgrammeLinks: 0,
                totalIndicativeAllocationZar: '0.00',
                hasSyntheticData: true,
                isDemonstrationBaseline: true,
              },
            },
          }),
        );
      }
      if (body.includes('GovernanceStrategicPlans')) {
        return Promise.resolve(
          mockResponse({
            data: {
              strategicPlans: {
                edges: [
                  {
                    cursor: 'c1',
                    node: {
                      id: 'p1',
                      code: 'IDP-SOD-1',
                      name: 'SoD Plan',
                      planType: 'idp',
                      municipalEntity: null,
                      ownerOrgUnitId: null,
                      ownerOrgUnitCode: null,
                      ownerOrgUnitName: null,
                      cycleStartYear: 2026,
                      cycleEndYear: 2030,
                      cycleLabel: 'FY2025/26–FY2029/30',
                      description: null,
                      isSynthetic: true,
                      version: 1,
                      createdBy: 'same-actor',
                      createdAt: '2026-07-01T00:00:00.000Z',
                      updatedAt: '2026-07-01T00:00:00.000Z',
                      versions: [
                        {
                          id: 'v1',
                          strategicPlanId: 'p1',
                          versionNumber: 1,
                          title: 'v1 In Review',
                          status: 'in_review',
                          vision: null,
                          mission: null,
                          strategicPriorities: [],
                          effectiveFrom: '2025-07-01',
                          effectiveTo: '2030-06-30',
                          councilResolutionRef: null,
                          amendmentReason: null,
                          approvalNotes: null,
                          documentId: null,
                          documentFilename: null,
                          snapshotSha256: 'c'.repeat(64),
                          isDemonstrationPlan: true,
                          isSynthetic: true,
                          createdBy: 'same-actor',
                          submittedBy: 'same-actor',
                          submittedAt: '2026-07-02T00:00:00.000Z',
                          approvedBy: null,
                          approvedAt: null,
                          kpaCount: 1,
                          objectiveCount: 1,
                          programmeCount: 1,
                          rowVersion: 2,
                          createdAt: '2026-07-01T00:00:00.000Z',
                          updatedAt: '2026-07-02T00:00:00.000Z',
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
      if (body.includes('GovernanceKeyPerformanceAreas')) {
        return Promise.resolve(mockResponse({ data: { keyPerformanceAreas: [] } }));
      }
      if (body.includes('GovernanceStrategicObjectives')) {
        return Promise.resolve(mockResponse({ data: { strategicObjectives: [] } }));
      }
      if (body.includes('GovernanceStrategicProgrammes')) {
        return Promise.resolve(mockResponse({ data: { strategicProgrammes: [] } }));
      }
      return Promise.resolve(mockResponse({ data: {} }));
    }) as typeof fetch;

    render(
      <GovernanceWorkspacePanel
        apiUrl="http://localhost:4000/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        currentSubject="same-actor"
        permissions={['governance:read', 'governance:approve']}
        roles={['auditor']}
        fetchImpl={mockFetch}
      />,
    );

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Import Synthetic Baseline/i })).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('tab', { name: /Strategic Plans & IDP Versions/i }));
    await waitFor(() => {
      const sodBtn = screen.getByRole('button', { name: /SoD: Independent Approver Required/i });
      expect(sodBtn).toBeDisabled();
    });
  });
});
