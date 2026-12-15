import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ConnectReconciliationPanel } from './ConnectReconciliationPanel';

function mockResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(typeof body === 'string' ? body : JSON.stringify(body)),
  } as unknown as Response;
}

describe('ConnectReconciliationPanel (M360 Connect Phase 3 Sprint 3)', () => {
  it('renders dashboard KPIs, definitions, triggers runs, expands evidence, and reviews match candidates', async () => {
    const calls: string[] = [];

    const mockFetch = ((_url: string, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? init.body : '';
      calls.push(body);

      if (body.includes('ConnectReconciliationDefinitions')) {
        return Promise.resolve(
          mockResponse({
            data: {
              reconciliationDefinitions: {
                edges: [
                  {
                    cursor: 'c1',
                    node: {
                      id: 'def-1',
                      code: 'synth-crm-fsm-service-delivery',
                      name: 'NMA CRM ↔ FSM Reconciliation (Synthetic)',
                      description: 'Baseline 1:N reconciliation',
                      sourceSystemId: 'sys-crm',
                      sourceSystemCode: 'synth-crm',
                      sourceSystemName: 'NMA SynthCRM',
                      destinationSystemId: 'sys-fsm',
                      destinationSystemCode: 'synth-fsm',
                      destinationSystemName: 'NMA SynthFSM',
                      businessDomain: 'service_delivery',
                      sourceEntityType: 'service_request',
                      destinationEntityType: 'work_order',
                      cardinality: 'one_to_many',
                      matchingStrategy: 'exact_id',
                      matchingFields: ['externalReference', 'relatedServiceRequestRefs'],
                      reconciliationWindowHours: 720,
                      syncGracePeriodMinutes: 120,
                      requireDestinationSyncComplete: true,
                      scheduleCron: '0 */4 * * *',
                      isActive: true,
                      isSynthetic: true,
                      version: 1,
                      matchingRules: [
                        {
                          id: 'rule-1',
                          code: 'synth-crm-fsm-rule-v1',
                          name: 'CRM ↔ FSM Rule v1',
                          activeVersionId: 'rv-1',
                          isActive: true,
                          versions: [
                            {
                              id: 'rv-1',
                              versionNumber: 1,
                              ruleConfigSha256: 'a'.repeat(64),
                              effectiveFrom: '2026-07-01T00:00:00Z',
                              createdBy: 'seed',
                              isActive: true,
                            },
                          ],
                        },
                      ],
                      createdAt: '2026-12-01T08:00:00Z',
                      updatedAt: '2026-12-01T08:00:00Z',
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'c1' },
              },
            },
          }),
        );
      }

      if (body.includes('ConnectReconciliationRuns')) {
        return Promise.resolve(
          mockResponse({
            data: {
              reconciliationRuns: {
                edges: [
                  {
                    cursor: 'r1',
                    node: {
                      id: 'run-1',
                      reconciliationDefinitionId: 'def-1',
                      matchingRuleVersionId: 'rv-1',
                      idempotencyKey: 'demo-s3-run-001',
                      status: 'completed',
                      windowStartAt: '2026-11-01T00:00:00Z',
                      windowEndAt: '2026-12-03T00:00:00Z',
                      destinationSyncComplete: true,
                      sourceRecordCount: 40,
                      destinationRecordCount: 41,
                      matchedCount: 33,
                      partiallyMatchedCount: 1,
                      unmatchedCount: 2,
                      pendingSyncCount: 1,
                      potentialDuplicateCount: 1,
                      confirmedDuplicateCount: 0,
                      statusMismatchCount: 1,
                      staleTransactionCount: 1,
                      amountMismatchCount: 0,
                      insufficientDataCount: 0,
                      manualReviewCount: 0,
                      matchRatePct: '85.00',
                      durationMs: 38,
                      aggregateSummaryJson: null,
                      errorSummary: null,
                      triggeredBy: 'admin-a',
                      startedAt: '2026-12-14T09:00:00Z',
                      completedAt: '2026-12-14T09:00:01Z',
                      isSynthetic: true,
                      createdAt: '2026-12-14T09:00:00Z',
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'r1' },
              },
            },
          }),
        );
      }

      if (body.includes('ConnectReconciliationResults')) {
        return Promise.resolve(
          mockResponse({
            data: {
              reconciliationResults: {
                edges: [
                  {
                    cursor: 'res1',
                    node: {
                      id: 'res-1',
                      reconciliationRunId: 'run-1',
                      reconciliationDefinitionId: 'def-1',
                      matchingRuleVersionId: 'rv-1',
                      classification: 'potential_duplicate',
                      confidenceScore: '0.9400',
                      sourceEntityType: 'service_request',
                      sourceCanonicalId: 'sr-3',
                      sourceExternalRef: 'SYN-NMA-SR-00003',
                      destinationEntityType: 'work_order',
                      destinationCanonicalIds: ['wo-3', 'wo-3-dup'],
                      destinationExternalRefs: ['SYN-NMA-WO-00003', 'SYN-NMA-WO-00003-DUP'],
                      amountDelta: null,
                      geoDistanceMeters: null,
                      summaryMessage: '2 work orders share identical category PIPE_REPAIR',
                      reconciledAt: '2026-12-14T09:00:01Z',
                      isSynthetic: true,
                      evidence: [
                        {
                          id: 'ev-1',
                          evidenceType: 'duplicate_discriminator_collision',
                          sourceSnapshotJson: { externalReference: 'SYN-NMA-SR-00003' },
                          destinationSnapshotJson: [{ externalReference: 'SYN-NMA-WO-00003-DUP' }],
                          comparisonDetailsJson: { discriminator: ['category'] },
                          recordedAt: '2026-12-14T09:00:01Z',
                        },
                      ],
                      candidates: [],
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'res1' },
              },
            },
          }),
        );
      }

      if (body.includes('ConnectMatchingCandidates')) {
        return Promise.resolve(
          mockResponse({
            data: {
              matchingCandidates: {
                edges: [
                  {
                    cursor: 'cand1',
                    node: {
                      id: 'cand-1',
                      reconciliationRunId: 'run-1',
                      reconciliationResultId: 'res-1',
                      candidateType: 'potential_duplicate',
                      status: 'pending_review',
                      confidenceScore: '0.9400',
                      sourceExternalRef: 'SYN-NMA-WO-00003',
                      targetExternalRef: 'SYN-NMA-WO-00003-DUP',
                      rationale: 'Identical ticket reference and work category PIPE_REPAIR',
                      evidenceJson: { workCategory: 'PIPE_REPAIR' },
                      reviewedBy: null,
                      reviewedAt: null,
                      reviewNote: null,
                      isSynthetic: true,
                      createdAt: '2026-12-14T09:00:01Z',
                      updatedAt: '2026-12-14T09:00:01Z',
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'cand1' },
              },
            },
          }),
        );
      }

      if (body.includes('ConnectRunReconciliation')) {
        return Promise.resolve(
          mockResponse({
            data: {
              runReconciliation: {
                id: 'run-new-99',
                reconciliationDefinitionId: 'def-1',
                matchingRuleVersionId: 'rv-1',
                idempotencyKey: 'recon-99',
                status: 'queued',
                windowStartAt: '2026-11-01T00:00:00Z',
                windowEndAt: '2026-12-14T00:00:00Z',
                triggeredBy: 'admin-a',
                createdAt: '2026-12-14T10:00:00Z',
              },
            },
          }),
        );
      }

      if (body.includes('ConnectReviewMatchCandidate')) {
        return Promise.resolve(
          mockResponse({
            data: {
              reviewMatchCandidate: {
                id: 'cand-1',
                reconciliationRunId: 'run-1',
                reconciliationResultId: 'res-1',
                candidateType: 'potential_duplicate',
                status: 'confirmed_duplicate',
                confidenceScore: '0.9400',
                sourceExternalRef: 'SYN-NMA-WO-00003',
                targetExternalRef: 'SYN-NMA-WO-00003-DUP',
                reviewedBy: 'admin-a',
                reviewedAt: '2026-12-14T10:05:00Z',
                reviewNote: 'Verified duplicate dispatch',
              },
            },
          }),
        );
      }

      return Promise.resolve(mockResponse({ data: {} }));
    }) as unknown as typeof fetch;

    render(
      <ConnectReconciliationPanel
        apiUrl="http://localhost:4000/graphql"
        accessToken="test-token"
        tenantSlug="demo-a"
        sourceSystems={[
          { id: 'sys-crm', code: 'synth-crm', name: 'NMA SynthCRM' },
          { id: 'sys-fsm', code: 'synth-fsm', name: 'NMA SynthFSM' },
        ]}
        canSync
        canManage
        fetchImpl={mockFetch}
      />,
    );

    // 1. Dashboard renders latest match rate & run history
    await waitFor(() => {
      expect(screen.getAllByText('85.00%').length).toBeGreaterThan(0);
    });
    expect(screen.getByText('demo-s3-run-001')).toBeInTheDocument();

    // 2. Switch to Definitions and trigger a reconciliation run
    fireEvent.click(screen.getByRole('tab', { name: /Definitions/i }));
    expect(screen.getByText(/NMA CRM ↔ FSM Reconciliation/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Run Reconciliation/i }));
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/Queued reconciliation run/i);
    });

    // 3. Switch to Results & expand structured evidence
    fireEvent.click(screen.getByRole('tab', { name: /Results & Evidence/i }));
    expect(screen.getByText('SYN-NMA-SR-00003')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Evidence \(1\)/i }));
    expect(screen.getByText(/duplicate_discriminator_collision/i)).toBeInTheDocument();

    // 4. Switch to Match Review Queue and submit an authorised review decision
    fireEvent.click(screen.getByRole('tab', { name: /Match Review Queue/i }));
    expect(screen.getAllByText(/never automatically merged/i).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: /Review Candidate/i }));
    fireEvent.change(screen.getByPlaceholderText(/State verification basis/i), {
      target: { value: 'Verified duplicate dispatch' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Record Decision/i }));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/confirmed_duplicate/i);
    });
    expect(calls.some((c) => c.includes('ConnectReviewMatchCandidate'))).toBe(true);
  });
});
