import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ResearchFinancialIntelligencePanel } from './ResearchFinancialIntelligencePanel';

function mockResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

describe('ResearchFinancialIntelligencePanel (Phase 2 Sprint 3 Gold Financial & Infrastructure Dashboards)', () => {
  it('renders National Overview, Revenue, Expenditure, Capital & Maintenance views and queues Gold view refresh', async () => {
    const mockFetch = ((_url: string, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? init.body : '';

      if (body.includes('ResearchNationalOverview')) {
        return Promise.resolve(
          mockResponse({
            data: {
              researchNationalOverview: {
                financialYearEnd: 2023,
                periodLabel: 'FY2022/23 Annual',
                totalMunicipalitiesCatalogued: 292,
                activeMetrosCount: 8,
                metrosWithFinancialData: 8,
                aggregateOperatingRevenue: '288340008863.00',
                aggregateOperatingExpenditure: '287511889023.00',
                aggregateCapitalAcquisition: '68022776216.00',
                aggregateRepairsMaintenance: '12083400837.00',
                aggregateUifwTotal: '15022413819.00',
                aggregateAgedDebtors: '163522922805.00',
                auditOpinionDistribution: [
                  { opinionCode: 'unqualified', opinionLabel: 'Unqualified - No findings', count: 1 },
                  {
                    opinionCode: 'unqualified_emphasis_of_matter',
                    opinionLabel: 'Unqualified - Emphasis of Matter items',
                    count: 4,
                  },
                  { opinionCode: 'qualified', opinionLabel: 'Qualified', count: 3 },
                ],
                metros: [
                  {
                    demarcationCode: 'JHB',
                    municipalityName: 'City of Johannesburg',
                    provinceCode: 'GT',
                    actualBasis: 'AUDA',
                    operatingRevenue: '60648176628.00',
                    operatingExpenditure: '61017743170.00',
                    operatingSurplusDeficit: '-369566542.00',
                    capitalAcquisitionTotal: '6645901983.00',
                    repairsMaintenance: '1489850768.00',
                    uifwTotal: '2109906000.00',
                    agedDebtorsTotal: '48388506940.00',
                    agedCreditorsTotal: '8057920285.00',
                    auditOpinionCode: 'unqualified_emphasis_of_matter',
                    auditOpinionLabel: 'Unqualified - Emphasis of Matter items',
                  },
                ],
                source: {
                  url: 'https://municipaldata.treasury.gov.za/api/cubes/incexp_v2/facts',
                  retrievedAt: '2026-12-13T10:00:00Z',
                  isRealTime: false,
                },
                periodicDataNotice:
                  'Published periodic municipal reporting data from the National Treasury Local Government Database — not real-time operational data.',
                disclaimer: 'Municipal360 is not endorsed or certified by National Treasury.',
                attributionNotice: 'Source: National Treasury, Municipal Finance Data.',
              },
            },
          }),
        );
      }

      if (body.includes('ResearchRevenueExpenditureAnalysis')) {
        const isExpenditure = body.includes('"flowClass":"expenditure"');
        return Promise.resolve(
          mockResponse({
            data: {
              researchRevenueExpenditureAnalysis: isExpenditure
                ? {
                    demarcationCode: 'JHB',
                    financialYearEnd: 2023,
                    flowClass: 'expenditure',
                    actualBasis: 'AUDA',
                    budgetBasis: 'ADJB',
                    totalActual: '61017743170.00',
                    totalBudget: '65191197370.00',
                    nonCashOpexTotal: '9644209870.00',
                    rows: [
                      {
                        itemCode: '3100',
                        itemLabel: 'Employee related costs',
                        isNonCashOpex: false,
                        actualAmount: '15756481281.00',
                        budgetAmount: '17429220314.00',
                        varianceAmount: '-1672739033.00',
                        variancePct: '-9.60',
                        shareOfActualPct: '25.82',
                      },
                      {
                        itemCode: '3500',
                        itemLabel: 'Depreciation and amortisation',
                        isNonCashOpex: true,
                        actualAmount: '4500000000.00',
                        budgetAmount: '4200000000.00',
                        varianceAmount: '300000000.00',
                        variancePct: '7.14',
                        shareOfActualPct: '7.37',
                      },
                    ],
                    source: {
                      url: 'https://municipaldata.treasury.gov.za/api/cubes/incexp_v2/facts',
                      retrievedAt: '2026-12-13T10:00:00Z',
                      isRealTime: false,
                    },
                    attributionNotice: 'Source: National Treasury incexp_v2.',
                  }
                : {
                    demarcationCode: 'JHB',
                    financialYearEnd: 2023,
                    flowClass: 'revenue',
                    actualBasis: 'AUDA',
                    budgetBasis: 'ADJB',
                    totalActual: '60648176628.00',
                    totalBudget: '67209556748.00',
                    nonCashOpexTotal: null,
                    rows: [
                      {
                        itemCode: '0300',
                        itemLabel: 'Service charges - Electricity',
                        isNonCashOpex: false,
                        actualAmount: '17255107656.00',
                        budgetAmount: '19483832311.00',
                        varianceAmount: '-2228724655.00',
                        variancePct: '-11.44',
                        shareOfActualPct: '28.45',
                      },
                    ],
                    source: {
                      url: 'https://municipaldata.treasury.gov.za/api/cubes/incexp_v2/facts',
                      retrievedAt: '2026-12-13T10:00:00Z',
                      isRealTime: false,
                    },
                    attributionNotice: 'Source: National Treasury incexp_v2.',
                  },
            },
          }),
        );
      }

      if (body.includes('ResearchInfrastructureIntelligence')) {
        return Promise.resolve(
          mockResponse({
            data: {
              researchInfrastructureIntelligence: {
                demarcationCode: 'JHB',
                financialYearEnd: 2023,
                actualBasis: 'AUDA',
                budgetBasis: 'ADJB',
                capitalTotalActual: '6645901983.00',
                capitalTotalBudget: '6469928181.00',
                renewalAndUpgradingSharePct: '46.91',
                repairsMaintenanceTotal: '1489850768.00',
                ppeAndInvestmentProperty: '85789918474.00',
                repairsMaintenancePctPpe: '1.74',
                capitalMix: [
                  {
                    capitalTypeCode: 'NEW',
                    actualAmount: '3527992526.00',
                    budgetAmount: '3265755381.00',
                    shareOfActualPct: '53.09',
                  },
                  {
                    capitalTypeCode: 'RENEWAL',
                    actualAmount: '1062874104.00',
                    budgetAmount: '1162111000.00',
                    shareOfActualPct: '15.99',
                  },
                  {
                    capitalTypeCode: 'UPGRADING',
                    actualAmount: '2055035353.00',
                    budgetAmount: '2042061800.00',
                    shareOfActualPct: '30.92',
                  },
                ],
                topCapitalFunctions: [
                  {
                    functionCode: '2401',
                    functionLabel: 'Housing',
                    newAmount: '851729464.00',
                    renewalAmount: '36549000.00',
                    upgradingAmount: '450883000.00',
                    totalAmount: '1339161464.00',
                  },
                ],
                repairsMaintenanceItems: [
                  {
                    itemCode: '6001',
                    itemLabel: 'Employee Related Costs',
                    actualAmount: '2931249.00',
                    budgetAmount: null,
                    shareOfActualPct: '0.20',
                  },
                  {
                    itemCode: '6003',
                    itemLabel: 'Contracted Services',
                    actualAmount: '1415990072.00',
                    budgetAmount: '2980845716.00',
                    shareOfActualPct: '95.04',
                  },
                ],
                source: {
                  url: 'https://municipaldata.treasury.gov.za/api/cubes/capital_v2/facts',
                  retrievedAt: '2026-12-13T10:00:00Z',
                  isRealTime: false,
                },
                attributionNotice: 'Source: National Treasury capital_v2 + repmaint_v2.',
                methodologyNotice:
                  'Capital figures exclude DEPRECIATION and REPAIR_MNT rows in capital_v2. Analytical indicators only (not official regulatory norms; AGENTS.md C9).',
              },
            },
          }),
        );
      }

      if (body.includes('RefreshResearchViews')) {
        return Promise.resolve(
          mockResponse({
            data: {
              refreshResearchViews: {
                jobId: 'research-refresh-views-123',
                queue: 'analytics',
                jobName: 'research.refresh_views',
              },
            },
          }),
        );
      }

      return Promise.resolve(mockResponse({ data: {} }));
    }) as unknown as typeof fetch;

    render(
      <ResearchFinancialIntelligencePanel
        apiUrl="http://localhost:36000/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        canManagePipeline={true}
        fetchImpl={mockFetch}
      />,
    );

    // 1. National Overview renders 8-metro KPIs, JHB row, periodic notice, and non-endorsement disclaimer
    await waitFor(() => {
      expect(screen.getByText(/City of Johannesburg/)).toBeTruthy();
    });
    expect(screen.getByText(/R 288\.34 bn/)).toBeTruthy();
    expect(screen.getByText(/not endorsed or certified by National Treasury/i)).toBeTruthy();

    // Queue concurrent Gold view refresh
    fireEvent.click(screen.getByRole('button', { name: /Refresh Gold Views/i }));
    await waitFor(() => {
      expect(screen.getByText(/research-refresh-views-123/)).toBeTruthy();
    });

    // 2. Revenue Analysis
    fireEvent.click(screen.getByRole('tab', { name: /Revenue Analysis/i }));
    await waitFor(() => {
      expect(screen.getByText('Service charges - Electricity')).toBeTruthy();
    });
    expect(screen.getByText('28.45%')).toBeTruthy();

    // 3. Expenditure Analysis with Non-Cash Opex badge
    fireEvent.click(screen.getByRole('tab', { name: /Expenditure Analysis/i }));
    await waitFor(() => {
      expect(screen.getByText('Depreciation and amortisation')).toBeTruthy();
    });
    expect(screen.getByText('Non-Cash')).toBeTruthy();

    // 4. Capital & Infrastructure view with Renewal & Upgrading Share % and Housing function
    fireEvent.click(screen.getByRole('tab', { name: /Capital & Infrastructure/i }));
    await waitFor(() => {
      expect(screen.getByText('46.91%')).toBeTruthy();
    });
    expect(screen.getByText('Housing')).toBeTruthy();
    expect(screen.getByText(/exclude DEPRECIATION and REPAIR_MNT/i)).toBeTruthy();

    // 5. Maintenance Analysis view with 1.74% R&M % of PPE and NULL budget dash preservation
    fireEvent.click(screen.getByRole('tab', { name: /Maintenance Analysis/i }));
    await waitFor(() => {
      expect(screen.getByText('1.74%')).toBeTruthy();
    });
    expect(screen.getByText('Contracted Services')).toBeTruthy();
    expect(screen.getByText('95.04%')).toBeTruthy();
  });
});
