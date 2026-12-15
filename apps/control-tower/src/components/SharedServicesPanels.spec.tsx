import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { DocumentsPanel } from './DocumentsPanel';
import { JobsPanel } from './JobsPanel';
import { NotificationsDrawer } from './NotificationsDrawer';
import { SecurityEventsPanel } from './SecurityEventsPanel';

function mockResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(typeof body === 'string' ? body : JSON.stringify(body)),
  } as unknown as Response;
}

describe('Shared Platform Services Panels', () => {
  it('renders SecurityEventsPanel entries with SAST timestamps', async () => {
    const mockFetch = (() =>
      Promise.resolve(
        mockResponse({
          data: {
            securityEvents: {
              edges: [
                {
                  cursor: 'c1',
                  node: {
                    id: 'se-1',
                    at: '2026-12-13T10:15:30Z',
                    severity: 'warning',
                    category: 'entitlement',
                    eventType: 'entitlement.module_denied',
                    actor: 'analyst-a',
                    outcome: 'denied',
                    resource: 'water',
                    correlationId: 'corr-sec-1',
                    details: { requiredModule: 'water' },
                  },
                },
              ],
              pageInfo: { hasNextPage: false, endCursor: 'c1' },
            },
          },
        }),
      )) as unknown as typeof fetch;

    render(
      <SecurityEventsPanel
        apiUrl="http://127.0.0.1:36400/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        fetchImpl={mockFetch}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('entitlement.module_denied')).toBeInTheDocument();
      expect(screen.getByText('2026-12-13 12:15:30 SAST')).toBeInTheDocument();
    });
  });

  it('renders DocumentsPanel and supports authenticated download', async () => {
    const mockFetch = ((url: string) => {
      if (url.includes('/api/v1/documents/doc-1/download')) {
        return Promise.resolve(mockResponse('verified-evidence-payload'));
      }
      return Promise.resolve(
        mockResponse({
          data: {
            documents: {
              edges: [
                {
                  cursor: 'd1',
                  node: {
                    id: 'doc-1',
                    category: 'evidence',
                    filename: 'water-audit.txt',
                    contentType: 'text/plain',
                    byteSize: 25,
                    sha256: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
                    entityType: null,
                    entityId: null,
                    uploadedBy: 'admin-a',
                    isSynthetic: true,
                    deletedAt: null,
                    createdAt: '2026-12-13T08:00:00Z',
                    version: 1,
                    downloadPath: '/api/v1/documents/doc-1/download',
                  },
                },
              ],
              pageInfo: { hasNextPage: false, endCursor: 'd1' },
            },
          },
        }),
      );
    }) as unknown as typeof fetch;

    render(
      <DocumentsPanel
        apiUrl="http://127.0.0.1:36400/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        permissions={['document:read', 'document:manage']}
        fetchImpl={mockFetch}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('water-audit.txt')).toBeInTheDocument();
      expect(screen.getByText('2026-12-13 10:00 SAST')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Download/i }));
    await waitFor(() => {
      expect(screen.getByText(/Verified & downloaded water-audit.txt/i)).toBeInTheDocument();
    });
  });

  it('renders JobsPanel execution history and hides DLQ when feature not entitled', async () => {
    const mockFetch = (() =>
      Promise.resolve(
        mockResponse({
          data: {
            jobExecutions: {
              edges: [
                {
                  cursor: 'j1',
                  node: {
                    id: 'je-1',
                    queueName: 'notifications',
                    jobId: 'job-1',
                    jobName: 'notification.dispatch',
                    status: 'completed',
                    attempts: 1,
                    startedAt: '2026-12-13T09:30:00Z',
                    finishedAt: '2026-12-13T09:30:01Z',
                    durationMs: 42,
                    errorSummary: null,
                    correlationId: 'corr-job-1',
                  },
                },
              ],
              pageInfo: { hasNextPage: false, endCursor: 'j1' },
            },
          },
        }),
      )) as unknown as typeof fetch;

    render(
      <JobsPanel
        apiUrl="http://127.0.0.1:36400/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        permissions={['job:read', 'dead_letter:replay']}
        licensedFeatures={[]}
        fetchImpl={mockFetch}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('notification.dispatch')).toBeInTheDocument();
      expect(screen.getByText('42 ms')).toBeInTheDocument();
    });
    expect(screen.queryByText(/Dead-Letter Queue/i)).not.toBeInTheDocument();
  });

  it('renders NotificationsDrawer unread count and displays messages on open', async () => {
    const mockFetch = (() =>
      Promise.resolve(
        mockResponse({
          data: {
            notifications: {
              edges: [
                {
                  cursor: 'n1',
                  node: {
                    id: 'notif-1',
                    recipientSubject: 'admin-a',
                    channel: 'in_app',
                    category: 'operations',
                    title: 'Tariff Pack Submitted',
                    body: 'Version 2 awaits review.',
                    status: 'sent',
                    readAt: null,
                    sentAt: '2026-12-13T11:00:00Z',
                    failureReason: null,
                    correlationId: 'corr-n1',
                    createdAt: '2026-12-13T11:00:00Z',
                  },
                },
              ],
              pageInfo: { hasNextPage: false, endCursor: 'n1' },
            },
            unreadNotificationCount: 1,
          },
        }),
      )) as unknown as typeof fetch;

    render(
      <NotificationsDrawer
        apiUrl="http://127.0.0.1:36400/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        currentSubject="admin-a"
        canSend
        fetchImpl={mockFetch}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Notifications \(1 unread\)/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Notifications \(1 unread\)/i }));
    await waitFor(() => {
      expect(screen.getByText('Tariff Pack Submitted')).toBeInTheDocument();
      expect(screen.getByText(/2026-12-13 13:00 SAST/)).toBeInTheDocument();
    });
  });
});
