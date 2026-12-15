import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { RevenueWorkspacePanel } from './RevenueWorkspacePanel';

function mockResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

describe('RevenueWorkspacePanel (Phase 4A Sprint 1)', () => {
  it('renders Revenue KPIs, synthetic banner, POPIA masked accounts, meters, properties, and calculates exact tariff quotes', async () => {
    const mockFetch = ((_url: string, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? init.body : '';

      if (body.includes('RevenueOverview')) {
        return Promise.resolve(
          mockResponse({
            data: {
              revenueOverview: {
                totalAccounts: 12,
                activeAccounts: 11,
                indigentFlaggedAccounts: 2,
                unlinkedAccounts: 1,
                totalProperties: 12,
                totalMeters: 23,
                activeMeters: 22,
                unlinkedMeters: 1,
                faultyMeters: 1,
                totalTariffs: 4,
                activeTariffVersions: 6,
                hasSyntheticData: true,
              },
            },
          }),
        );
      }
      if (body.includes('RevenueCustomerAccounts')) {
        return Promise.resolve(
          mockResponse({
            data: {
              revenueCustomerAccounts: {
                edges: [
                  {
                    cursor: 'azox',
                    node: {
                      id: 'acc-1',
                      accountNumber: 'SYNTH-ACC-NMA-0001',
                      accountHolderDisplay: 'SYN***0001',
                      isHolderMasked: true,
                      accountHolderType: 'residential',
                      status: 'active',
                      wardCode: 'W01',
                      creditControlStatus: 'current',
                      isIndigentFlagged: false,
                      effectiveFrom: '2025-07-01',
                      effectiveTo: null,
                      sourceRecordRef: 'billing:NMA:acc:0001',
                      isSynthetic: true,
                      version: 1,
                      propertyLinks: [
                        {
                          id: 'lnk-1',
                          propertyKey: 'SG21-NMA-ERF-1001',
                          erfNumber: 'ERF-1001',
                          suburb: 'Summerstrand Synth',
                          relationshipType: 'owner',
                          isPrimary: true,
                        },
                      ],
                      meters: [
                        {
                          id: 'mtr-1',
                          meterNumber: 'SYNTH-MTR-W-NMA-0001',
                          serviceType: 'water',
                          meterKind: 'conventional',
                          status: 'active',
                          unitOfMeasure: 'kL',
                          tariffCode: 'WAT-DOM-IBT',
                        },
                      ],
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'azox' },
              },
            },
          }),
        );
      }
      if (body.includes('RevenueProperties')) {
        return Promise.resolve(
          mockResponse({
            data: {
              revenueProperties: {
                edges: [
                  {
                    cursor: 'azoy',
                    node: {
                      id: 'prop-1',
                      propertyKey: 'SG21-NMA-ERF-1001',
                      erfNumber: 'ERF-1001',
                      portionNumber: null,
                      suburb: 'Summerstrand Synth',
                      wardCode: 'W01',
                      propertyCategory: 'residential',
                      marketValuationZar: '895000.00',
                      valuationEffectiveDate: '2025-07-01',
                      extentSqm: '435.00',
                      latitude: -33.96,
                      longitude: 25.6,
                      effectiveFrom: '2025-07-01',
                      effectiveTo: null,
                      sourceRecordRef: 'valroll:NMA:prop:0001',
                      isSynthetic: true,
                      version: 1,
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'azoy' },
              },
            },
          }),
        );
      }
      if (body.includes('RevenueMeters')) {
        return Promise.resolve(
          mockResponse({
            data: {
              revenueMeters: {
                edges: [
                  {
                    cursor: 'azoz',
                    node: {
                      id: 'mtr-1',
                      meterNumber: 'SYNTH-MTR-W-NMA-0001',
                      serviceType: 'water',
                      meterKind: 'conventional',
                      status: 'active',
                      unitOfMeasure: 'kL',
                      multiplier: '1.0000',
                      accountNumber: 'SYNTH-ACC-NMA-0001',
                      accountHolderMasked: 'SYN***0001',
                      propertyKey: 'SG21-NMA-ERF-1001',
                      propertySuburb: 'Summerstrand Synth',
                      tariffId: 'trf-1',
                      tariffCode: 'WAT-DOM-IBT',
                      tariffName: 'Domestic Water Inclined Block Tariff (Synthetic)',
                      installedAt: '2024-06-15T08:00:00Z',
                      sourceRecordRef: 'ami:NMA:water:0001',
                      isSynthetic: true,
                      version: 1,
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'azoz' },
              },
            },
          }),
        );
      }
      if (body.includes('RevenueTariffs')) {
        return Promise.resolve(
          mockResponse({
            data: {
              revenueTariffs: [
                {
                  id: 'trf-1',
                  code: 'WAT-DOM-IBT',
                  name: 'Domestic Water Inclined Block Tariff (Synthetic)',
                  serviceType: 'water',
                  customerCategory: 'residential',
                  unitOfMeasure: 'kL',
                  description: 'Synthetic water IBT',
                  isActive: true,
                  isSynthetic: true,
                  version: 1,
                  versions: [
                    {
                      id: 'ver-1',
                      versionNumber: 2,
                      status: 'active',
                      effectiveFrom: '2026-07-01',
                      effectiveTo: null,
                      vatRatePct: '15.00',
                      councilResolutionRef: 'NMA-SYNTH-CR-2026-05',
                      scheduleSha256: 'a'.repeat(64),
                      approvedBy: 'seed-revenue-s1',
                      approvedAt: '2026-07-01T00:00:00Z',
                      isSynthetic: true,
                      components: [
                        {
                          id: 'c-1',
                          sortOrder: 1,
                          componentKind: 'fixed_basic',
                          label: 'Monthly Water Availability Charge',
                          tierMinUnits: null,
                          tierMaxUnits: null,
                          rateZar: '100.360000',
                          unitOfMeasure: 'month',
                          isVatExempt: false,
                          seasonCode: null,
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          }),
        );
      }
      if (body.includes('CalculateRevenueTariffQuote')) {
        return Promise.resolve(
          mockResponse({
            data: {
              calculateRevenueTariffQuote: {
                tariffCode: 'WAT-DOM-IBT',
                tariffName: 'Domestic Water Inclined Block Tariff (Synthetic)',
                serviceType: 'water',
                versionNumber: 2,
                effectiveFrom: '2026-07-01',
                effectiveTo: null,
                scheduleSha256: 'b'.repeat(64),
                asOfDate: '2026-07-15',
                consumptionUnits: '25.0000',
                unitOfMeasure: 'kL',
                vatRatePct: '15.00',
                subtotalExclVatZar: '737.45',
                totalVatZar: '110.62',
                totalInclVatZar: '848.07',
                lines: [
                  {
                    sortOrder: 1,
                    componentKind: 'fixed_basic',
                    label: 'Monthly Water Availability Charge',
                    unitsCharged: '1.0000',
                    rateZar: '100.360000',
                    isVatExempt: false,
                    amountExclVatZar: '100.36',
                    vatAmountZar: '15.05',
                    amountInclVatZar: '115.41',
                  },
                ],
              },
            },
          }),
        );
      }
      return Promise.resolve(mockResponse({ data: {} }));
    }) as typeof fetch;

    render(
      <RevenueWorkspacePanel
        apiUrl="http://localhost:36001/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        permissions={['revenue:read', 'revenue:manage', 'revenue:unmask']}
        fetchImpl={mockFetch}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/Synthetic Demonstration Dataset Active/i)).toBeInTheDocument();
    });
    expect(screen.getByText('23')).toBeInTheDocument();

    // Switch to Customer Accounts tab and verify POPIA masking
    fireEvent.click(screen.getByRole('tab', { name: /Customer Accounts/i }));
    expect(await screen.findByText('SYNTH-ACC-NMA-0001')).toBeInTheDocument();
    expect(screen.getByText('SYN***0001')).toBeInTheDocument();

    // Switch to Properties tab
    fireEvent.click(screen.getByRole('tab', { name: /Properties/i }));
    expect(await screen.findByText('SG21-NMA-ERF-1001')).toBeInTheDocument();

    // Switch to Meters tab
    fireEvent.click(screen.getByRole('tab', { name: /Meters/i }));
    expect(await screen.findByText('SYNTH-MTR-W-NMA-0001')).toBeInTheDocument();

    // Switch to Tariffs & Calculator tab and run quote calculation
    fireEvent.click(screen.getByRole('tab', { name: /Tariffs & Calculator/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Calculate/i }));
    expect(await screen.findByText(/848\.07/)).toBeInTheDocument();
  });
});
