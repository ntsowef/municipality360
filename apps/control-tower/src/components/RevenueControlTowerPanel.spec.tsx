import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { RevenueControlTowerPanel } from './RevenueControlTowerPanel';

function mockResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

function makeMockFetch(callbacks?: { verified?: () => void; reportQueued?: () => void }): typeof fetch {
  return ((_url: string, init?: RequestInit) => {
    const body = typeof init?.body === 'string' ? init.body : '';

    if (body.includes('RevenueBillingPeriods')) {
      return Promise.resolve(
        mockResponse({
          data: {
            revenueBillingPeriods: [
              {
                id: 'per-1',
                periodCode: '2026-07',
                financialYearEnd: 2027,
                startDate: '2026-07-01',
                endDate: '2026-07-31',
                status: 'open',
                isSynthetic: true,
                readingCount: 15,
                consumptionCount: 15,
                billingRecordCount: 18,
                paymentCount: 4,
                vendingCount: 1,
              },
            ],
          },
        }),
      );
    }

    if (body.includes('RevenueControlTower')) {
      return Promise.resolve(
        mockResponse({
          data: {
            revenueControlTower: {
              generatedAt: '2026-12-14T19:00:00Z',
              periodCode: '2026-07',
              latestAssessmentRef: 'REV-ASMT-SEED-NMA-2026-07',
              latestAssessedAt: '2026-12-14T19:00:00Z',
              totalAccounts: 12,
              totalMeters: 23,
              unlinkedMeters: 1,
              activeTariffVersions: 6,
              configuredRevenueRulesCount: 12,
              totalFindings: 9,
              overlapGroupCount: 8,
              suppressedFindingCount: 1,
              grossExposureZar: '2906.70',
              overlapSuppressedZar: '66.41',
              netDeduplicatedExposureZar: '2840.29',
              underInvestigationExposureZar: '552.88',
              confirmedBillingErrorZar: '66.41',
              authorisedCorrectionZar: '66.41',
              verifiedAdjustmentZar: '66.41',
              confirmedRecoverableAmountZar: '66.41',
              actualRecoveredAmountZar: '66.41',
              potentialCount: 6,
              underInvestigationCount: 1,
              confirmedErrorCount: 0,
              authorisedCorrectionCount: 0,
              verifiedAdjustmentCount: 0,
              actualRecoveryCount: 1,
              closedNoActionCount: 0,
              linkedOpenExceptions: 8,
              linkedResolvedExceptions: 0,
              hasSyntheticData: true,
              isReadOnlyIndicatorOnly: true,
              categoryBreakdown: [
                {
                  category: 'unallocated_payment',
                  findingCount: 1,
                  primaryCount: 1,
                  suppressedCount: 0,
                  grossExposureZar: '1450.00',
                  netDeduplicatedExposureZar: '1450.00',
                },
                {
                  category: 'incorrect_tariff_charge',
                  findingCount: 2,
                  primaryCount: 1,
                  suppressedCount: 1,
                  grossExposureZar: '132.82',
                  netDeduplicatedExposureZar: '66.41',
                },
              ],
              methodology: [
                {
                  metricCode: 'revenue.net_deduplicated_exposure',
                  label: 'Net Deduplicated Financial Exposure',
                  formula: 'SUM(deduplicated_exposure_zar)',
                  caveat: 'Strictly NOT confirmed recovery.',
                },
              ],
            },
          },
        }),
      );
    }

    if (body.includes('RevenueRecoveries')) {
      return Promise.resolve(
        mockResponse({
          data: {
            revenueRecoveries: {
              edges: [
                {
                  cursor: 'rec-1',
                  node: {
                    id: '019b1000-0000-7000-8000-000000000501',
                    recoveryRef: 'REV-REC-PENDING-01',
                    periodCode: '2026-07',
                    financialExposureId: 'exp-1',
                    exposureEntityRef: 'BILL-NMA-2026-07-W-0007',
                    exposureCategory: 'incorrect_tariff_charge',
                    exposureStage: 'authorised_correction',
                    exposureDeduplicatedZar: '66.41',
                    accountNumber: 'SYNTH-ACC-NMA-0007',
                    accountHolderMasked: 'SYN***0007',
                    status: 'pending_verification',
                    confirmedBillingErrorZar: '66.41',
                    authorisedCorrectionZar: '66.41',
                    verifiedAdjustmentZar: '0.00',
                    confirmedRecoverableAmountZar: '0.00',
                    actualRecoveredAmountZar: '0.00',
                    erpAdjustmentRef: 'ERP-JRN-0007',
                    evidenceSummary: 'Journal ready for independent verification.',
                    recordedBy: 'rev-maker-1',
                    recordedAt: '2026-12-14T19:00:00Z',
                    verifiedBy: null,
                    verifiedAt: null,
                    verificationNote: null,
                    version: 1,
                    isSynthetic: true,
                  },
                },
              ],
              pageInfo: { hasNextPage: false, endCursor: 'rec-1' },
            },
          },
        }),
      );
    }

    if (body.includes('RevenueExposures')) {
      return Promise.resolve(
        mockResponse({
          data: {
            revenueExposures: { edges: [], pageInfo: { hasNextPage: false, endCursor: null } },
          },
        }),
      );
    }

    if (body.includes('VerifyRevenueRecovery')) {
      callbacks?.verified?.();
      return Promise.resolve(
        mockResponse({
          data: {
            verifyRevenueRecovery: {
              id: '019b1000-0000-7000-8000-000000000501',
              recoveryRef: 'REV-REC-PENDING-01',
              status: 'actual_recovery_confirmed',
              verifiedAdjustmentZar: '66.41',
              confirmedRecoverableAmountZar: '66.41',
              actualRecoveredAmountZar: '66.41',
              recordedBy: 'rev-maker-1',
              verifiedBy: 'independent-verifier-2',
              verifiedAt: '2026-12-14T19:05:00Z',
              verificationNote: 'Independently verified.',
              version: 2,
            },
          },
        }),
      );
    }

    if (body.includes('RevenueReports')) {
      return Promise.resolve(
        mockResponse({
          data: {
            revenueReports: {
              edges: [
                {
                  cursor: 'rep-1',
                  node: {
                    id: 'rep-job-1',
                    dataset: 'revenue_control_tower_executive',
                    format: 'xlsx',
                    status: 'completed',
                    requestedBy: 'rev-admin',
                    documentId: 'doc-1',
                    rowCount: 25,
                    errorSummary: null,
                    downloadPath: '/api/v1/revenue/reports/rep-job-1/download',
                    createdAt: '2026-12-14T19:00:00Z',
                    completedAt: '2026-12-14T19:00:02Z',
                  },
                },
              ],
              pageInfo: { hasNextPage: false, endCursor: 'rep-1' },
            },
          },
        }),
      );
    }

    if (body.includes('RequestRevenueReport')) {
      callbacks?.reportQueued?.();
      return Promise.resolve(
        mockResponse({
          data: {
            requestRevenueReport: {
              id: 'rep-job-2',
              dataset: 'revenue_control_tower_executive',
              format: 'xlsx',
              status: 'queued',
              requestedBy: 'rev-admin',
              downloadPath: null,
              createdAt: '2026-12-14T19:06:00Z',
            },
          },
        }),
      );
    }

    return Promise.resolve(mockResponse({ data: {} }));
  }) as unknown as typeof fetch;
}

describe('RevenueControlTowerPanel (Phase 4A Sprint 3)', () => {
  it('renders the 6-stage exposure-vs-recovery Control Tower funnel with overlap suppression and C5 disclosures', async () => {
    render(
      <RevenueControlTowerPanel
        apiUrl="http://localhost:4000/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        permissions={['revenue:read', 'revenue:manage']}
        activeSection="control_tower"
        fetchImpl={makeMockFetch()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('R 2 840.29')).toBeInTheDocument();
    });
    expect(screen.getByText(/Exposure Is Never Recovery/i)).toBeInTheDocument();
    expect(screen.getByText(/Overlap Suppressed R 66.41/i)).toBeInTheDocument();
    expect(screen.getByText(/12 active revenue rules/i)).toBeInTheDocument();
    expect(screen.getByText('Net Deduplicated Financial Exposure')).toBeInTheDocument();
  });

  it('allows an independent verifier (revenue:verify) to verify a pending recovery claim', async () => {
    let verified = false;
    render(
      <RevenueControlTowerPanel
        apiUrl="http://localhost:4000/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        permissions={['revenue:read', 'revenue:verify']}
        activeSection="recoveries"
        fetchImpl={makeMockFetch({
          verified: () => {
            verified = true;
          },
        })}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('REV-REC-PENDING-01')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Independently Verify Recovery/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Verify$/i }));

    await waitFor(() => {
      expect(verified).toBe(true);
      expect(screen.getByRole('status')).toHaveTextContent(/independently verified/i);
    });
  });

  it('queues OWASP-safe revenue report packs and renders authenticated download links', async () => {
    let queued = false;
    render(
      <RevenueControlTowerPanel
        apiUrl="http://localhost:4000/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        permissions={['revenue:read']}
        activeSection="reports"
        fetchImpl={makeMockFetch({
          reportQueued: () => {
            queued = true;
          },
        })}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('link', { name: /Download/i })).toHaveAttribute(
        'href',
        'http://localhost:4000/api/v1/revenue/reports/rep-job-1/download',
      );
    });
    fireEvent.click(screen.getByRole('button', { name: /Queue Report Pack/i }));
    await waitFor(() => {
      expect(queued).toBe(true);
      expect(screen.getByRole('status')).toHaveTextContent(/Queued XLSX report pack/i);
    });
  });
});
