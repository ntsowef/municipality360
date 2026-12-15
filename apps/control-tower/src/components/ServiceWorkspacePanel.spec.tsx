import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ServiceWorkspacePanel } from './ServiceWorkspacePanel';

function mockResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

describe('ServiceWorkspacePanel (Phase 4B Sprint 4)', () => {
  it('renders M360 Service KPIs, C9 demonstration warning, catalogue, standards, routing, and intelligence indicators', async () => {
    const mockFetch = ((_url: string, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? init.body : '';

      if (body.includes('ServiceOverview')) {
        return Promise.resolve(
          mockResponse({
            data: {
              serviceOverview: {
                totalCategories: 16,
                parentCategories: 8,
                subcategories: 8,
                totalStandards: 8,
                activeStandards: 8,
                demonstrationStandards: 8,
                totalRoutingConfigs: 6,
                activeRoutingConfigs: 6,
                totalServiceRequests: 12,
                openBacklogCount: 10,
                resolvedRequestCount: 2,
                incorrectRoutingCount: 1,
                potentialDuplicateClusterCount: 1,
                potentialDuplicateRequestCount: 2,
                legitimateRepeatCount: 1,
                staleRequestCount: 1,
                overdueIncidentCount: 1,
                reopenedIncidentCount: 1,
                usesDemonstrationStandards: true,
                hasSyntheticData: true,
                asOf: '2026-11-15T10:00:00.000Z',
              },
            },
          }),
        );
      }
      if (body.includes('ServiceCategories')) {
        return Promise.resolve(
          mockResponse({
            data: {
              serviceCategories: [
                {
                  id: 'cat-1',
                  parentId: null,
                  parentCode: null,
                  parentName: null,
                  code: 'WATER',
                  name: 'Water Services',
                  domain: 'water',
                  description: 'Water reticulation',
                  defaultPriority: 'high',
                  defaultOrgUnitId: 'ou-1',
                  defaultOrgUnitCode: 'WATER-ENT',
                  defaultOrgUnitName: 'Water Utility',
                  expectedRoutingDepartment: 'Water & Sanitation Utility',
                  requiresCompletionEvidence: true,
                  allowsMultipleWorkOrders: true,
                  duplicateRadiusMeters: 60,
                  duplicateWindowHours: 24,
                  isActive: true,
                  isSynthetic: true,
                  version: 1,
                  childCount: 2,
                  standardCount: 0,
                  routingConfigCount: 1,
                  createdAt: '2026-11-01T00:00:00.000Z',
                  updatedAt: '2026-11-01T00:00:00.000Z',
                },
              ],
            },
          }),
        );
      }
      if (body.includes('ServiceStandards')) {
        return Promise.resolve(
          mockResponse({
            data: {
              serviceStandards: [
                {
                  id: 'std-1',
                  serviceCategoryId: 'cat-1',
                  serviceCategoryCode: 'WATER-BURST',
                  serviceCategoryName: 'Burst Water Main',
                  serviceCategoryDomain: 'water',
                  standardCode: 'STD-NMA-WTR-CRIT-2627',
                  name: 'Burst Water Main Critical Target (Demo FY26/27)',
                  priority: 'critical',
                  acknowledgementTargetMinutes: 30,
                  responseTargetMinutes: 120,
                  resolutionTargetMinutes: 720,
                  staleThresholdHours: 8,
                  clockMode: 'calendar_hours',
                  effectiveFrom: '2026-07-01',
                  effectiveTo: '2027-07-01',
                  councilResolutionRef: null,
                  isDemonstrationTarget: true,
                  standardSha256: 'a'.repeat(64),
                  isActive: true,
                  isSynthetic: true,
                  version: 1,
                },
              ],
            },
          }),
        );
      }
      if (body.includes('ServiceRoutingConfigs')) {
        return Promise.resolve(
          mockResponse({
            data: {
              serviceRoutingConfigs: [
                {
                  id: 'rte-1',
                  routingCode: 'RTE-NMA-WATER-BURST-W1',
                  serviceCategoryId: 'cat-1',
                  serviceCategoryCode: 'WATER-BURST',
                  serviceCategoryName: 'Burst Water Main',
                  serviceCategoryDomain: 'water',
                  geoAreaId: 'geo-1',
                  geoAreaCode: 'WARD-01',
                  geoAreaName: 'Ward 1',
                  priority: 'critical',
                  orgUnitId: 'ou-1',
                  orgUnitCode: 'WATER-ENT',
                  orgUnitName: 'Demo A Water Utility Entity',
                  responsibleDepartment: 'Water & Sanitation Utility',
                  escalationOrgUnitId: 'ou-2',
                  escalationOrgUnitCode: 'INFRA-DIR',
                  escalationOrgUnitName: 'Infrastructure Directorate',
                  autoRouteGroup: 'ward-01-rapid-burst-crew',
                  notes: null,
                  isActive: true,
                  isSynthetic: true,
                  version: 1,
                },
              ],
            },
          }),
        );
      }
      if (body.includes('ServiceRequests')) {
        return Promise.resolve(
          mockResponse({
            data: {
              serviceRequests: {
                edges: [
                  {
                    cursor: 'cur-1',
                    node: {
                      id: 'sr-5',
                      externalReference: 'SR-NMA-2026-4005',
                      sourceSystemCode: 'synth-crm',
                      sourceSystemName: 'Synthetic Municipal CRM',
                      serviceCategory: 'WATER',
                      serviceSubcategory: 'WATER-BURST',
                      description: 'Critical burst water main misrouted to Finance',
                      priority: 'critical',
                      normalisedStatus: 'open',
                      originalSourceStatus: 'OPEN',
                      orgUnitCode: 'FIN-DEPT',
                      department: 'Revenue & Finance Department',
                      geoAreaCode: 'WARD-01',
                      ward: 'Ward 1',
                      region: 'Algoa Coastal Region',
                      latitude: -33.93,
                      longitude: 25.62,
                      reportedAt: '2026-11-15T06:00:00.000Z',
                      sourceUpdatedAt: '2026-11-15T07:00:00.000Z',
                      resolvedAt: null,
                      lastSourceEventAt: '2026-11-15T07:00:00.000Z',
                      workOrderCount: 0,
                      sourceRecordRef: 'synthetic-service-s4:SR-NMA-2026-4005',
                      isSynthetic: true,
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'cur-1' },
              },
            },
          }),
        );
      }
      if (body.includes('ServiceRequestIntelligence')) {
        return Promise.resolve(
          mockResponse({
            data: {
              serviceRequestIntelligence: {
                asOf: '2026-11-15T10:00:00.000Z',
                totalRequestsEvaluated: 12,
                openBacklogCount: 10,
                resolvedCount: 2,
                requestsWithIndicatorsCount: 7,
                incorrectRoutingCount: 1,
                potentialDuplicateCount: 2,
                potentialDuplicateClusterCount: 1,
                legitimateRepeatCount: 1,
                staleRequestCount: 1,
                overdueIncidentCount: 1,
                reopenedIncidentCount: 1,
                usesDemonstrationStandards: true,
                containsSyntheticData: true,
                ageingBuckets: [
                  { bucket: 'lt_24h', label: '< 24 hours', count: 7 },
                  { bucket: 'h24_to_72h', label: '24 – 72 hours', count: 2 },
                  { bucket: 'd3_to_7d', label: '3 – 7 days', count: 1 },
                ],
                departmentSummaries: [
                  {
                    department: 'Water & Sanitation Utility',
                    totalRequests: 6,
                    openBacklogCount: 5,
                    incorrectRoutingCount: 0,
                    overdueCount: 0,
                    staleCount: 0,
                  },
                ],
                wardSummaries: [
                  {
                    ward: 'Ward 1',
                    region: 'Algoa Coastal Region',
                    totalRequests: 8,
                    openBacklogCount: 6,
                    overdueCount: 1,
                    potentialDuplicateCount: 2,
                    legitimateRepeatCount: 1,
                  },
                ],
                items: [
                  {
                    requestId: 'sr-5',
                    externalReference: 'SR-NMA-2026-4005',
                    serviceCategory: 'WATER',
                    serviceSubcategory: 'WATER-BURST',
                    resolvedCategoryCode: 'WATER-BURST',
                    resolvedDomain: 'water',
                    priority: 'critical',
                    normalisedStatus: 'open',
                    department: 'Revenue & Finance Department',
                    expectedDepartment: 'Water & Sanitation Utility',
                    routingConfigCode: 'RTE-NMA-WATER-BURST-W1',
                    ward: 'Ward 1',
                    region: 'Algoa Coastal Region',
                    appliedStandardCode: 'STD-NMA-WTR-CRIT-2627',
                    appliedStandardIsDemonstration: true,
                    resolutionTargetMinutes: 720,
                    elapsedMinutes: 240,
                    hoursSinceLastEvent: 3,
                    ageingBucket: 'lt_24h',
                    isOpenBacklog: true,
                    isSynthetic: true,
                    indicators: [
                      {
                        indicatorType: 'incorrect_routing',
                        severity: 'critical',
                        summary:
                          "Request SR-NMA-2026-4005 routed to 'Revenue & Finance Department' instead of configured 'Water & Sanitation Utility'.",
                        indicatorOnly: true,
                        isDemonstrationStandard: true,
                        clusterId: null,
                        relatedExternalRefs: [],
                        evidence: {},
                      },
                    ],
                  },
                  {
                    requestId: 'sr-12',
                    externalReference: 'SR-NMA-2026-4012',
                    serviceCategory: 'SANITATION',
                    serviceSubcategory: 'SAN-SEWER',
                    resolvedCategoryCode: 'SAN-SEWER',
                    resolvedDomain: 'sanitation',
                    priority: 'high',
                    normalisedStatus: 'open',
                    department: 'Water & Sanitation Utility',
                    expectedDepartment: 'Water & Sanitation Utility',
                    routingConfigCode: 'RTE-NMA-SAN-DEFAULT',
                    ward: 'Ward 1',
                    region: 'Algoa Coastal Region',
                    appliedStandardCode: 'STD-NMA-SAN-HIGH-2627',
                    appliedStandardIsDemonstration: true,
                    resolutionTargetMinutes: 1440,
                    elapsedMinutes: 300,
                    hoursSinceLastEvent: 2,
                    ageingBucket: 'lt_24h',
                    isOpenBacklog: true,
                    isSynthetic: true,
                    indicators: [
                      {
                        indicatorType: 'legitimate_repeat_complaint',
                        severity: 'high',
                        summary:
                          'Legitimate repeat complaint SR-NMA-2026-4012 follows 1 prior resolved incident at same outfall.',
                        indicatorOnly: true,
                        isDemonstrationStandard: true,
                        clusterId: null,
                        relatedExternalRefs: ['SR-NMA-2026-4011'],
                        evidence: {},
                      },
                    ],
                  },
                ],
              },
            },
          }),
        );
      }
      if (body.includes('UpsertServiceCategory')) {
        return Promise.resolve(
          mockResponse({
            data: {
              upsertServiceCategory: {
                id: 'cat-new',
                code: 'WATER-HYDRANT',
                name: 'Fire Hydrant Leak',
                domain: 'water',
                parentCode: 'WATER',
                defaultPriority: 'high',
                expectedRoutingDepartment: 'Water & Sanitation Utility',
                requiresCompletionEvidence: true,
                allowsMultipleWorkOrders: true,
                duplicateRadiusMeters: 50,
                duplicateWindowHours: 24,
                isActive: true,
                isSynthetic: false,
                version: 1,
              },
            },
          }),
        );
      }

      return Promise.resolve(mockResponse({ data: {} }));
    }) as typeof fetch;

    render(
      <ServiceWorkspacePanel
        apiUrl="http://localhost:4000"
        accessToken="test-token"
        tenantSlug="demo-a"
        permissions={['service:read', 'service:manage']}
        fetchImpl={mockFetch}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/demonstration targets/i)).toBeInTheDocument();
    });
    expect(screen.getByText('M360 Service — Service Delivery Assurance')).toBeInTheDocument();
    expect(screen.getByText(/Read-only assurance/i)).toBeInTheDocument();
    expect(screen.getByText(/Synthetic demonstration data/i)).toBeInTheDocument();

    // Catalogue sub-tab + manage form
    fireEvent.click(screen.getByRole('tab', { name: /Service Catalogue/i }));
    expect(screen.getByText('Water Services')).toBeInTheDocument();
    expect(screen.getByText('Add / Update Service Category')).toBeInTheDocument();

    // Standards sub-tab
    fireEvent.click(screen.getByRole('tab', { name: /Service Standards/i }));
    expect(screen.getByText('STD-NMA-WTR-CRIT-2627')).toBeInTheDocument();
    expect(screen.getByText('Demonstration Target')).toBeInTheDocument();

    // Departmental Routing sub-tab
    fireEvent.click(screen.getByRole('tab', { name: /Departmental Routing/i }));
    expect(screen.getByText('RTE-NMA-WATER-BURST-W1')).toBeInTheDocument();

    // Service Request Intelligence sub-tab
    fireEvent.click(screen.getByRole('tab', { name: /Service Request Intelligence/i }));
    expect(screen.getByText('Incorrect Routing')).toBeInTheDocument();
    expect(screen.getByText('Legitimate Repeat Complaint')).toBeInTheDocument();
    expect(screen.getAllByText('SR-NMA-2026-4005').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('SR-NMA-2026-4012')).toBeInTheDocument();
  });
});
