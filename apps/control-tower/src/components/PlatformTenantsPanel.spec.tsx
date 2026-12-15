import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { PlatformTenantsPanel } from './PlatformTenantsPanel';

function mockResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

describe('PlatformTenantsPanel', () => {
  it('renders control-plane municipal tenants, module entitlements, and custom domains', async () => {
    const mockFetch = ((_url: string, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? init.body : '';
      if (body.includes('ControlTowerPlatformModules')) {
        return Promise.resolve(
          mockResponse({
            data: {
              platformModules: {
                edges: [
                  {
                    node: {
                      code: 'connect',
                      name: 'M360 Connect',
                      description: 'Ingestion',
                      dependencies: [],
                      features: [
                        {
                          id: 'f1',
                          code: 'connect.connector_health',
                          name: 'Connector Health & DLQ',
                          description: 'Inspect dead-letter queues',
                          defaultEnabled: true,
                        },
                      ],
                    },
                  },
                  {
                    node: {
                      code: 'revenue',
                      name: 'M360 Revenue',
                      description: 'Revenue assurance',
                      dependencies: ['connect'],
                      features: [
                        {
                          id: 'f2',
                          code: 'revenue.anomaly_detection',
                          name: 'Anomaly Detection',
                          description: 'Billing anomaly indicators',
                          defaultEnabled: true,
                        },
                      ],
                    },
                  },
                ],
              },
            },
          }),
        );
      }
      return Promise.resolve(
        mockResponse({
          data: {
            platformTenants: {
              edges: [
                {
                  cursor: 't1',
                  node: {
                    id: '019b1000-0000-7000-8000-000000000001',
                    slug: 'demo-a',
                    demarcationCode: 'NMA',
                    municipalityName: 'Nelson Mandela Bay',
                    provinceCode: 'EC',
                    status: 'active',
                    isDemo: true,
                    hostingRegion: 'za-local',
                    version: 1,
                    placements: [
                      {
                        id: 'p1',
                        tier: 'T1',
                        databaseName: 'm360_tenant_pool',
                        connectionSecretRef: 'TENANT_POOL_DATABASE_URL',
                        validFrom: '2026-07-01',
                        validTo: null,
                      },
                    ],
                    entitlements: [
                      {
                        id: 'e1',
                        moduleCode: 'connect',
                        status: 'active',
                        licenceRef: 'DEMO-LIC-01',
                        validFrom: '2026-07-01',
                        validTo: null,
                        version: 1,
                      },
                      {
                        id: 'e2',
                        moduleCode: 'revenue',
                        status: 'trial',
                        licenceRef: 'DEMO-TRIAL-01',
                        validFrom: '2026-07-01',
                        validTo: '2027-06-30',
                        version: 1,
                      },
                    ],
                    featureEntitlements: [
                      {
                        id: 'fe1',
                        featureCode: 'connect.connector_health',
                        enabled: true,
                        validFrom: '2026-07-01',
                        validTo: null,
                        updatedBy: 'platform-admin',
                        version: 1,
                      },
                    ],
                    domains: [{ id: 'd1', hostname: 'nmb.demo.local' }],
                  },
                },
              ],
              pageInfo: { hasNextPage: false, endCursor: 't1' },
            },
          },
        }),
      );
    }) as unknown as typeof fetch;

    render(
      <PlatformTenantsPanel
        apiUrl="http://127.0.0.1:36400/graphql"
        accessToken="platform-tok"
        fetchImpl={mockFetch}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Nelson Mandela Bay')).toBeInTheDocument();
      expect(screen.getByText('T1 · m360_tenant_pool')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Licences & Domains/i }));
    await waitFor(() => {
      expect(screen.getByText('nmb.demo.local')).toBeInTheDocument();
      expect(screen.getByText('(DEMO-LIC-01)')).toBeInTheDocument();
      expect(screen.getByText(/Requires: connect/i)).toBeInTheDocument();
      expect(screen.getByLabelText('Licence status for connect')).toHaveValue('active');
      expect(screen.getByLabelText('Feature connect.connector_health')).toBeChecked();
    });
  });
});
