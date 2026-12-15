import { render, screen, waitFor } from '@testing-library/react';

import { ControlTowerShell } from './ControlTowerShell';

function mockResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

describe('ControlTowerShell', () => {
  it('renders synthetic-data banner, licensed modules, org units, and disclaimer for a demo tenant', async () => {
    const fetchCalls: { headers: Record<string, string>; body: string }[] = [];
    const mockFetch = ((_url: string, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const body = typeof init?.body === 'string' ? init.body : '';
      fetchCalls.push({ headers, body });

      if (body.includes('PublicOverview')) {
        return Promise.resolve(
          mockResponse({
            data: {
              platformInfo: {
                name: 'Municipal360',
                environment: 'local',
                apiVersion: 'v1',
                serverTime: '2026-12-13T12:00:00Z',
                disclaimer:
                  'Municipal360 is not endorsed or certified by National Treasury, the Auditor-General or any other government body.',
              },
              municipalities: { edges: [] },
            },
          }),
        );
      }
      if (body.includes('ControlTowerMe')) {
        return Promise.resolve(
          mockResponse({
            data: {
              me: {
                subject: 'admin-a',
                displayName: 'Demo A Admin',
                email: 'demo-a-admin@synthetic.m360.invalid',
                roles: ['tenant_admin'],
                permissions: [
                  'org_unit:read',
                  'org_unit:manage',
                  'audit:read',
                  'security_event:read',
                  'document:read',
                  'document:manage',
                  'notification:read',
                  'notification:send',
                  'job:read',
                  'dead_letter:replay',
                  'research:read',
                ],
                mfaVerified: true,
                licensedModules: ['connect', 'research', 'revenue', 'service'],
                licensedFeatures: ['connect.connector_health', 'research.finance_benchmarks'],
                activeTenant: {
                  id: '019b1000-0000-7000-8000-000000000001',
                  slug: 'demo-a',
                  demarcationCode: 'NMA',
                  municipalityName: 'Nelson Mandela Bay',
                  isDemo: true,
                  status: 'active',
                  licensedModules: ['connect', 'research', 'revenue', 'service'],
                  licensedFeatures: ['connect.connector_health', 'research.finance_benchmarks'],
                },
                allowedTenants: [
                  {
                    id: '019b1000-0000-7000-8000-000000000001',
                    slug: 'demo-a',
                    demarcationCode: 'NMA',
                    municipalityName: 'Nelson Mandela Bay',
                    isDemo: true,
                    status: 'active',
                    licensedModules: ['connect', 'research', 'revenue', 'service'],
                    licensedFeatures: ['connect.connector_health', 'research.finance_benchmarks'],
                  },
                ],
              },
            },
          }),
        );
      }
      if (body.includes('ControlTowerNotifications')) {
        return Promise.resolve(
          mockResponse({
            data: {
              notifications: {
                edges: [],
                pageInfo: { hasNextPage: false, endCursor: null },
              },
              unreadNotificationCount: 0,
            },
          }),
        );
      }
      if (body.includes('ControlTowerAuditEvents')) {
        return Promise.resolve(
          mockResponse({
            data: {
              auditEvents: {
                edges: [
                  {
                    cursor: 'azox',
                    node: {
                      id: 'aud-1',
                      seq: '1',
                      at: '2026-12-13T12:00:00Z',
                      actor: 'admin-a',
                      action: 'org_unit.create',
                      objectType: 'OrgUnit',
                      objectId: 'u-1',
                      correlationId: 'corr-1',
                      hash: 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789',
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'azox' },
              },
              verifyAuditChain: {
                valid: true,
                checkedCount: 1,
                brokenAtSeq: null,
                reason: null,
              },
            },
          }),
        );
      }
      return Promise.resolve(
        mockResponse({
          data: {
            orgUnits: {
              edges: [
                {
                  cursor: 'YzpXQVRFUi1FTlQ',
                  node: {
                    id: 'u-1',
                    parentId: null,
                    code: 'WATER-ENT',
                    name: 'Demo A Water Utility Entity',
                    kind: 'municipal_entity',
                    validFrom: '2026-07-01',
                    validTo: null,
                    isSynthetic: true,
                    version: 1,
                  },
                },
              ],
              pageInfo: { hasNextPage: false, endCursor: 'YzpXQVRFUi1FTlQ' },
            },
          },
        }),
      );
    }) as unknown as typeof fetch;

    render(<ControlTowerShell initialTokens={{ accessToken: 'test-access-token' }} fetchImpl={mockFetch} />);

    await waitFor(() => {
      expect(screen.getByText(/Synthetic demonstration data \(demo-a\)/i)).toBeInTheDocument();
      expect(screen.getByText(/Chain Verified \(1 events\)/i)).toBeInTheDocument();
    });
    expect(screen.getByText('Demo A Admin')).toBeInTheDocument();
    expect(screen.getByText('Demo A Water Utility Entity')).toBeInTheDocument();
    expect(screen.getByText('org_unit.create')).toBeInTheDocument();
    expect(screen.getByText(/2026-12-13 14:00 SAST/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Notifications \(0 unread\)/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /M360 Research/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Security Events/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Documents/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Jobs & DLQ/i })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Configuration/i })).not.toBeInTheDocument();
    expect(screen.getByText(/not endorsed or certified by National Treasury/i)).toBeInTheDocument();

    const orgUnitsCall = fetchCalls.find((c) => c.body.includes('ControlTowerOrgUnits'));
    expect(orgUnitsCall?.headers['authorization']).toBe('Bearer test-access-token');
    expect(orgUnitsCall?.headers['x-m360-tenant']).toBe('demo-a');
  });
});
