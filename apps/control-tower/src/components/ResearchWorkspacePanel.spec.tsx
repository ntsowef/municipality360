import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ResearchWorkspacePanel } from './ResearchWorkspacePanel';

function mockResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(typeof body === 'string' ? body : JSON.stringify(body)),
  } as unknown as Response;
}

describe('ResearchWorkspacePanel (M360 Research Explorer, Profile, Compare & Validation)', () => {
  it('renders peer-group explorer, opens municipality profile with attribution, compares indicators, and requests CSV/XLSX exports', async () => {
    const mockFetch = ((_url: string, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? init.body : '';

      if (body.includes('ResearchMunicipalities')) {
        return Promise.resolve(
          mockResponse({
            data: {
              researchMunicipalities: {
                edges: [
                  {
                    cursor: 'JHB',
                    node: {
                      id: 'm-jhb',
                      demarcationCode: 'JHB',
                      name: 'City of Johannesburg',
                      longName: 'City of Johannesburg, Gauteng',
                      category: 'A',
                      miifCategory: 'A',
                      peerGroupCode: 'A',
                      peerGroupLabel: 'Metropolitan Municipalities (Category A)',
                      provinceCode: 'GT',
                      provinceName: 'Gauteng',
                      population: 5600000,
                      isDisestablished: false,
                      source: {
                        url: 'https://municipaldata.treasury.gov.za/api/cubes/municipalities/facts',
                        retrievedAt: '2026-12-13T08:00:00Z',
                        isRealTime: false,
                      },
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'JHB' },
              },
            },
          }),
        );
      }

      if (body.includes('ResearchMunicipalityProfile')) {
        return Promise.resolve(
          mockResponse({
            data: {
              researchMunicipalityProfile: {
                municipality: {
                  id: 'm-jhb',
                  demarcationCode: 'JHB',
                  name: 'City of Johannesburg',
                  longName: 'City of Johannesburg, Gauteng',
                  category: 'A',
                  miifCategory: 'A',
                  peerGroupCode: 'A',
                  peerGroupLabel: 'Metropolitan Municipalities (Category A)',
                  provinceCode: 'GT',
                  provinceName: 'Gauteng',
                  population: 5600000,
                  source: {
                    url: 'https://municipaldata.treasury.gov.za/api/cubes/municipalities/facts',
                    retrievedAt: '2026-12-13T08:00:00Z',
                    isRealTime: false,
                  },
                },
                availableYears: [2023],
                selectedYear: 2023,
                indicators: [
                  {
                    id: 'iv-1',
                    demarcationCode: 'JHB',
                    financialYearEnd: 2023,
                    indicatorCode: 'research.repairs_maintenance_pct_ppe',
                    indicatorName: 'Repairs & Maintenance as % of PPE & Investment Property',
                    category: 'infrastructure',
                    unit: '%',
                    origin: 'm360',
                    direction: 'higher_is_better',
                    isVerifiedRegulatory: false,
                    value: '1.74',
                    numerator: '1489850768',
                    denominator: '85789918474',
                    valueBasis: 'AUDA',
                    budgetBasis: null,
                    primaryCube: 'repmaint_v2',
                    isProvisional: false,
                    methodology: 'repmaint_v2 / (0220 + 0230) * 100',
                    sourceCitation: 'National Treasury Municipal Finance Data API',
                    source: {
                      url: 'https://municipaldata.treasury.gov.za/api/cubes/repmaint_v2/facts',
                      retrievedAt: '2026-12-13T08:00:00Z',
                      isRealTime: false,
                    },
                    attributionNotice: 'Source: National Treasury, Municipal Finance Data',
                  },
                ],
                auditOpinions: [
                  {
                    financialYearEnd: 2023,
                    opinionCode: 'unqualified_emphasis_of_matter',
                    opinionLabel: 'Unqualified - Emphasis of Matter items',
                    reportUrl: null,
                    sourceRetrievedAt: '2026-12-13T08:00:00Z',
                  },
                ],
                dqWarningCount: 0,
                dqTotalChecks: 5,
                periodicDataNotice: 'Published periodic municipal reporting data — not real-time.',
                attributionNotice: 'Source: National Treasury',
                disclaimer: 'Municipal360 is not endorsed by National Treasury.',
              },
            },
          }),
        );
      }

      if (body.includes('ResearchProfileDetails')) {
        return Promise.resolve(
          mockResponse({
            data: {
              researchBudgetVsActual: {
                demarcationCode: 'JHB',
                financialYearEnd: 2023,
                budgetAmountType: 'ADJB',
                actualAmountType: 'AUDA',
                rows: [
                  {
                    functionCode: '1110',
                    functionLabel: 'Mayor and Council',
                    categoryLabel: 'Governance',
                    revenueBudget: '0',
                    revenueActual: '0',
                    revenueVariancePct: null,
                    expenditureBudget: '200000000',
                    expenditureActual: '210000000',
                    expenditureVariancePct: '5.00',
                  },
                ],
                source: {
                  url: 'https://municipaldata.treasury.gov.za/api',
                  retrievedAt: '2026-12-13T08:00:00Z',
                  isRealTime: false,
                },
                attributionNotice: 'Source: National Treasury, incexp_v2',
              },
              researchAgedDebtors: {
                demarcationCode: 'JHB',
                financialYearEnd: 2023,
                amountType: 'ACT',
                selectedPeriod: 12,
                grouping: 'income_source',
                totalAmount: '48388506940',
                rows: [
                  {
                    itemCode: '1200',
                    itemLabel: 'Water',
                    l30: '0',
                    l60: '0',
                    l90: '0',
                    l120: '0',
                    l150: '0',
                    l180: '0',
                    l1: '0',
                    g1: '0',
                    total: '33592105020',
                  },
                ],
                source: {
                  url: 'https://municipaldata.treasury.gov.za/api',
                  retrievedAt: '2026-12-13T08:00:00Z',
                  isRealTime: false,
                },
                attributionNotice: 'Source: National Treasury, aged_debtor_v2',
              },
              researchAgedCreditors: {
                demarcationCode: 'JHB',
                financialYearEnd: 2023,
                amountType: 'ACT',
                selectedPeriod: 12,
                totalAmount: '8057920285',
                rows: [
                  {
                    itemCode: '0100',
                    itemLabel: 'Bulk Electricity',
                    l30: '0',
                    l60: '0',
                    l90: '0',
                    l120: '0',
                    l1: '0',
                    g1: '0',
                    total: '1997070866',
                  },
                ],
                source: {
                  url: 'https://municipaldata.treasury.gov.za/api',
                  retrievedAt: '2026-12-13T08:00:00Z',
                  isRealTime: false,
                },
                attributionNotice: 'Source: National Treasury, aged_creditor_v2',
              },
              researchTrends: {
                demarcationCode: 'JHB',
                v1v2BoundaryNotice: 'Trend series covers mSCOA v2 financial years (FY2020 onwards).',
                attributionNotice: 'Source: National Treasury',
                years: [
                  {
                    financialYearEnd: 2023,
                    valueBasis: 'AUDA',
                    repairsMaintenance: '1489850768',
                    capitalSpend: '6645901983',
                    capitalBudget: '7500000000',
                    grantsTransferred: '1994050000',
                    grantsActualSpend: '2065051490',
                    uifwUnauthorised: '1289984000',
                    uifwIrregular: '811433000',
                    uifwFruitless: '8489000',
                    uifwTotal: '2109906000',
                    auditOpinionCode: 'unqualified_emphasis_of_matter',
                    auditOpinionLabel: 'Unqualified - Emphasis of Matter items',
                  },
                ],
              },
            },
          }),
        );
      }

      if (body.includes('ResearchIndicatorDefinitions')) {
        return Promise.resolve(
          mockResponse({
            data: {
              researchIndicatorDefinitions: {
                edges: [
                  {
                    node: {
                      id: 'd1',
                      code: 'research.repairs_maintenance_pct_ppe',
                      name: 'Repairs & Maintenance as % of PPE & Investment Property',
                      category: 'infrastructure',
                      origin: 'm360',
                      sourceCitation: 'National Treasury Municipal Finance Data API',
                      unit: '%',
                      direction: 'higher_is_better',
                      latestVersion: 1,
                      schemaVersion: 'v2',
                      methodology: 'repmaint_v2 / (0220 + 0230) * 100',
                      isVerifiedRegulatory: false,
                      bodySha256: 'a'.repeat(64),
                    },
                  },
                ],
              },
            },
          }),
        );
      }

      if (body.includes('ResearchCompareIndicators')) {
        return Promise.resolve(
          mockResponse({
            data: {
              researchIndicators: {
                edges: [
                  {
                    cursor: '1',
                    node: {
                      id: '1',
                      demarcationCode: 'JHB',
                      financialYearEnd: 2023,
                      indicatorCode: 'research.repairs_maintenance_pct_ppe',
                      indicatorName: 'Repairs & Maintenance as % of PPE & Investment Property',
                      category: 'infrastructure',
                      unit: '%',
                      origin: 'm360',
                      direction: 'higher_is_better',
                      value: '1.74',
                      numerator: '1489850768',
                      denominator: '85789918474',
                      valueBasis: 'AUDA',
                      budgetBasis: null,
                      primaryCube: 'repmaint_v2',
                      isProvisional: false,
                      source: {
                        url: 'https://municipaldata.treasury.gov.za/api',
                        retrievedAt: '2026-12-13T08:00:00Z',
                        isRealTime: false,
                      },
                      attributionNotice: 'Source: National Treasury',
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: '1' },
              },
            },
          }),
        );
      }

      if (body.includes('ResearchExports')) {
        return Promise.resolve(
          mockResponse({
            data: {
              researchExports: {
                edges: [],
                pageInfo: { hasNextPage: false, endCursor: null },
              },
            },
          }),
        );
      }

      if (body.includes('RequestResearchExport')) {
        return Promise.resolve(
          mockResponse({
            data: {
              requestResearchExport: {
                id: 'exp-12345678',
                dataset: 'research_indicators',
                format: 'xlsx',
                status: 'queued',
                downloadPath: null,
                createdAt: '2026-12-13T12:00:00Z',
              },
            },
          }),
        );
      }

      if (body.includes('ResearchDataQualityReport')) {
        return Promise.resolve(
          mockResponse({
            data: {
              researchDataQualityReport: {
                edges: [
                  {
                    cursor: 'dq1',
                    node: {
                      id: 'dq1',
                      batchId: 'b1',
                      cube: 'incexp_v2',
                      demarcationCode: 'JHB',
                      financialYearEnd: 2023,
                      checkCode: 'Q1_LINE_ITEM_STRUCTURE',
                      severity: 'info',
                      passed: true,
                      metricValue: '600',
                      summary: 'Separated line_item rows from subtotal rows.',
                      evaluatedAt: '2026-12-13T10:00:00Z',
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'dq1' },
              },
            },
          }),
        );
      }

      return Promise.resolve(
        mockResponse({
          data: {
            researchPipelineStatus: [
              {
                name: 'incexp_v2',
                label: 'Income and Expenditure (v2)',
                schemaVersion: 'v2',
                updateCycle: 'quarter',
                lastUpdatedRaw: '2026-12-08T09:52',
                lastUpdatedAt: '2026-12-08T07:52:00Z',
                schemaDriftDetected: false,
                lastCheckedAt: '2026-12-13T10:00:00Z',
                latestBatchStatus: 'loaded',
                latestBatchRowsLoaded: 1220,
              },
            ],
          },
        }),
      );
    }) as unknown as typeof fetch;

    render(
      <ResearchWorkspacePanel
        apiUrl="http://127.0.0.1:36400/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        permissions={['research:read', 'research:export']}
        licensedFeatures={['research.finance_benchmarks', 'research.peer_comparisons']}
        fetchImpl={mockFetch}
      />,
    );

    // 1. Explorer view renders municipality & periodic-data attribution
    await waitFor(() => {
      expect(screen.getByText('City of Johannesburg')).toBeInTheDocument();
      expect(screen.getByText(/published periodic data, not real-time/i)).toBeInTheDocument();
    });

    // 2. Open Profile view -> renders indicator KPI, AGSA audit opinion, budget vs actual, aged accounts
    fireEvent.click(screen.getByRole('button', { name: /View Profile/i }));
    await waitFor(() => {
      expect(screen.getByText('1.74%')).toBeInTheDocument();
      expect(screen.getByText(/Unqualified - Emphasis of Matter items/i)).toBeInTheDocument();
      expect(screen.getByText(/Mayor and Council/i)).toBeInTheDocument();
    });

    // 3. Switch to Compare & Export view -> renders TanStack Table & queues XLSX export
    fireEvent.click(screen.getByRole('tab', { name: /Compare & Export/i }));
    await waitFor(() => {
      expect(screen.getByText('1.74%')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Export XLSX/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Export XLSX/i }));
    await waitFor(() => {
      expect(screen.getByText(/Queued XLSX export/i)).toBeInTheDocument();
    });

    // 4. Switch to Data Validation view -> renders Q1-Q9 DQ check & cube pipeline freshness
    fireEvent.click(screen.getByRole('tab', { name: /Data Validation/i }));
    await waitFor(() => {
      expect(screen.getByText('Q1_LINE_ITEM_STRUCTURE')).toBeInTheDocument();
      expect(screen.getByText(/2026-12-08T09:52/)).toBeInTheDocument();
    });
  });
});
