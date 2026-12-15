import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ConnectWorkflowSlaPanel } from './ConnectWorkflowSlaPanel';

function mockResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(typeof body === 'string' ? body : JSON.stringify(body)),
  } as unknown as Response;
}

describe('ConnectWorkflowSlaPanel (M360 Connect Phase 3 Sprint 5)', () => {
  it('renders workflow definitions, version-pinned instances, and executes a backend-validated transition', async () => {
    const calls: string[] = [];
    const mockFetch = ((_url: string, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? init.body : '';
      calls.push(body);

      if (body.includes('ConnectWorkflowDefinitions')) {
        return Promise.resolve(
          mockResponse({
            data: {
              workflowDefinitions: {
                edges: [
                  {
                    cursor: 'wf1',
                    node: {
                      id: 'wf-1',
                      code: 'exception-default',
                      name: 'Operational Exception Investigation Workflow',
                      description: 'Default municipal exception workflow.',
                      entityType: 'exception',
                      department: null,
                      isActive: true,
                      version: 1,
                      isSynthetic: true,
                      createdAt: '2026-07-01T00:00:00Z',
                      updatedAt: '2026-07-01T00:00:00Z',
                      versions: [
                        {
                          id: 'wfv-1',
                          versionNumber: 1,
                          status: 'active',
                          configSha256: 'a'.repeat(64),
                          effectiveFrom: '2026-07-01T00:00:00Z',
                          effectiveTo: null,
                          publishedBy: 'seed',
                          publishedAt: '2026-07-01T00:00:00Z',
                          states: [
                            {
                              id: 's1',
                              stateCode: 'detected',
                              displayName: 'Detected',
                              isInitial: true,
                              isTerminal: false,
                              slaPause: false,
                              timeoutHours: 24,
                              sortOrder: 1,
                            },
                            {
                              id: 's2',
                              stateCode: 'action_required',
                              displayName: 'Action Required',
                              isInitial: false,
                              isTerminal: false,
                              slaPause: true,
                              timeoutHours: 168,
                              sortOrder: 2,
                            },
                          ],
                          transitions: [],
                        },
                      ],
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'wf1' },
              },
            },
          }),
        );
      }

      if (body.includes('ConnectWorkflowInstances')) {
        return Promise.resolve(
          mockResponse({
            data: {
              workflowInstances: {
                edges: [
                  {
                    cursor: 'wi1',
                    node: {
                      id: 'wi-1',
                      workflowDefinitionId: 'wf-1',
                      workflowCode: 'exception-default',
                      workflowName: 'Operational Exception Investigation Workflow',
                      workflowVersionId: 'wfv-1',
                      pinnedVersionNumber: 1,
                      entityType: 'exception',
                      entityId: 'exc-1',
                      entityRef: 'EXC-2026-S5-UI-001',
                      currentStateCode: 'under_investigation',
                      status: 'active',
                      assignedTo: 'inv-1',
                      assignmentGroup: 'SERVICE_ASSURANCE',
                      priorActors: ['inv-1'],
                      availableActions: ['request_action', 'resolve'],
                      stateEnteredAt: '2026-12-14T08:00:00Z',
                      stateTimeoutAt: null,
                      startedBy: 'seed',
                      startedAt: '2026-12-14T08:00:00Z',
                      completedAt: null,
                      version: 2,
                      isSynthetic: true,
                      history: [
                        {
                          id: 'h1',
                          fromStateCode: null,
                          toStateCode: 'detected',
                          actionCode: 'workflow_started',
                          actorSubject: 'seed',
                          actorRoles: [],
                          approvedBy: null,
                          evidenceRefs: [],
                          note: 'Started v1',
                          transitionedAt: '2026-12-14T08:00:00Z',
                        },
                      ],
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'wi1' },
              },
            },
          }),
        );
      }

      if (body.includes('ConnectExecuteWorkflowTransition')) {
        return Promise.resolve(
          mockResponse({
            data: {
              executeWorkflowTransition: {
                id: 'wi-1',
                workflowCode: 'exception-default',
                pinnedVersionNumber: 1,
                currentStateCode: 'action_required',
                status: 'paused',
                availableActions: ['resume_investigation'],
                version: 3,
              },
            },
          }),
        );
      }

      return Promise.resolve(mockResponse({ data: {} }));
    }) as typeof fetch;

    render(
      <ConnectWorkflowSlaPanel
        mode="workflows"
        apiUrl="http://127.0.0.1:36400/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        canSync
        canManage
        fetchImpl={mockFetch}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('exception-default')).toBeInTheDocument();
      expect(screen.getByText('EXC-2026-S5-UI-001')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('Workflow transition action'), {
      target: { value: 'request_action' },
    });
    fireEvent.click(screen.getByText('Execute Backend-Validated Transition'));

    await waitFor(() => {
      expect(calls.some((c) => c.includes('ConnectExecuteWorkflowTransition'))).toBe(true);
      expect(screen.getByText(/action_required/)).toBeInTheDocument();
    });
  });

  it('renders 3-category SLA demonstration policies, pauses a clock, and acknowledges an escalation', async () => {
    const calls: string[] = [];
    const mockFetch = ((_url: string, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? init.body : '';
      calls.push(body);

      if (body.includes('ConnectSlaPolicies')) {
        return Promise.resolve(
          mockResponse({
            data: {
              slaPolicies: {
                edges: [
                  {
                    cursor: 'p1',
                    node: {
                      id: 'pol-1',
                      code: 'SLA-EXC-DEMO-001',
                      name: 'Exception Investigation SLA (Demo Target)',
                      description: 'SA business hours',
                      category: 'exception_resolution',
                      department: null,
                      serviceCategory: null,
                      isDemonstrationTarget: true,
                      isActive: true,
                      version: 1,
                      isSynthetic: true,
                      updatedAt: '2026-12-14T08:00:00Z',
                      versions: [
                        {
                          id: 'pv-1',
                          versionNumber: 1,
                          clockMode: 'business_hours',
                          calendarConfigJson: {},
                          policyConfigSha256: 'b'.repeat(64),
                          effectiveFrom: '2026-07-01T00:00:00Z',
                          isActive: true,
                          targets: [
                            {
                              id: 't1',
                              severityOrPriority: 'high',
                              responseTargetMinutes: 240,
                              resolutionTargetMinutes: 1020,
                              warningThresholdPercent: 80,
                              syncGracePeriodMinutes: 0,
                            },
                          ],
                        },
                      ],
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'p1' },
              },
            },
          }),
        );
      }

      if (body.includes('ConnectSlaClocks')) {
        return Promise.resolve(
          mockResponse({
            data: {
              slaClocks: {
                edges: [
                  {
                    cursor: 'c1',
                    node: {
                      id: 'clk-1',
                      slaPolicyId: 'pol-1',
                      slaPolicyCode: 'SLA-EXC-DEMO-001',
                      slaPolicyName: 'Exception Investigation SLA (Demo Target)',
                      slaCategory: 'exception_resolution',
                      entityType: 'exception',
                      entityId: 'exc-1',
                      entityRef: 'EXC-2026-CLK-01',
                      severityOrPriority: 'high',
                      outageGroupKey: 'rule:M360-R002',
                      status: 'running',
                      startedAt: '2026-12-14T08:00:00Z',
                      responseDueAt: '2026-12-14T12:00:00Z',
                      resolutionDueAt: '2026-12-15T16:30:00Z',
                      respondedAt: null,
                      resolvedAt: null,
                      pausedAt: null,
                      pauseReason: null,
                      totalPausedMinutes: 0,
                      elapsedMinutes: 60,
                      percentElapsed: '5.88',
                      breachedAt: null,
                      isDemonstrationTarget: true,
                      isSynthetic: true,
                      events: [],
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'c1' },
              },
            },
          }),
        );
      }

      if (body.includes('ConnectSlaBreaches')) {
        return Promise.resolve(
          mockResponse({
            data: { slaBreaches: { edges: [], pageInfo: { hasNextPage: false, endCursor: null } } },
          }),
        );
      }

      if (body.includes('ConnectPauseSlaClock')) {
        return Promise.resolve(
          mockResponse({
            data: {
              pauseSlaClock: {
                id: 'clk-1',
                status: 'paused',
                pausedAt: '2026-12-14T09:00:00Z',
                pauseReason: 'Paused via Control Tower',
              },
            },
          }),
        );
      }

      if (body.includes('ConnectEscalationHistory')) {
        return Promise.resolve(
          mockResponse({
            data: {
              escalationHistory: {
                edges: [
                  {
                    cursor: 'e1',
                    node: {
                      id: 'esc-1',
                      escalationPolicyId: 'ep-1',
                      escalationPolicyCode: 'ESC-INT-OUTAGE-001',
                      slaClockId: 'clk-1',
                      entityType: 'connector',
                      entityId: 'conn-1',
                      entityRef: 'SIM_CRM_OUTAGE_1',
                      level: 1,
                      triggerType: 'integration_outage',
                      targetRole: 'integration_operator',
                      targetGroup: 'INTEGRATION_OPS',
                      channels: ['in_app', 'email'],
                      outageGroupKey: 'source_system:SIMULATED_CRM',
                      outageAggregateCount: 6,
                      status: 'triggered',
                      summary: 'Consolidated outage alert for 6 connectors',
                      notificationId: 'notif-1',
                      acknowledgedBy: null,
                      acknowledgedAt: null,
                      acknowledgementNote: null,
                      triggeredAt: '2026-12-14T09:00:00Z',
                      isSynthetic: true,
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'e1' },
              },
            },
          }),
        );
      }

      if (body.includes('ConnectAcknowledgeEscalation')) {
        return Promise.resolve(
          mockResponse({
            data: {
              acknowledgeEscalation: {
                id: 'esc-1',
                status: 'acknowledged',
                acknowledgedBy: 'ops-1',
                acknowledgedAt: '2026-12-14T09:05:00Z',
                acknowledgementNote: 'Investigating outage',
              },
            },
          }),
        );
      }

      return Promise.resolve(mockResponse({ data: {} }));
    }) as typeof fetch;

    const { rerender } = render(
      <ConnectWorkflowSlaPanel
        mode="sla"
        apiUrl="http://127.0.0.1:36400/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        canSync
        canManage
        fetchImpl={mockFetch}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('SLA-EXC-DEMO-001')).toBeInTheDocument();
      expect(screen.getByText('Demo Target (Non-Official)')).toBeInTheDocument();
      expect(screen.getByText('EXC-2026-CLK-01')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Pause'));
    await waitFor(() => {
      expect(calls.some((c) => c.includes('ConnectPauseSlaClock'))).toBe(true);
    });

    rerender(
      <ConnectWorkflowSlaPanel
        mode="escalations"
        apiUrl="http://127.0.0.1:36400/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        canSync
        canManage
        fetchImpl={mockFetch}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('SIM_CRM_OUTAGE_1')).toBeInTheDocument();
      expect(screen.getByText('Outage cluster: 6 events')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Acknowledge' }));
    await waitFor(() => {
      expect(calls.some((c) => c.includes('ConnectAcknowledgeEscalation'))).toBe(true);
    });
  });
});
