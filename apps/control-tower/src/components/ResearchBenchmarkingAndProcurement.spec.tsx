import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ResearchBenchmarkingPanel } from './ResearchBenchmarkingPanel';
import { ResearchProcurementPanel } from './ResearchProcurementPanel';

function mockResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

describe('Sprint 4 UI: ResearchBenchmarkingPanel & ResearchProcurementPanel', () => {
  it('renders peer quartiles, per-capita benchmarks, boundary warnings, and MapLibre spatial markers', async () => {
    const mockFetch = ((_url: string, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? init.body : '';

      if (body.includes('ResearchBenchmarks')) {
        return Promise.resolve(
          mockResponse({
            data: {
              researchBenchmarks: {
                distribution: {
                  metricCode: 'finance.operating_revenue',
                  metricLabel: 'Operating Revenue (Annual)',
                  unit: 'ZAR/capita',
                  financialYearEnd: 2023,
                  peerGroupCode: 'A',
                  metricBasis: 'per_capita',
                  demographicYear: 2022,
                  sampleSize: 8,
                  minValue: '8257.0410',
                  p25Value: '10321.0276',
                  medianValue: '11462.9322',
                  p75Value: '12256.7089',
                  maxValue: '14358.3378',
                  meanValue: '11364.5443',
                  nonComparableCount: 1,
                  methodologyNote:
                    'Peer-group distribution (A, FY2022/23, basis: per_capita). No unsupported composite performance scores are calculated.',
                  computedAt: '2026-12-13T12:00:00Z',
                },
                entries: [
                  {
                    demarcationCode: 'JHB',
                    municipalityName: 'City of Johannesburg',
                    provinceCode: 'GT',
                    peerGroupCode: 'A',
                    value: '12626.4561',
                    rawValue: '60648176628.00',
                    denominatorValue: 4803262,
                    denominatorLabel: 'Population (2022)',
                    demographicYear: 2022,
                    demographicSource: 'Stats SA Census 2022',
                    valueBasis: 'AUDA',
                    isProvisional: false,
                    boundaryChangeFlag: false,
                    comparabilityWarning: null,
                  },
                  {
                    demarcationCode: 'MAN',
                    municipalityName: 'Mangaung',
                    provinceCode: 'FS',
                    peerGroupCode: 'A',
                    value: '10334.4576',
                    rawValue: '8385699251.00',
                    denominatorValue: 811431,
                    denominatorLabel: 'Population (2022)',
                    demographicYear: 2022,
                    demographicSource: 'Stats SA Census 2022',
                    valueBasis: 'AUDA',
                    isProvisional: false,
                    boundaryChangeFlag: true,
                    comparabilityWarning: 'Mangaung absorbed former Naledi LM in 2016 MDB demarcation.',
                  },
                ],
                source: {
                  url: 'https://municipaldata.treasury.gov.za/api/cubes/incexp_v2/facts',
                  retrievedAt: '2026-12-13T12:00:00Z',
                  isRealTime: false,
                },
                periodicDataNotice: 'Periodic public data.',
                disclaimer: 'Municipal360 is not endorsed or certified by National Treasury.',
                attributionNotice: 'Source: National Treasury + Stats SA Census 2022.',
              },
            },
          }),
        );
      }

      if (body.includes('ResearchMunicipalityMapPoints')) {
        return Promise.resolve(
          mockResponse({
            data: {
              researchMunicipalityMapPoints: [
                {
                  demarcationCode: 'JHB',
                  municipalityName: 'City of Johannesburg',
                  provinceCode: 'GT',
                  category: 'A',
                  miifCategory: 'A',
                  centroidLat: -26.2041,
                  centroidLng: 28.0473,
                  population: 4803262,
                  households: null,
                  demographicYear: 2022,
                  boundaryChangeFlag: false,
                  metricCode: 'finance.operating_revenue',
                  metricLabel: 'Operating Revenue (Annual)',
                  metricUnit: 'ZAR/capita',
                  metricValue: '12626.4561',
                  valueBasis: 'AUDA',
                  auditOpinionCode: 'unqualified_emphasis_of_matter',
                  auditOpinionLabel: 'Unqualified - Emphasis of Matter items',
                },
              ],
            },
          }),
        );
      }

      if (body.includes('TriggerBenchmarkComputation')) {
        return Promise.resolve(
          mockResponse({
            data: {
              triggerBenchmarkComputation: {
                jobId: 'research-benchmarks-42',
                queue: 'analytics',
                jobName: 'research.compute_benchmarks',
              },
            },
          }),
        );
      }

      return Promise.resolve(mockResponse({ data: {} }));
    }) as unknown as typeof fetch;

    render(
      <ResearchBenchmarkingPanel
        apiUrl="http://localhost:36000/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        canManagePipeline={true}
        fetchImpl={mockFetch}
      />,
    );

    await waitFor(() => {
      expect(screen.getAllByText(/City of Johannesburg/).length).toBeGreaterThan(0);
    });
    expect(screen.getByText(/No unsupported composite performance scores/i)).toBeTruthy();
    expect(screen.getByText(/Mangaung absorbed former Naledi LM/i)).toBeTruthy();
    expect(screen.getByText(/MapLibre GL JS/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Recompute Benchmarks/i }));
    await waitFor(() => {
      expect(screen.getByText(/research-benchmarks-42/)).toBeTruthy();
    });
  });

  it('renders OCDS procurement processes with coverage limitations, ICT badges, undisclosed-value preservation, and Supplier Intelligence profile', async () => {
    const mockFetch = ((_url: string, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? init.body : '';

      if (body.includes('ResearchProcurementProcesses')) {
        return Promise.resolve(
          mockResponse({
            data: {
              researchProcurementProcesses: {
                edges: [
                  {
                    cursor: 'p1',
                    node: {
                      id: 'proc-1',
                      ocid: 'ocds-9t57fa-synth-eth-sec-2026-003',
                      demarcationCode: 'ETH',
                      buyerName: 'eThekwini Municipality',
                      buyerIdentifier: 'ZA-MUNI-ETH',
                      title: '24/7 Managed Cybersecurity Operations Centre (SOC)',
                      description: 'Managed SIEM and endpoint security.',
                      status: 'complete',
                      procurementMethod: 'open',
                      mainCategory: 'services',
                      isIctRelated: true,
                      ictCategory: 'cybersecurity',
                      publishedDate: '2026-11-28T14:00:00Z',
                      tenderStartDate: '2026-10-01T08:00:00Z',
                      tenderEndDate: '2026-11-05T11:00:00Z',
                      sourceUrl: 'https://ocds-api.etenders.gov.za/api/OCDSReleases',
                      coverageLimitationNote: 'Undisclosed values are never inferred.',
                      isSynthetic: true,
                      retrievedAt: '2026-12-13T10:00:00Z',
                      tenders: [
                        {
                          id: 't1',
                          externalTenderId: 'ETH-CS-2026-112',
                          title: 'SOC Tender',
                          status: 'complete',
                          valueAmount: null,
                          valueCurrency: null,
                          submissionDeadline: '2026-11-05T11:00:00Z',
                          briefingDate: null,
                          documentsJson: null,
                        },
                      ],
                      awards: [
                        {
                          id: 'a1',
                          externalAwardId: 'awd-eth-003',
                          supplierId: 'sup-1',
                          supplierName: 'Ubuntu Civic Systems (Pty) Ltd',
                          title: 'SOC Panel Award',
                          status: 'active',
                          awardDate: '2026-11-27T10:00:00Z',
                          valueAmount: null,
                          valueCurrency: null,
                        },
                      ],
                      contracts: [],
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'p1' },
              },
            },
          }),
        );
      }

      if (body.includes('ResearchSuppliers')) {
        return Promise.resolve(
          mockResponse({
            data: {
              researchSuppliers: {
                edges: [
                  {
                    cursor: 'sup-1',
                    node: {
                      id: 'sup-1',
                      identifierScheme: 'ZA-CSD',
                      identifierId: 'MAAA0010001',
                      legalName: 'Ubuntu Civic Systems (Pty) Ltd',
                      provinceCode: 'GT',
                      isSynthetic: true,
                      awardCount: 2,
                      contractCount: 1,
                      disclosedAwardTotal: '46250000.50',
                      disclosedContractTotal: '46250000.50',
                      municipalitiesServed: ['ETH', 'JHB'],
                      firstSeenAt: '2026-11-10T10:00:00Z',
                      lastSeenAt: '2026-11-28T10:00:00Z',
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'sup-1' },
              },
            },
          }),
        );
      }

      if (body.includes('ResearchSupplierProfile')) {
        return Promise.resolve(
          mockResponse({
            data: {
              researchSupplierProfile: {
                supplier: {
                  id: 'sup-1',
                  identifierScheme: 'ZA-CSD',
                  identifierId: 'MAAA0010001',
                  legalName: 'Ubuntu Civic Systems (Pty) Ltd',
                  provinceCode: 'GT',
                  isSynthetic: true,
                  awardCount: 2,
                  contractCount: 1,
                  disclosedAwardTotal: '46250000.50',
                  disclosedContractTotal: '46250000.50',
                  municipalitiesServed: ['ETH', 'JHB'],
                  firstSeenAt: '2026-11-10T10:00:00Z',
                  lastSeenAt: '2026-11-28T10:00:00Z',
                },
                awards: [
                  {
                    id: 'a1',
                    ocid: 'ocds-9t57fa-synth-eth-sec-2026-003',
                    demarcationCode: 'ETH',
                    buyerName: 'eThekwini Municipality',
                    processTitle: '24/7 Managed Cybersecurity Operations Centre (SOC)',
                    awardTitle: 'SOC Panel Award',
                    status: 'active',
                    awardDate: '2026-11-27T10:00:00Z',
                    valueAmount: null,
                    valueCurrency: null,
                    isIctRelated: true,
                  },
                ],
                coverageLimitationNote: 'Supplier totals reflect only publicly disclosed OCDS awards.',
              },
            },
          }),
        );
      }

      if (body.includes('TriggerOcdsProcurementSync')) {
        return Promise.resolve(
          mockResponse({
            data: {
              triggerOcdsProcurementSync: {
                jobId: 'ocds-sync-99',
                queue: 'ingest',
                jobName: 'research.procurement.sync_ocds',
              },
            },
          }),
        );
      }

      return Promise.resolve(mockResponse({ data: {} }));
    }) as unknown as typeof fetch;

    render(
      <ResearchProcurementPanel
        apiUrl="http://localhost:36000/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        canManagePipeline={true}
        fetchImpl={mockFetch}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/Managed Cybersecurity Operations Centre/i)).toBeTruthy();
    });
    expect(screen.getByText(/Procurement Coverage & Non-Inference Limitations/i)).toBeTruthy();
    expect(screen.getByText(/ICT · cybersecurity/i)).toBeTruthy();
    expect(screen.getByText('SYNTHETIC')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Inspect' }));
    expect(screen.getAllByText(/Undisclosed \(—\)/).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: /Sync OCDS API/i }));
    await waitFor(() => {
      expect(screen.getByText(/ocds-sync-99/)).toBeTruthy();
    });

    // Switch to Supplier Intelligence tab & inspect supplier profile
    fireEvent.click(screen.getByRole('tab', { name: /Supplier Intelligence/i }));
    await waitFor(() => {
      expect(screen.getByText('Ubuntu Civic Systems (Pty) Ltd')).toBeTruthy();
    });
    expect(screen.getByText('ETH, JHB')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Profile' }));
    await waitFor(() => {
      expect(screen.getByText(/Supplier Profile — Ubuntu Civic Systems/)).toBeTruthy();
    });
  });
});
