import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { RevenueTransactionsPanel } from './RevenueTransactionsPanel';

function mockResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

function buildMockFetch(overrides?: { triggerCalled?: () => void }): typeof fetch {
  return ((_url: string, init?: RequestInit) => {
    const body = typeof init?.body === 'string' ? init.body : '';

    if (body.includes('RevenueBillingPeriods')) {
      return Promise.resolve(
        mockResponse({
          data: {
            revenueBillingPeriods: [
              {
                id: 'per-2026-07',
                periodCode: '2026-07',
                financialYearEnd: 2027,
                startDate: '2026-07-01',
                endDate: '2026-07-31',
                status: 'open',
                isSynthetic: true,
                readingCount: 14,
                consumptionCount: 15,
                billingRecordCount: 16,
                paymentCount: 10,
                vendingCount: 1,
              },
              {
                id: 'per-2026-06',
                periodCode: '2026-06',
                financialYearEnd: 2026,
                startDate: '2026-06-01',
                endDate: '2026-06-30',
                status: 'closed',
                isSynthetic: true,
                readingCount: 15,
                consumptionCount: 15,
                billingRecordCount: 15,
                paymentCount: 10,
                vendingCount: 2,
              },
            ],
          },
        }),
      );
    }

    if (body.includes('RevenueBillingRecords')) {
      return Promise.resolve(
        mockResponse({
          data: {
            revenueBillingRecords: {
              edges: [
                {
                  cursor: 'b1',
                  node: {
                    id: 'bill-1',
                    billingRef: 'BILL-NMA-2026-07-0007-W',
                    periodCode: '2026-07',
                    customerAccountId: 'acc-7',
                    accountNumber: 'SYNTH-ACC-NMA-0007',
                    accountHolderMasked: 'SYN***0007',
                    meterId: 'mtr-7',
                    meterNumber: 'SYNTH-MTR-W-NMA-0007',
                    tariffId: 'trf-w',
                    tariffCode: 'WAT-DOM-IBT',
                    tariffName: 'Domestic Water IBT',
                    serviceType: 'water',
                    chargeType: 'consumption',
                    billedUnits: '25.0000',
                    billedAmountExclVatZar: '679.70',
                    vatAmountZar: '101.96',
                    billedAmountInclVatZar: '781.66',
                    billingDate: '2026-07-25',
                    dueDate: '2026-08-24',
                    isReversed: false,
                    sourceRecordRef: 'synth:billing:0007',
                    isSynthetic: true,
                  },
                },
              ],
              pageInfo: { hasNextPage: false, endCursor: 'b1' },
            },
          },
        }),
      );
    }

    if (body.includes('RevenueReconciliationSummary')) {
      const isClean = body.includes('"2026-06"');
      return Promise.resolve(
        mockResponse({
          data: {
            revenueReconciliationSummary: {
              periodCode: isClean ? '2026-06' : '2026-07',
              totalFindings: isClean ? 0 : 2,
              isReadOnlyIndicatorOnly: true,
              methodologyNote: 'Read-only Decimal.js reconciliation.',
              totals: {
                periodCode: isClean ? '2026-06' : '2026-07',
                accountsEvaluated: 12,
                metersEvaluated: 23,
                readingsEvaluated: 14,
                consumptionsEvaluated: 15,
                billingRecordsEvaluated: 16,
                paymentsEvaluated: 10,
                vendingTransactionsEvaluated: 1,
                totalBilledExclVatZar: '42000.00',
                totalBilledVatZar: '6300.00',
                totalBilledInclVatZar: '48300.00',
                totalExpectedTariffInclVatZar: '48366.41',
                totalPaymentsZar: '45000.00',
                totalAllocatedPaymentsZar: '43500.00',
                totalUnallocatedPaymentsZar: '1500.00',
                totalVendingAmountZar: '650.00',
                totalVendingUnits: '250.0000',
                totalEstimatedVarianceZar: isClean ? '0.00' : '1566.41',
              },
              categoryCounts: [
                { category: 'incorrect_tariff_charge', count: isClean ? 0 : 1 },
                { category: 'unallocated_payment', count: isClean ? 0 : 1 },
              ],
              findings: isClean
                ? []
                : [
                    {
                      findingFingerprint: 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890',
                      category: 'incorrect_tariff_charge',
                      severity: 'high',
                      primaryEntityType: 'billing_record',
                      primaryEntityRef: 'BILL-NMA-2026-07-0007-W',
                      accountNumber: 'SYNTH-ACC-NMA-0007',
                      meterNumber: 'SYNTH-MTR-W-NMA-0007',
                      billingRef: 'BILL-NMA-2026-07-0007-W',
                      tariffCode: 'WAT-DOM-IBT',
                      expectedAmountInclVatZar: '848.07',
                      actualAmountInclVatZar: '781.66',
                      estimatedVarianceZar: '66.41',
                      summary: 'Billed R 781.66 vs FY2026/27 v2 tariff R 848.07 (variance R 66.41).',
                      indicatorOnly: true,
                    },
                    {
                      findingFingerprint: '1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef',
                      category: 'unallocated_payment',
                      severity: 'medium',
                      primaryEntityType: 'payment',
                      primaryEntityRef: 'PAY-NMA-2026-07-SUSP-01',
                      accountNumber: null,
                      meterNumber: null,
                      billingRef: null,
                      tariffCode: null,
                      expectedAmountInclVatZar: null,
                      actualAmountInclVatZar: '1500.00',
                      estimatedVarianceZar: '1500.00',
                      summary: 'Unallocated suspense payment R 1500.00 requires manual allocation review.',
                      indicatorOnly: true,
                    },
                  ],
            },
          },
        }),
      );
    }

    if (body.includes('TriggerRevenueReconciliation')) {
      overrides?.triggerCalled?.();
      return Promise.resolve(
        mockResponse({
          data: {
            triggerRevenueReconciliation: {
              periodCode: '2026-07',
              outboxEventId: '019b1000-0000-7000-8000-000000000077',
              correlationId: 'corr-rev-s2-test',
              queuedForBackgroundAudit: true,
              report: {
                periodCode: '2026-07',
                totalFindings: 2,
                isReadOnlyIndicatorOnly: true,
                methodologyNote: 'Read-only.',
                totals: {
                  periodCode: '2026-07',
                  totalBilledInclVatZar: '48300.00',
                  totalExpectedTariffInclVatZar: '48366.41',
                  totalPaymentsZar: '45000.00',
                  totalUnallocatedPaymentsZar: '1500.00',
                  totalVendingAmountZar: '650.00',
                  totalEstimatedVarianceZar: '1566.41',
                },
                categoryCounts: [],
                findings: [],
              },
            },
          },
        }),
      );
    }

    return Promise.resolve(mockResponse({ data: {} }));
  }) as unknown as typeof fetch;
}

describe('RevenueTransactionsPanel (Phase 4A Sprint 2)', () => {
  it('renders reconciliation control totals, C4/C5 notices, exact tariff variance R 66.41, and switches to clean 2026-06 period', async () => {
    let triggered = false;
    const mockFetch = buildMockFetch({
      triggerCalled: () => {
        triggered = true;
      },
    });

    render(
      <RevenueTransactionsPanel
        apiUrl="http://localhost:4000/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        permissions={['revenue:read', 'revenue:manage']}
        activeSection="reconciliation"
        fetchImpl={mockFetch}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/BILL-NMA-2026-07-0007-W/)).toBeInTheDocument();
    });
    expect(screen.getByText(/not confirmed recoverable revenue/i)).toBeInTheDocument();
    expect(screen.getByText('R 848.07')).toBeInTheDocument();
    expect(screen.getByText('R 781.66')).toBeInTheDocument();
    expect(screen.getByText('R 66.41')).toBeInTheDocument();
    expect(screen.getByText('R 1 566.41')).toBeInTheDocument();

    // Trigger reconciliation mutation
    fireEvent.click(screen.getByRole('button', { name: /Run Reconciliation/i }));
    await waitFor(() => {
      expect(triggered).toBe(true);
      expect(screen.getByRole('status')).toHaveTextContent(/corr-rev-s2-test/);
    });

    // Switch to clean FY2025/26 period 2026-06
    fireEvent.change(screen.getByLabelText(/Billing Period/i), { target: { value: '2026-06' } });
    await waitFor(() => {
      expect(screen.getByText(/0 discrepancies detected for period 2026-06/i)).toBeInTheDocument();
    });
  });

  it('hides manage actions for read-only analysts and renders billing ledger with masked account holders', async () => {
    render(
      <RevenueTransactionsPanel
        apiUrl="http://localhost:4000/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        permissions={['revenue:read']}
        activeSection="billing"
        fetchImpl={buildMockFetch()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('BILL-NMA-2026-07-0007-W')).toBeInTheDocument();
    });
    expect(screen.getByText('SYN***0007')).toBeInTheDocument();
    expect(screen.getByText('R 781.66')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Run Reconciliation/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Import Synthetic Transactions/i })).not.toBeInTheDocument();
  });
});
