import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ServiceAssurancePanel } from './ServiceAssurancePanel';

function mockResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

function buildMockFetch(overrides?: { onMutation?: (query: string) => void }): typeof fetch {
  return ((_url: string, init?: RequestInit) => {
    const body = typeof init?.body === 'string' ? init.body : '';

    if (body.includes('ServiceWorkOrderReconciliation')) {
      return Promise.resolve(
        mockResponse({
          data: {
            serviceWorkOrderReconciliation: {
              asOf: '2026-11-15T10:00:00.000Z',
              syncGracePeriodMinutes: 60,
              totalRequestsEvaluated: 12,
              totalWorkOrdersEvaluated: 14,
              matchedRequestCount: 10,
              legitimateMultiWorkOrderCount: 1,
              totalFindings: 6,
              missingWorkOrderCount: 1,
              duplicateWorkOrderCount: 1,
              statusInconsistencyCount: 1,
              staleWorkOrderCount: 1,
              orphanWorkOrderCount: 1,
              missingCompletionEvidenceCount: 1,
              containsSyntheticData: true,
              findings: [
                {
                  findingFingerprint: 'fp-missing-1',
                  findingType: 'missing_work_order',
                  severity: 'high',
                  serviceRequestId: 'sr-1',
                  serviceRequestRef: 'SR-NMA-2026-4001',
                  workOrderId: null,
                  workOrderRef: null,
                  relatedWorkOrderRefs: [],
                  summary: 'Open service request has no dispatched work order after 60m grace period.',
                  indicatorOnly: true,
                  evidence: { elapsedMinutes: 480 },
                },
                {
                  findingFingerprint: 'fp-dup-1',
                  findingType: 'duplicate_work_order',
                  severity: 'medium',
                  serviceRequestId: 'sr-2',
                  serviceRequestRef: 'SR-NMA-2026-4002',
                  workOrderId: 'wo-2',
                  workOrderRef: 'WO-NMA-2026-5002B',
                  relatedWorkOrderRefs: ['WO-NMA-2026-5002A', 'WO-NMA-2026-5002B'],
                  summary: 'Multiple active work orders assigned to the same single-WO category.',
                  indicatorOnly: true,
                  evidence: { duplicateCount: 2 },
                },
              ],
            },
          },
        }),
      );
    }

    if (body.includes('ServiceWorkOrders')) {
      return Promise.resolve(
        mockResponse({
          data: {
            serviceWorkOrders: {
              edges: [
                {
                  cursor: 'WO-NMA-2026-5001',
                  node: {
                    id: 'wo-1',
                    externalWorkOrderRef: 'WO-NMA-2026-5001',
                    sourceSystemCode: 'FSM-SYNTH-01',
                    sourceSystemName: 'Synthetic FSM',
                    serviceRequestId: 'sr-6',
                    serviceRequestRef: 'SR-NMA-2026-4006',
                    serviceRequestStatus: 'in_progress',
                    relatedServiceRequestRefs: ['SR-NMA-2026-4006'],
                    orgUnitCode: 'WATER-ENT',
                    responsibleDepartment: 'Water & Sanitation',
                    assignedTeamRef: 'CREW-VALVE-01',
                    workCategory: 'Water Valve Isolation',
                    priority: 'critical',
                    normalisedStatus: 'in_progress',
                    originalSourceStatus: 'DISPATCHED',
                    scheduledAt: '2026-11-14T10:00:00.000Z',
                    startedAt: '2026-11-14T11:00:00.000Z',
                    completedAt: null,
                    lastSourceEventAt: '2026-11-15T08:00:00.000Z',
                    resolutionSummary: null,
                    completionEvidenceRefs: [],
                    completionEvidenceCount: 0,
                    isSynthetic: true,
                  },
                },
              ],
              pageInfo: { hasNextPage: false, endCursor: 'WO-NMA-2026-5001' },
            },
          },
        }),
      );
    }

    if (body.includes('ServiceBacklogSnapshots')) {
      return Promise.resolve(
        mockResponse({
          data: {
            serviceBacklogSnapshots: [
              {
                id: 'snap-1',
                snapshotDate: '2026-11-15',
                scopeType: 'municipality',
                scopeKey: 'municipality:all',
                scopeLabel: 'Municipality-Wide Open Backlog',
                serviceCategoryId: null,
                totalOpenCount: 10,
                lt24hCount: 3,
                h24To72hCount: 3,
                d3To7dCount: 2,
                d7To30dCount: 1,
                gt30dCount: 1,
                missingWorkOrderCount: 1,
                overdueCount: 4,
                staleCount: 2,
                reopenedCount: 1,
                breachedSlaCount: 3,
                approachingSlaCount: 1,
                escalatedCount: 2,
                isDemonstrationStandards: true,
                isSynthetic: true,
                capturedBy: 'seed',
                capturedAt: '2026-11-15T10:00:00.000Z',
              },
            ],
          },
        }),
      );
    }

    if (body.includes('ServiceSlaClocks')) {
      return Promise.resolve(
        mockResponse({
          data: {
            serviceSlaClocks: [
              {
                id: 'clk-1',
                policyCode: 'SVC-SLA-WTR-CRIT',
                policyName: 'Burst Water Main Critical SLA',
                clockMode: 'calendar_hours',
                entityType: 'service_request',
                entityId: 'sr-1',
                entityRef: 'SR-NMA-2026-4001',
                severityOrPriority: 'critical',
                outageGroupKey: 'water:ward-12',
                status: 'breached',
                elapsedMinutes: 900,
                totalPausedMinutes: 0,
                percentElapsed: 125,
                startedAt: '2026-11-14T19:00:00.000Z',
                responseDueAt: '2026-11-14T21:00:00.000Z',
                resolutionDueAt: '2026-11-15T07:00:00.000Z',
                breachedAt: '2026-11-15T07:00:00.000Z',
                resolvedAt: null,
                isDemonstrationTarget: true,
                isSynthetic: true,
              },
            ],
          },
        }),
      );
    }

    if (body.includes('ServiceEscalations')) {
      return Promise.resolve(
        mockResponse({
          data: {
            serviceEscalations: [
              {
                id: 'esc-1',
                policyCode: 'SVC-ESC-DEFAULT',
                slaClockId: 'clk-1',
                entityType: 'service_request',
                entityId: 'sr-1',
                entityRef: 'SR-NMA-2026-4001',
                level: 1,
                triggerType: 'breached',
                targetRole: 'tenant_admin',
                targetGroup: 'Water Operations',
                channels: ['in_app'],
                outageGroupKey: 'water:ward-12',
                outageAggregateCount: 1,
                status: 'triggered',
                summary: 'SLA resolution target exceeded for burst water main.',
                acknowledgedBy: null,
                acknowledgedAt: null,
                acknowledgementNote: null,
                triggeredAt: '2026-11-15T07:05:00.000Z',
                isSynthetic: true,
              },
              {
                id: 'esc-2',
                policyCode: 'SVC-ESC-DEFAULT',
                slaClockId: 'clk-2',
                entityType: 'service_request',
                entityId: 'sr-9',
                entityRef: 'SR-NMA-2026-4009',
                level: 1,
                triggerType: 'breached',
                targetRole: 'tenant_admin',
                targetGroup: 'Water Operations',
                channels: ['in_app'],
                outageGroupKey: 'water:ward-12',
                outageAggregateCount: 3,
                status: 'suppressed_outage_flood',
                summary: 'Grouped into outage flood suppression advisory.',
                acknowledgedBy: null,
                acknowledgedAt: null,
                acknowledgementNote: null,
                triggeredAt: '2026-11-15T07:06:00.000Z',
                isSynthetic: true,
              },
            ],
          },
        }),
      );
    }

    if (body.includes('AcknowledgeServiceEscalation')) {
      overrides?.onMutation?.('AcknowledgeServiceEscalation');
      return Promise.resolve(
        mockResponse({
          data: {
            acknowledgeServiceEscalation: {
              id: 'esc-1',
              entityRef: 'SR-NMA-2026-4001',
              level: 1,
              status: 'acknowledged',
              acknowledgedBy: 'ops-lead',
              acknowledgedAt: '2026-11-15T10:05:00.000Z',
              acknowledgementNote: 'Dispatched standby crew.',
            },
          },
        }),
      );
    }

    if (body.includes('CaptureServiceBacklogSnapshot')) {
      overrides?.onMutation?.('CaptureServiceBacklogSnapshot');
      return Promise.resolve(
        mockResponse({
          data: {
            captureServiceBacklogSnapshot: [
              {
                id: 'snap-1',
                snapshotDate: '2026-11-15',
                scopeType: 'municipality',
                scopeKey: 'municipality:all',
                scopeLabel: 'Municipality-Wide Open Backlog',
                totalOpenCount: 10,
                lt24hCount: 3,
                h24To72hCount: 3,
                d3To7dCount: 2,
                d7To30dCount: 1,
                gt30dCount: 1,
                missingWorkOrderCount: 1,
                overdueCount: 4,
                staleCount: 2,
                breachedSlaCount: 3,
                escalatedCount: 2,
                isDemonstrationStandards: true,
                isSynthetic: true,
                capturedAt: '2026-11-15T10:05:00.000Z',
              },
            ],
          },
        }),
      );
    }

    return Promise.resolve(mockResponse({ data: {} }));
  }) as unknown as typeof fetch;
}

describe('ServiceAssurancePanel (Phase 4B Sprint 5)', () => {
  it('renders work-order reconciliation metrics, legitimate multi-WO separation, and indicator-only findings', async () => {
    render(
      <ServiceAssurancePanel
        apiUrl="http://localhost:4000/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        permissions={['service:read', 'service:manage']}
        activeSection="work_orders"
        fetchImpl={buildMockFetch()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('WO-NMA-2026-5001')).toBeInTheDocument();
    });

    expect(screen.getByText('(1 multi-WO)')).toBeInTheDocument();
    expect(screen.getByText('SR-NMA-2026-4001')).toBeInTheDocument();
    expect(screen.getByText('SR-NMA-2026-4002')).toBeInTheDocument();
    expect(screen.getAllByText('Indicator Only — Review Required').length).toBe(2);
    expect(screen.getByRole('button', { name: /Import Synthetic Work Orders/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Queue Background Assurance Job/i })).toBeInTheDocument();
  });

  it('hides manage actions for read-only users while rendering backlog snapshots with C9 badge', async () => {
    render(
      <ServiceAssurancePanel
        apiUrl="http://localhost:4000/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        permissions={['service:read']}
        activeSection="backlogs"
        fetchImpl={buildMockFetch()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Municipality-Wide Open Backlog')).toBeInTheDocument();
    });

    expect(screen.getByText('Demo Standards')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Capture Backlog Snapshot/i })).not.toBeInTheDocument();
  });

  it('renders SLA clocks with Demonstration Target badge and handles escalation acknowledgement', async () => {
    const called: string[] = [];
    const fetchMock = buildMockFetch({
      onMutation: (op) => {
        called.push(op);
      },
    });

    const { rerender } = render(
      <ServiceAssurancePanel
        apiUrl="http://localhost:4000/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        permissions={['service:read', 'service:manage']}
        activeSection="sla"
        fetchImpl={fetchMock}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('SVC-SLA-WTR-CRIT')).toBeInTheDocument();
    });
    expect(screen.getByText('Demonstration Target')).toBeInTheDocument();
    expect(screen.getByText('125% (900m)')).toBeInTheDocument();

    rerender(
      <ServiceAssurancePanel
        apiUrl="http://localhost:4000/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        permissions={['service:read', 'service:manage']}
        activeSection="escalations"
        fetchImpl={fetchMock}
      />,
    );

    await waitFor(() => {
      expect(screen.getAllByText('Outage Flood-Suppressed').length).toBeGreaterThanOrEqual(2);
    });

    fireEvent.click(screen.getByRole('button', { name: /^Acknowledge$/i }));
    fireEvent.change(screen.getByLabelText('Acknowledgement note'), {
      target: { value: 'Dispatched standby crew.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Submit Audited Acknowledgement/i }));

    await waitFor(() => {
      expect(called).toContain('AcknowledgeServiceEscalation');
    });
  });
});
