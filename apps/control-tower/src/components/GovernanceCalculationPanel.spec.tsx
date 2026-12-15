import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { GovernanceCalculationPanel } from './GovernanceCalculationPanel';

function makeMockFetch(overrides?: {
  onMutation?: (query: string, variables: Record<string, unknown>) => unknown;
}) {
  return jest.fn((_url: string | URL | Request, init?: RequestInit) => {
    const rawBody = typeof init?.body === 'string' ? init.body : '{}';
    const body = JSON.parse(rawBody) as {
      query?: string;
      variables?: Record<string, unknown>;
    };
    const q = body.query ?? '';
    let data: Record<string, unknown> = {};

    if (q.includes('calculationMethodologies')) {
      data = {
        calculationMethodologies: {
          edges: [
            {
              cursor: 'c1',
              node: {
                id: 'meth-1',
                indicatorVersionId: 'iv-1',
                indicatorCode: 'KPI-WTR-SLA-01',
                indicatorName: 'Water Burst SLA (%)',
                indicatorVersionNumber: 1,
                code: 'METH-WTR-SLA-01-V1',
                name: 'Declarative Water Burst SLA Percentage',
                description: 'Closed-grammar percentage calculation.',
                formulaKind: 'percentage',
                sourceKind: 'm360_service',
                config: {
                  metricKey: 'service_sla_compliance_pct',
                  serviceCategoryFilter: 'water_burst',
                  priorityFilter: null,
                  departmentFilter: null,
                  sourceTableRef: 'tenant.canonical_service_request',
                  excludeGracePeriodRecords: true,
                  verifiedRecordsOnly: true,
                  scaleDigits: 4,
                },
                methodologySha256: 'a'.repeat(64),
                isActive: true,
                isSynthetic: true,
                createdBy: 'seed-governance-s3',
                createdAt: '2026-12-10T08:00:00.000Z',
                updatedAt: '2026-12-10T08:00:00.000Z',
              },
            },
          ],
          pageInfo: { hasNextPage: false, endCursor: 'c1' },
        },
      };
    } else if (q.includes('calculationExecutions')) {
      data = {
        calculationExecutions: {
          edges: [
            {
              cursor: 'e1',
              node: {
                id: 'exec-1',
                executionRef: 'CALC-NMA-WTR-SLA-Q1',
                indicatorVersionId: 'iv-1',
                indicatorCode: 'KPI-WTR-SLA-01',
                indicatorName: 'Water Burst SLA (%)',
                calculationMethodologyId: 'meth-1',
                methodologyCode: 'METH-WTR-SLA-01-V1',
                formulaKind: 'percentage',
                sourceKind: 'm360_service',
                reportingPeriodCode: 'Q1',
                periodStart: '2026-07-01',
                periodEnd: '2026-09-30',
                sourceDatasetVersions: [],
                sourceRecordRefs: ['SR-1001'],
                numeratorValue: '337.0000',
                denominatorValue: '400.0000',
                exclusionCount: 4,
                exclusionRefs: [],
                computedValue: '84.2500',
                computedText: null,
                milestoneCompleted: null,
                outcome: 'achieved',
                varianceValue: '4.2500',
                isZeroDenominator: false,
                dataQualityWarnings: [],
                status: 'completed',
                durationMs: 12,
                reproducibilitySha256: 'b'.repeat(64),
                executedBy: 'seed-governance-s3',
                executedAt: '2026-10-05T08:00:00.000Z',
                correlationId: null,
                isSynthetic: true,
              },
            },
          ],
          pageInfo: { hasNextPage: false, endCursor: 'e1' },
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
                performancePlanVersionId: 'pv-1',
                performancePlanCode: 'SDBIP-NMA-FY2026-27',
                indicatorVersionId: 'iv-1',
                indicatorCode: 'KPI-WTR-SLA-01',
                indicatorName: 'Water Burst SLA (%)',
                unitOfMeasure: '%',
                targetDirection: 'higher_is_better',
                responsibleDepartment: 'Water & Sanitation',
                indicatorTargetId: 'tgt-1',
                targetValue: '80.0000',
                thresholdMin: null,
                thresholdMax: null,
                calculationExecutionId: 'exec-1',
                executionRef: 'CALC-NMA-WTR-SLA-Q1',
                reportingPeriodCode: 'Q1',
                periodStart: '2026-07-01',
                periodEnd: '2026-09-30',
                sourceMode: 'automated_calculation',
                resultValue: '84.2500',
                effectiveValue: '83.5000',
                resultText: null,
                effectiveText: null,
                milestoneCompleted: null,
                numeratorValue: '337.0000',
                denominatorValue: '400.0000',
                isZeroDenominator: false,
                outcome: 'achieved',
                effectiveOutcome: 'achieved',
                varianceValue: '4.2500',
                dataQualityWarnings: [],
                isLocked: true,
                isRestated: true,
                lockedAt: '2026-10-10T14:00:00.000Z',
                resultSha256: 'c'.repeat(64),
                isDemonstrationResult: true,
                isSynthetic: true,
                recordedBy: 'seed-pms-officer',
                submission: {
                  id: 'sub-1',
                  submissionRef: 'SUB-NMA-WTR-SLA-Q1',
                  status: 'restated',
                  submittedBy: 'seed-pms-officer',
                  submittedAt: '2026-10-06T09:00:00.000Z',
                  approvedBy: 'seed-governance-approver',
                  approvedAt: '2026-10-10T14:00:00.000Z',
                  lockedAt: '2026-10-10T14:00:00.000Z',
                },
                adjustments: [],
                updatedAt: '2026-10-19T15:00:00.000Z',
              },
            },
            {
              cursor: 'r2',
              node: {
                id: 'res-2',
                performancePlanVersionId: 'pv-1',
                performancePlanCode: 'SDBIP-NMA-FY2026-27',
                indicatorVersionId: 'iv-2',
                indicatorCode: 'KPI-REV-BILL-04',
                indicatorName: 'Billing Completeness (%)',
                unitOfMeasure: '%',
                targetDirection: 'higher_is_better',
                responsibleDepartment: 'Finance',
                indicatorTargetId: 'tgt-2',
                targetValue: '94.0000',
                thresholdMin: null,
                thresholdMax: null,
                calculationExecutionId: null,
                executionRef: null,
                reportingPeriodCode: 'FY2026/27',
                periodStart: '2026-07-01',
                periodEnd: '2027-06-30',
                sourceMode: 'automated_calculation',
                resultValue: null,
                effectiveValue: null,
                resultText: null,
                effectiveText: null,
                milestoneCompleted: null,
                numeratorValue: '0.0000',
                denominatorValue: '0.0000',
                isZeroDenominator: true,
                outcome: 'not_applicable',
                effectiveOutcome: 'not_applicable',
                varianceValue: null,
                dataQualityWarnings: ['Denominator equals zero; not_applicable'],
                isLocked: false,
                isRestated: false,
                lockedAt: null,
                resultSha256: 'd'.repeat(64),
                isDemonstrationResult: true,
                isSynthetic: true,
                recordedBy: 'seed-pms-officer',
                submission: {
                  id: 'sub-2',
                  submissionRef: 'SUB-NMA-REV-BILL-ANN',
                  status: 'calculated',
                  submittedBy: null,
                  submittedAt: null,
                  approvedBy: null,
                  approvedAt: null,
                  lockedAt: null,
                },
                adjustments: [],
                updatedAt: '2026-12-10T09:00:00.000Z',
              },
            },
          ],
          pageInfo: { hasNextPage: false, endCursor: 'r2' },
        },
      };
    } else if (q.includes('performanceSubmissions')) {
      data = {
        performanceSubmissions: {
          edges: [
            {
              cursor: 's1',
              node: {
                id: 'sub-1',
                submissionRef: 'SUB-NMA-WTR-SLA-Q1',
                indicatorResultId: 'res-1',
                indicatorCode: 'KPI-WTR-SLA-01',
                indicatorName: 'Water Burst SLA (%)',
                reportingPeriodCode: 'Q1',
                originalResultValue: '84.2500',
                effectiveResultValue: '83.5000',
                effectiveOutcome: 'achieved',
                isLocked: true,
                ownerOrgUnitId: null,
                ownerOrgUnitCode: 'WATER-ENT',
                status: 'restated',
                narrativeSummary: 'Q1 water burst SLA verified and restated.',
                correctiveActionNote: null,
                submittedBy: 'seed-pms-officer',
                submittedAt: '2026-10-06T09:00:00.000Z',
                reviewedBy: 'seed-pms-reviewer',
                reviewedAt: '2026-10-08T11:30:00.000Z',
                approvedBy: 'seed-governance-approver',
                approvedAt: '2026-10-10T14:00:00.000Z',
                lockedAt: '2026-10-10T14:00:00.000Z',
                rowVersion: 4,
                isSynthetic: true,
                reviews: [],
                adjustments: [
                  {
                    id: 'adj-1',
                    indicatorResultId: 'res-1',
                    submissionId: 'sub-1',
                    adjustmentRef: 'ADJ-NMA-WTR-SLA-Q1-01',
                    originalValue: '84.2500',
                    revisedValue: '83.5000',
                    originalText: null,
                    revisedText: null,
                    originalOutcome: 'achieved',
                    revisedOutcome: 'achieved',
                    restatementReason: 'Internal audit removed 3 duplicate tickets.',
                    supportingEvidenceRef: 'SYNTH-IA-MEMO-NMA-2026-Q1',
                    evidenceDocumentId: null,
                    requestedBy: 'seed-pms-officer',
                    requestedAt: '2026-10-18T09:00:00.000Z',
                    approvedBy: 'seed-governance-approver',
                    approvedAt: '2026-10-19T15:00:00.000Z',
                    adjustmentSha256: 'e'.repeat(64),
                    isSynthetic: true,
                  },
                ],
                updatedAt: '2026-10-19T15:00:00.000Z',
              },
            },
            {
              cursor: 's2',
              node: {
                id: 'sub-ev',
                submissionRef: 'SUB-NMA-GOV-MIL-Q2',
                indicatorResultId: 'res-mil',
                indicatorCode: 'KPI-GOV-MIL-07',
                indicatorName: 'Mid-Year PoE Pack',
                reportingPeriodCode: 'Q2',
                originalResultValue: '1.0000',
                effectiveResultValue: '1.0000',
                effectiveOutcome: 'achieved',
                isLocked: false,
                ownerOrgUnitId: null,
                ownerOrgUnitCode: 'FIN-DEPT',
                status: 'evidence_review',
                narrativeSummary: 'Awaiting independent maker-checker approval.',
                correctiveActionNote: null,
                submittedBy: 'current-user-sub',
                submittedAt: '2026-12-12T10:30:00.000Z',
                reviewedBy: 'seed-pms-reviewer',
                reviewedAt: '2026-12-13T09:00:00.000Z',
                approvedBy: null,
                approvedAt: null,
                lockedAt: null,
                rowVersion: 2,
                isSynthetic: true,
                reviews: [],
                adjustments: [],
                updatedAt: '2026-12-13T09:00:00.000Z',
              },
            },
          ],
          pageInfo: { hasNextPage: false, endCursor: 's2' },
        },
      };
    } else if (q.includes('performancePlans')) {
      data = {
        performancePlans: {
          edges: [
            {
              cursor: 'p1',
              node: {
                id: 'plan-1',
                code: 'SDBIP-NMA-FY2026-27',
                name: 'Municipal SDBIP FY2026/27',
                versions: [{ id: 'pv-1', versionNumber: 1, status: 'approved' }],
              },
            },
          ],
          pageInfo: { hasNextPage: false, endCursor: 'p1' },
        },
      };
    } else if (q.includes('indicatorDefinitions')) {
      data = {
        indicatorDefinitions: {
          edges: [
            {
              cursor: 'i1',
              node: {
                id: 'ind-1',
                code: 'KPI-WTR-SLA-01',
                name: 'Water Burst SLA (%)',
                versions: [{ id: 'iv-1', versionNumber: 1, status: 'approved' }],
              },
            },
          ],
          pageInfo: { hasNextPage: false, endCursor: 'i1' },
        },
      };
    } else if (q.includes('performanceScorecards')) {
      data = {
        performanceScorecards: [
          {
            id: 'sc-1',
            code: 'SC-NMA-EXEC-2027',
            name: 'Executive Scorecard FY2026/27',
            scorecardType: 'municipal_executive',
            allowCompositeScore: false,
          },
        ],
      };
    } else if (q.includes('performanceScorecard(')) {
      data = {
        performanceScorecard: {
          scorecardId: 'sc-1',
          scorecardCode: 'SC-NMA-EXEC-2027',
          scorecardName: 'Executive Scorecard FY2026/27',
          scorecardType: 'municipal_executive',
          performancePlanVersionId: 'pv-1',
          reportingPeriodCode: 'FY2026/27',
          allowCompositeScore: false,
          compositeMethodologyRef: null,
          totalIndicators: 8,
          achievedCount: 3,
          notAchievedCount: 1,
          pendingVerificationCount: 0,
          insufficientDataCount: 3,
          notApplicableCount: 1,
          compositeScorePct: null,
          compositeScoreNotice: 'Composite scoring is disabled by default (Phase 5 §15).',
          rows: [
            {
              indicatorDefinitionId: 'ind-1',
              indicatorCode: 'KPI-WTR-SLA-01',
              indicatorName: 'Water Burst SLA (%)',
              groupName: 'Basic Services',
              weightPct: null,
              targetDirection: 'higher_is_better',
              unitOfMeasure: '%',
              targetValue: '85.0000',
              thresholdMin: null,
              thresholdMax: null,
              actualValue: '83.5000',
              actualText: null,
              varianceValue: '-1.5000',
              outcome: 'achieved',
              submissionStatus: 'restated',
              isZeroDenominator: false,
              isRestated: true,
            },
          ],
        },
      };
    } else if (q.includes('budgetPerformance')) {
      data = {
        budgetPerformance: {
          financialYearEnd: 2027,
          financialYearLabel: 'FY2026/27',
          demarcationCode: 'NMA',
          accountingBasis: 'approved_budget',
          dataProvenanceLabel: 'synthetic_programme_allocations_only',
          publicDataPeriodLabel: null,
          publicActualBasis: null,
          publicBudgetBasis: null,
          originalBudgetZar: null,
          adjustedBudgetZar: null,
          actualExpenditureZar: null,
          budgetVarianceZar: null,
          expenditureExecutionPct: null,
          capitalBudgetZar: null,
          capitalActualZar: null,
          capexExecutionPct: null,
          operationalBudgetZar: null,
          operationalActualZar: null,
          opexExecutionPct: null,
          revenueActualZar: null,
          grantAllocationZar: null,
          grantExpenditureZar: null,
          grantUtilisationPct: null,
          repairsMaintenanceZar: null,
          repairsMaintenanceSharePct: null,
          programmeIndicativeBudgetTotalZar: '4010000000.00',
          sdbipTargetAllocatedBudgetTotalZar: '680000000.00',
          verifiedRevenueRecoveriesZar: '619.29',
          unverifiedRevenueExposureZar: '2840.29',
          programmeLines: [
            {
              programmeId: 'prg-1',
              programmeCode: 'PRG-WTR-01',
              programmeName: 'Water Reticulation Renewal',
              responsibleDepartment: 'Water & Sanitation Services',
              indicativeBudgetZar: '1200000000.00',
              targetAllocatedZar: '165000000.00',
            },
          ],
          outcomeDisclaimer:
            'Budget expenditure and variance do not by themselves establish operational service delivery outcomes (Phase 5 §16).',
        },
      };
    } else if (q.includes('mutation') && overrides?.onMutation) {
      data = overrides.onMutation(q, body.variables ?? {}) as Record<string, unknown>;
    }

    return Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ data }),
    } as Response);
  }) as unknown as typeof fetch;
}

describe('GovernanceCalculationPanel (Phase 5 Sprint 3)', () => {
  it('renders declarative methodologies, results (including zero-denominator & restated badges), and executes calculations', async () => {
    const fetchMock = makeMockFetch({
      onMutation: (q) => {
        if (q.includes('calculateIndicator')) {
          return {
            calculateIndicator: {
              execution: {
                id: 'exec-new',
                executionRef: 'CALC-Q2-TEST',
                computedValue: '85.0000',
                outcome: 'achieved',
                varianceValue: '2.5000',
                isZeroDenominator: false,
                dataQualityWarnings: [],
                reproducibilitySha256: 'f'.repeat(64),
              },
              result: {
                id: 'res-new',
                indicatorCode: 'KPI-WTR-SLA-01',
                reportingPeriodCode: 'Q2',
                resultValue: '85.0000',
                effectiveValue: '85.0000',
                outcome: 'achieved',
                effectiveOutcome: 'achieved',
                isLocked: false,
                isRestated: false,
              },
            },
          };
        }
        return {};
      },
    });

    render(
      <GovernanceCalculationPanel
        apiUrl="http://localhost:36100/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        currentSubject="approver-sub"
        permissions={['governance:manage', 'governance:approve']}
        roles={['tenant_admin']}
        activeView="calculations"
        fetchImpl={fetchMock}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('METH-WTR-SLA-01-V1')).toBeInTheDocument();
    });
    expect(screen.getByText('N/A (0 denom)')).toBeInTheDocument();
    expect(screen.getByText('restated')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Calculate Now' }));
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent("Executed calculation 'CALC-Q2-TEST'");
    });
  });

  it('renders submissions with maker-checker SoD self-approval block and restatement ledger', async () => {
    render(
      <GovernanceCalculationPanel
        apiUrl="http://localhost:36100/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        currentSubject="current-user-sub"
        permissions={['governance:manage', 'governance:approve']}
        roles={['tenant_admin']}
        activeView="submissions"
        fetchImpl={makeMockFetch()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('SUB-NMA-WTR-SLA-Q1')).toBeInTheDocument();
    });
    expect(screen.getByText('ADJ-NMA-WTR-SLA-Q1-01')).toBeInTheDocument();
    const sodBtn = screen.getByRole('button', { name: 'SoD Blocked (Self)' });
    expect(sodBtn).toBeDisabled();
  });

  it('renders non-composite organisational scorecard evaluation (Phase 5 §15) and budget performance (C5/§16)', async () => {
    const { rerender } = render(
      <GovernanceCalculationPanel
        apiUrl="http://localhost:36100/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        currentSubject="analyst-sub"
        permissions={[]}
        roles={['analyst']}
        activeView="scorecard_eval"
        fetchImpl={makeMockFetch()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/Composite scoring is disabled by default/i)).toBeInTheDocument();
    });
    expect(screen.getByText('compositeScorePct = null')).toBeInTheDocument();

    rerender(
      <GovernanceCalculationPanel
        apiUrl="http://localhost:36100/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        currentSubject="analyst-sub"
        permissions={[]}
        roles={['analyst']}
        activeView="budget_perf"
        fetchImpl={makeMockFetch()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Verified Revenue Recoveries (C5)')).toBeInTheDocument();
    });
    expect(screen.getByText('Unverified Revenue Exposure (Separate)')).toBeInTheDocument();
    expect(screen.getByText('PRG-WTR-01')).toBeInTheDocument();
  });
});
