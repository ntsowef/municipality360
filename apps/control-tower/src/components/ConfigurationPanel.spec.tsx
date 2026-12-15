import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ConfigurationPanel } from './ConfigurationPanel';

function mockResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

const SAMPLE_ITEMS = {
  configurationItems: {
    edges: [
      {
        cursor: 'cmV0ZW50aW9uOnJldGVudGlvbi5kZWZhdWx0',
        node: {
          id: 'item-1',
          domain: 'retention',
          key: 'retention.default',
          description: 'Retention policy',
          versions: [
            {
              id: 'ver-in-review',
              configItemId: 'item-1',
              domain: 'retention',
              key: 'retention.default',
              version: 2,
              schemaRef: 'm360.config.retention.v1',
              body: { auditDays: 3650 },
              bodySha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
              provenance: 'm360_suggested',
              sourceCitation: 'M360 default policy',
              effectiveFrom: '2026-07-01',
              effectiveTo: null,
              status: 'in_review',
              createdBy: 'maker-admin',
              submittedBy: 'maker-admin',
              submittedAt: '2026-12-13T10:00:00Z',
              isSynthetic: true,
              rowVersion: 2,
            },
            {
              id: 'ver-draft',
              configItemId: 'item-1',
              domain: 'retention',
              key: 'retention.default',
              version: 3,
              schemaRef: 'm360.config.retention.v1',
              body: { auditDays: 2555 },
              bodySha256: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
              provenance: 'municipal_policy',
              sourceCitation: 'Council Resolution 2026',
              effectiveFrom: '2027-07-01',
              effectiveTo: null,
              status: 'draft',
              createdBy: 'maker-admin',
              submittedBy: null,
              submittedAt: null,
              isSynthetic: true,
              rowVersion: 1,
            },
          ],
        },
      },
    ],
    pageInfo: { hasNextPage: false, endCursor: null },
  },
};

const SAMPLE_SCHEMAS = {
  configurationSchemas: {
    edges: [
      {
        node: {
          schemaRef: 'm360.config.retention.v1',
          domain: 'retention',
          version: 1,
          title: 'Data Retention Policy (v1)',
          description: 'Retention days per dataset class.',
        },
      },
    ],
  },
};

const SAMPLE_DRY_RUN = {
  dryRunConfigurationVersion: {
    configVersionId: 'ver-in-review',
    valid: true,
    schemaIssues: [],
    overlappingApprovedVersionIds: [],
    comparedToVersionId: 'ver-1',
    comparedToVersionNumber: 1,
    hasChanges: true,
    addedCount: 0,
    removedCount: 0,
    changedCount: 1,
    changes: [{ path: 'auditDays', kind: 'changed', before: 2555, after: 3650 }],
    warnings: [
      'Value carries provenance m360_suggested — confirm against municipal council policy before approval.',
    ],
  },
};

describe('ConfigurationPanel (E5-5)', () => {
  it('displays items with provenance labels, renders dry-run diff, and locks Approve/Reject for the maker (CFG-3)', async () => {
    const mockFetch = ((_url: string, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? init.body : '';
      if (body.includes('ControlTowerConfigSchemas'))
        return Promise.resolve(mockResponse({ data: SAMPLE_SCHEMAS }));
      if (body.includes('ControlTowerConfigDryRun'))
        return Promise.resolve(mockResponse({ data: SAMPLE_DRY_RUN }));
      return Promise.resolve(mockResponse({ data: SAMPLE_ITEMS }));
    }) as unknown as typeof fetch;

    render(
      <ConfigurationPanel
        apiUrl="http://127.0.0.1:36400/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        currentSubject="maker-admin"
        roles={['tenant_admin']}
        fetchImpl={mockFetch}
      />,
    );

    await waitFor(() => {
      expect(screen.getAllByText('retention/retention.default').length).toBeGreaterThanOrEqual(1);
    });
    expect(screen.getByText('M360 suggested (not regulation)')).toBeInTheDocument();

    const inspectButtons = screen.getAllByRole('button', { name: /Inspect \/ Diff/i });
    fireEvent.click(inspectButtons[0]!);

    await waitFor(() => {
      expect(screen.getByText(/\[changed\] auditDays/i)).toBeInTheDocument();
      expect(screen.getByText(/Maker-checker policy \(CFG-3\)/i)).toBeInTheDocument();
    });

    expect(screen.getByRole('button', { name: /^Approve$/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /^Reject$/i })).toBeDisabled();
  });

  it('allows an independent checker to approve an in_review version and submits drafts cleanly', async () => {
    const mutationsSent: string[] = [];
    const mockFetch = ((_url: string, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? init.body : '';
      if (body.includes('ControlTowerConfigSchemas'))
        return Promise.resolve(mockResponse({ data: SAMPLE_SCHEMAS }));
      if (body.includes('ControlTowerConfigDryRun'))
        return Promise.resolve(mockResponse({ data: SAMPLE_DRY_RUN }));
      if (body.includes('ControlTowerDecideConfigVersion')) {
        mutationsSent.push(body);
        return Promise.resolve(
          mockResponse({
            data: {
              decideConfigVersion: {
                id: 'ver-in-review',
                status: 'approved',
                rowVersion: 3,
                approvals: [],
              },
            },
          }),
        );
      }
      if (body.includes('ControlTowerSubmitConfigVersion')) {
        mutationsSent.push(body);
        return Promise.resolve(
          mockResponse({
            data: {
              submitConfigVersion: {
                id: 'ver-draft',
                status: 'in_review',
                rowVersion: 2,
                submittedBy: 'checker-admin',
              },
            },
          }),
        );
      }
      return Promise.resolve(mockResponse({ data: SAMPLE_ITEMS }));
    }) as unknown as typeof fetch;

    render(
      <ConfigurationPanel
        apiUrl="http://127.0.0.1:36400/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        currentSubject="checker-admin"
        roles={['tenant_admin']}
        fetchImpl={mockFetch}
      />,
    );

    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: /Inspect \/ Diff/i }).length).toBe(2);
    });

    // Submit the draft version
    fireEvent.click(screen.getByRole('button', { name: /^Submit$/i }));
    await waitFor(() => {
      expect(mutationsSent.some((m) => m.includes('ControlTowerSubmitConfigVersion'))).toBe(true);
    });

    // Inspect and approve the in_review version as independent checker
    const inspectButtons = screen.getAllByRole('button', { name: /Inspect \/ Diff/i });
    fireEvent.click(inspectButtons[0]!);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Approve$/i })).not.toBeDisabled();
    });

    fireEvent.change(screen.getByLabelText(/Approval or rejection reason/i), {
      target: { value: 'Verified against council resolution' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Approve$/i }));

    await waitFor(() => {
      expect(mutationsSent.some((m) => m.includes('ControlTowerDecideConfigVersion'))).toBe(true);
    });
  });
});
