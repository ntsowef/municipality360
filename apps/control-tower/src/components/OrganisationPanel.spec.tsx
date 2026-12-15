import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { OrganisationPanel } from './OrganisationPanel';

function mockResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

describe('OrganisationPanel', () => {
  it('renders municipal entities, business units, teams, and team membership roster', async () => {
    const mockFetch = ((_url: string, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? init.body : '';
      if (body.includes('ControlTowerOrgUnits')) {
        return Promise.resolve(
          mockResponse({
            data: {
              orgUnits: {
                edges: [
                  {
                    cursor: 'c1',
                    node: {
                      id: 'u-bu',
                      parentId: null,
                      code: 'REV-BU',
                      name: 'Revenue Operations Business Unit',
                      kind: 'business_unit',
                      validFrom: '2026-07-01',
                      validTo: null,
                      isSynthetic: true,
                      version: 1,
                    },
                  },
                  {
                    cursor: 'c2',
                    node: {
                      id: 'u-team',
                      parentId: 'u-bu',
                      code: 'METER-TEAM',
                      name: 'Meter Audit Field Team',
                      kind: 'team',
                      validFrom: '2026-07-01',
                      validTo: null,
                      isSynthetic: true,
                      version: 1,
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'c2' },
              },
            },
          }),
        );
      }
      if (body.includes('ControlTowerOrgUnitMembers')) {
        return Promise.resolve(
          mockResponse({
            data: {
              orgUnitMembers: {
                edges: [
                  {
                    cursor: 'm1',
                    node: {
                      id: 'mem-1',
                      orgUnitId: 'u-team',
                      userId: 'usr-1',
                      oidcSubject: 'demo-a-lead',
                      displayName: 'Demo A Team Lead',
                      membershipRole: 'lead',
                      validFrom: '2026-07-01',
                      validTo: null,
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'm1' },
              },
            },
          }),
        );
      }
      return Promise.resolve(
        mockResponse({
          data: {
            tenantUsers: { edges: [], pageInfo: { hasNextPage: false, endCursor: null } },
          },
        }),
      );
    }) as unknown as typeof fetch;

    render(
      <OrganisationPanel
        apiUrl="http://127.0.0.1:36400/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        roles={['tenant_admin']}
        fetchImpl={mockFetch}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Revenue Operations Business Unit')).toBeInTheDocument();
      expect(screen.getByText('Meter Audit Field Team')).toBeInTheDocument();
    });

    const memberBtns = screen.getAllByRole('button', { name: /Members/i });
    fireEvent.click(memberBtns[1]!);

    await waitFor(() => {
      expect(screen.getByText('Demo A Team Lead')).toBeInTheDocument();
      expect(screen.getByText('lead')).toBeInTheDocument();
    });
  });
});
