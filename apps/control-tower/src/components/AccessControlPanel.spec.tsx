import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { AccessControlPanel } from './AccessControlPanel';

function mockResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

describe('AccessControlPanel', () => {
  it('renders users, service accounts, audited unmask flow, roles, and permission catalogue', async () => {
    const mockFetch = ((_url: string, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? init.body : '';
      if (body.includes('ControlTowerTenantUsers')) {
        return Promise.resolve(
          mockResponse({
            data: {
              tenantUsers: {
                edges: [
                  {
                    cursor: 'u1',
                    node: {
                      id: 'usr-1',
                      oidcSubject: 'demo-a-lead',
                      displayName: 'Demo A Team Lead',
                      emailHashMasked: '****7e8f90',
                      isServiceAccount: false,
                      isSynthetic: true,
                      version: 1,
                      roleAssignments: [
                        {
                          id: 'ra-1',
                          roleCode: 'revenue_reviewer',
                          validFrom: '2026-07-01',
                          validTo: null,
                          scopes: [],
                        },
                      ],
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'u1' },
              },
            },
          }),
        );
      }
      if (body.includes('ControlTowerRoles')) {
        return Promise.resolve(
          mockResponse({
            data: {
              roles: {
                edges: [
                  {
                    cursor: 'r1',
                    node: {
                      id: null,
                      code: 'tenant_admin',
                      name: 'Tenant Administrator',
                      description: 'Built-in admin',
                      permissions: ['org_unit:manage', 'user:manage'],
                      isSystem: true,
                      isSynthetic: false,
                      version: 1,
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'r1' },
              },
            },
          }),
        );
      }
      if (body.includes('ControlTowerPermissions')) {
        return Promise.resolve(
          mockResponse({
            data: {
              permissions: {
                edges: [
                  {
                    cursor: 'p1',
                    node: {
                      code: 'pii:unmask',
                      action: 'unmask',
                      subject: 'UserProfile',
                      category: 'access',
                      description: 'Audited unmasking of user identifiers',
                      sensitive: true,
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'p1' },
              },
            },
          }),
        );
      }
      if (body.includes('ControlTowerUnmaskUserIdentifier')) {
        return Promise.resolve(
          mockResponse({
            data: {
              unmaskUserIdentifier: {
                userId: 'usr-1',
                emailHash: 'deadbeef1234567890',
                auditEventId: 'aud-99',
              },
            },
          }),
        );
      }
      return Promise.resolve(
        mockResponse({
          data: {
            orgUnits: { edges: [], pageInfo: { hasNextPage: false, endCursor: null } },
            geoAreas: { edges: [], pageInfo: { hasNextPage: false, endCursor: null } },
          },
        }),
      );
    }) as unknown as typeof fetch;

    render(
      <AccessControlPanel
        apiUrl="http://127.0.0.1:36400/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        roles={['tenant_admin']}
        fetchImpl={mockFetch}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Demo A Team Lead')).toBeInTheDocument();
      expect(screen.getByText('revenue_reviewer')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Unmask/i }));
    fireEvent.change(screen.getByLabelText(/Unmask justification reason/i), {
      target: { value: 'Quarterly audit reconciliation' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Confirm Audited Unmask/i }));

    await waitFor(() => {
      expect(screen.getByText('deadbeef1234567890')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Roles & Permissions/i }));
    await waitFor(() => {
      expect(screen.getByText('Tenant Administrator')).toBeInTheDocument();
      expect(screen.getByText('pii:unmask')).toBeInTheDocument();
    });
  });
});
