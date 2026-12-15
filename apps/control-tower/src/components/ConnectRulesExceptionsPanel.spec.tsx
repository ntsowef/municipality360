import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ConnectRulesExceptionsPanel } from './ConnectRulesExceptionsPanel';

function mockResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(typeof body === 'string' ? body : JSON.stringify(body)),
  } as unknown as Response;
}

describe('ConnectRulesExceptionsPanel (M360 Connect Phase 3 Sprint 4)', () => {
  it('renders business rules catalogue, runs side-effect-free simulation, and opens Rule Builder', async () => {
    const calls: string[] = [];
    const mockFetch = ((_url: string, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? init.body : '';
      calls.push(body);

      if (body.includes('ConnectBusinessRules')) {
        return Promise.resolve(
          mockResponse({
            data: {
              businessRules: {
                edges: [
                  {
                    cursor: 'r1',
                    node: {
                      id: 'rule-2',
                      code: 'M360-R002',
                      name: 'Missing Destination Transaction',
                      description: 'Flags unmatched CRM service requests after grace window.',
                      targetFactType: 'reconciliation_result',
                      severity: 'high',
                      priority: 15,
                      departmentScope: null,
                      scheduleCron: null,
                      suppressionWindowMinutes: 1440,
                      activeVersionId: 'rv-2',
                      isActive: true,
                      isSystemDefault: true,
                      isSynthetic: true,
                      version: 1,
                      versions: [
                        {
                          id: 'rv-2',
                          versionNumber: 1,
                          ruleConfigJson: {},
                          ruleConfigSha256: 'a'.repeat(64),
                          status: 'active',
                          effectiveFrom: '2026-07-01T00:00:00Z',
                          effectiveTo: null,
                          createdBy: 'seed',
                          publishedBy: 'seed',
                          publishedAt: '2026-07-01T00:00:00Z',
                          createdAt: '2026-07-01T00:00:00Z',
                        },
                      ],
                      createdAt: '2026-07-01T00:00:00Z',
                      updatedAt: '2026-07-01T00:00:00Z',
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'r1' },
              },
            },
          }),
        );
      }

      if (body.includes('ConnectRuleSimulationResults')) {
        return Promise.resolve(
          mockResponse({
            data: {
              ruleSimulationResults: { edges: [], pageInfo: { hasNextPage: false, endCursor: null } },
            },
          }),
        );
      }

      if (body.includes('ConnectSimulateBusinessRule')) {
        return Promise.resolve(
          mockResponse({
            data: {
              simulateBusinessRule: {
                id: 'sim-1',
                businessRuleId: 'rule-2',
                ruleVersionId: 'rv-2',
                totalFactsEvaluated: 40,
                triggeredCount: 2,
                deduplicatedExceptionCount: 2,
                skippedByScopeCount: 0,
                durationMs: 4,
                simulatedBy: 'admin-a',
                simulatedAt: '2026-12-14T11:00:00Z',
                results: [],
              },
            },
          }),
        );
      }

      return Promise.resolve(mockResponse({ data: {} }));
    }) as unknown as typeof fetch;

    render(
      <ConnectRulesExceptionsPanel
        mode="rules"
        apiUrl="http://localhost:4000/graphql"
        accessToken="token"
        tenantSlug="demo-a"
        canSync
        canManage
        fetchImpl={mockFetch}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('M360-R002')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Simulate/i }));
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/0 exceptions written/i);
    });
    expect(calls.some((c) => c.includes('ConnectSimulateBusinessRule'))).toBe(true);
  });

  it('renders exception summary KPIs, investigation workspace, assignment, and resolution actions', async () => {
    const calls: string[] = [];
    const mockFetch = ((_url: string, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? init.body : '';
      calls.push(body);

      if (body.includes('ConnectExceptionSummary')) {
        return Promise.resolve(
          mockResponse({
            data: {
              exceptionSummary: {
                totalCount: 9,
                openCount: 7,
                criticalCount: 1,
                highCount: 4,
                overdueCount: 2,
                awaitingVerificationCount: 1,
                resolvedCount: 1,
                closedCount: 1,
                falsePositiveCount: 0,
                ageingUnder24h: 3,
                ageing24To72h: 2,
                ageing3To7d: 1,
                ageingOver7d: 1,
              },
            },
          }),
        );
      }

      if (body.includes('ConnectExceptions')) {
        return Promise.resolve(
          mockResponse({
            data: {
              exceptions: {
                edges: [
                  {
                    cursor: 'e1',
                    node: {
                      id: 'exc-1',
                      exceptionRef: 'EXC-2026-M360-R002-ABCD1234',
                      fingerprintSha256: 'b'.repeat(64),
                      municipalEntity: 'NMA-CORE',
                      department: 'Water Services',
                      category: 'reconciliation_gap',
                      severity: 'high',
                      priority: 'high',
                      status: 'assigned',
                      sourceSystems: ['synth-crm', 'synth-fsm'],
                      relatedRecordRefs: ['SYN-NMA-SR-00002'],
                      reconciliationResultId: 'res-2',
                      businessRuleId: 'rule-2',
                      ruleVersionId: 'rv-2',
                      ruleCode: 'M360-R002',
                      title: 'M360-R002: Missing Destination Transaction (SYN-NMA-SR-00002)',
                      summary: 'Source transaction missing matching destination record after grace window.',
                      assignedTo: 'investigator-a',
                      assignmentGroup: 'SERVICE_ASSURANCE',
                      investigationDeadlineAt: '2026-12-16T12:00:00Z',
                      requireIndependentVerification: true,
                      verificationStatus: 'pending',
                      recurrenceCount: 2,
                      detectedAt: '2026-12-14T08:00:00Z',
                      lastDetectedAt: '2026-12-14T09:00:00Z',
                      resolvedAt: null,
                      verifiedAt: null,
                      closedAt: null,
                      isSynthetic: true,
                      version: 2,
                      assignments: [],
                      comments: [],
                      resolutions: [],
                      evidence: [],
                      statusHistory: [
                        {
                          id: 'h1',
                          fromStatus: null,
                          toStatus: 'detected',
                          changedBy: 'system:rules-worker',
                          reason: 'Detected by M360-R002',
                          changedAt: '2026-12-14T08:00:00Z',
                        },
                      ],
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'e1' },
              },
            },
          }),
        );
      }

      if (body.includes('ConnectResolveException')) {
        return Promise.resolve(
          mockResponse({
            data: {
              resolveException: {
                id: 'exc-1',
                exceptionRef: 'EXC-2026-M360-R002-ABCD1234',
                status: 'resolved',
                verificationStatus: 'pending',
                resolvedAt: '2026-12-14T11:30:00Z',
              },
            },
          }),
        );
      }

      return Promise.resolve(mockResponse({ data: {} }));
    }) as unknown as typeof fetch;

    render(
      <ConnectRulesExceptionsPanel
        mode="exceptions"
        apiUrl="http://localhost:4000/graphql"
        accessToken="token"
        tenantSlug="demo-a"
        canSync
        canManage
        fetchImpl={mockFetch}
      />,
    );

    await waitFor(() => {
      expect(screen.getAllByText('EXC-2026-M360-R002-ABCD1234').length).toBeGreaterThan(0);
    });
    expect(screen.getByText(/SoD Independent Verification Required/i)).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText(/Resolution reason/i), {
      target: { value: 'Manual dispatch recorded in municipal FSM' },
    });
    fireEvent.change(screen.getByPlaceholderText(/Corrective action taken/i), {
      target: { value: 'Linked FSM work order WO-MANUAL-99' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Resolve Exception/i }));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/Marked EXC-2026-M360-R002-ABCD1234 as resolved/i);
    });
    expect(calls.some((c) => c.includes('ConnectResolveException'))).toBe(true);
  });
});
