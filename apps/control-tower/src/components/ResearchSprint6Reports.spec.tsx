import { fireEvent, render, screen } from '@testing-library/react';

import { ResearchReportsPanel } from './ResearchReportsPanel';

function mockResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

describe('Sprint 6 UI: ResearchReportsPanel (Multi-Section Executive Dossier & Report Builder)', () => {
  it('renders report packs with attribution policy and queues a 7-sheet executive dossier XLSX export', async () => {
    let created = false;
    const mockFetch = ((_url: string, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? init.body : '';

      if (body.includes('RequestResearchExport')) {
        created = true;
        expect(body).toContain('research_municipal_dossier');
        return Promise.resolve(
          mockResponse({
            data: {
              requestResearchExport: {
                id: 'exp-dossier-1',
                dataset: 'research_municipal_dossier',
                format: 'xlsx',
                status: 'queued',
                downloadPath: null,
                createdAt: '2026-12-14T10:15:00Z',
              },
            },
          }),
        );
      }

      if (body.includes('ResearchExports')) {
        return Promise.resolve(
          mockResponse({
            data: {
              researchExports: {
                edges: created
                  ? [
                      {
                        cursor: 'e1',
                        node: {
                          id: 'exp-dossier-1',
                          requestedBy: 'analyst-1',
                          dataset: 'research_municipal_dossier',
                          format: 'xlsx',
                          status: 'completed',
                          documentId: 'doc-1',
                          downloadPath: '/api/v1/exports/exp-dossier-1/download',
                          rowCount: 42,
                          errorSummary: null,
                          createdAt: '2026-12-14T10:15:00Z',
                          completedAt: '2026-12-14T10:15:05Z',
                        },
                      },
                    ]
                  : [],
                pageInfo: { hasNextPage: false, endCursor: created ? 'e1' : null },
              },
            },
          }),
        );
      }

      return Promise.resolve(mockResponse({ data: {} }));
    }) as unknown as typeof fetch;

    render(
      <ResearchReportsPanel
        apiUrl="http://localhost:36400/graphql"
        accessToken="tok"
        tenantSlug="jhb"
        canExport={true}
        fetchImpl={mockFetch}
      />,
    );

    expect(screen.getByText(/Municipal Intelligence Executive Dossier/i)).toBeInTheDocument();
    expect(screen.getByText(/Mandatory Attribution & Non-Endorsement Header/i)).toBeInTheDocument();
    expect(await screen.findByText(/No reports generated yet/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Generate Multi-Sheet XLSX/i }));
    expect(
      await screen.findByText(/Queued XLSX report "research_municipal_dossier" for JHB FY2023/i),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Download/i })).toBeInTheDocument();
  });
});
