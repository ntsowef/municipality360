import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { IndigentWorkspacePanel } from './IndigentWorkspacePanel';

function mockResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

function buildMockFetch(overrides?: {
  onSubmitApplication?: (vars: Record<string, unknown>) => void;
  onUnmaskQuery?: (includeUnmasked: boolean) => void;
}) {
  return ((_url: string, init?: RequestInit) => {
    const raw = typeof init?.body === 'string' ? init.body : '';
    const parsed = raw ? (JSON.parse(raw) as { query?: string; variables?: Record<string, unknown> }) : {};
    const query = parsed.query ?? '';
    const variables = parsed.variables ?? {};

    if (query.includes('IndigentOverview')) {
      return Promise.resolve(
        mockResponse({
          data: {
            indigentOverview: {
              totalPolicies: 2,
              approvedPolicyVersions: 2,
              draftPolicyVersions: 1,
              inReviewPolicyVersions: 1,
              totalHouseholds: 6,
              accountlessHouseholds: 3,
              childHeadedHouseholds: 1,
              pensionerHeadedHouseholds: 1,
              disabledHeadedHouseholds: 1,
              totalHouseholdMembers: 12,
              totalApplications: 6,
              draftApplications: 1,
              submittedApplications: 3,
              documentVerificationApplications: 1,
              additionalInfoRequestedApplications: 1,
              accountlessApplications: 3,
              alternativeEvidenceApplications: 3,
              usesDemonstrationPolicies: true,
              hasSyntheticData: true,
            },
          },
        }),
      );
    }

    if (query.includes('IndigentPolicies')) {
      return Promise.resolve(
        mockResponse({
          data: {
            indigentPolicies: [
              {
                id: 'pol-1',
                code: 'POL-NMA-IND-2627',
                name: 'Metro Full Indigent Support Policy (Demo)',
                deploymentMode: 'full_management',
                description: 'Full indigent registration policy.',
                isActive: true,
                isSynthetic: true,
                version: 1,
                createdBy: 'seed',
                createdAt: '2026-07-01T00:00:00.000Z',
                versions: [
                  {
                    id: 'ver-1',
                    indigentPolicyId: 'pol-1',
                    policyCode: 'POL-NMA-IND-2627',
                    policyName: 'Metro Full Indigent Support Policy (Demo)',
                    deploymentMode: 'full_management',
                    versionNumber: 1,
                    title: 'FY2026/27 Approved Policy',
                    status: 'approved',
                    effectiveFrom: '2026-07-01',
                    effectiveTo: '2027-07-01',
                    incomeThresholdZar: '4500.00',
                    propertyValueThresholdZar: '450000.00',
                    registrationValidityMonths: 12,
                    renewalNoticeDays: 60,
                    appealWindowDays: 30,
                    allowAccountlessHouseholds: true,
                    allowAlternativeEvidence: true,
                    requiredDocumentTypes: ['sa_id'],
                    alternativeEvidenceTypes: ['sworn_affidavit'],
                    councilResolutionRef: null,
                    isDemonstrationPolicy: true,
                    policySnapshotSha256: 'a'.repeat(64),
                    approvalNotes: null,
                    createdBy: 'seed',
                    submittedBy: 'maker-1',
                    submittedAt: '2026-06-01T00:00:00.000Z',
                    approvedBy: 'approver-2',
                    approvedAt: '2026-06-15T00:00:00.000Z',
                    applicationCount: 6,
                    rowVersion: 1,
                    isSynthetic: true,
                    criteria: [
                      {
                        id: 'crit-1',
                        policyVersionId: 'ver-1',
                        criteriaCode: 'INC-COMBINED',
                        category: 'income',
                        name: 'Combined Household Gross Monthly Income Threshold',
                        description: null,
                        ruleDefinitionJson: { maxMonthlyIncomeZar: '4500.00' },
                        isMandatory: true,
                        allowAlternativeEvidence: true,
                        displayOrder: 1,
                        isSynthetic: true,
                      },
                    ],
                  },
                  {
                    id: 'ver-2',
                    indigentPolicyId: 'pol-1',
                    policyCode: 'POL-NMA-IND-2627',
                    policyName: 'Metro Full Indigent Support Policy (Demo)',
                    deploymentMode: 'full_management',
                    versionNumber: 2,
                    title: 'FY2027/28 Pending Review Revision',
                    status: 'in_review',
                    effectiveFrom: '2027-07-01',
                    effectiveTo: '2028-07-01',
                    incomeThresholdZar: '4850.00',
                    propertyValueThresholdZar: '500000.00',
                    registrationValidityMonths: 12,
                    renewalNoticeDays: 60,
                    appealWindowDays: 30,
                    allowAccountlessHouseholds: true,
                    allowAlternativeEvidence: true,
                    requiredDocumentTypes: ['sa_id'],
                    alternativeEvidenceTypes: ['sworn_affidavit'],
                    councilResolutionRef: null,
                    isDemonstrationPolicy: true,
                    policySnapshotSha256: 'b'.repeat(64),
                    approvalNotes: null,
                    createdBy: 'admin-self',
                    submittedBy: 'admin-self',
                    submittedAt: '2026-11-01T00:00:00.000Z',
                    approvedBy: null,
                    approvedAt: null,
                    applicationCount: 0,
                    rowVersion: 2,
                    isSynthetic: true,
                    criteria: [],
                  },
                ],
              },
            ],
          },
        }),
      );
    }

    if (query.includes('IndigentHouseholds')) {
      const unmasked = Boolean(variables['includeUnmasked']);
      overrides?.onUnmaskQuery?.(unmasked);
      return Promise.resolve(
        mockResponse({
          data: {
            indigentHouseholds: {
              edges: [
                {
                  cursor: 'cur-1',
                  node: {
                    id: 'hh-2',
                    householdRef: 'HH-NMA-7002',
                    primaryAddressDisplay: unmasked
                      ? 'Site 148 Zone 3 Informal Settlement, Kwazakhele'
                      : '[Restricted Address — Ward 14 · Kwazakhele]',
                    isMasked: !unmasked,
                    suburb: 'Kwazakhele',
                    wardCode: 'Ward 14',
                    geoAreaId: null,
                    propertyReferenceId: null,
                    customerAccountId: null,
                    accountAssociationMode: 'informal_no_account',
                    dwellingType: 'informal_settlement',
                    isChildHeaded: false,
                    isPensionerHeaded: false,
                    isDisabledHeaded: false,
                    declaredHouseholdSize: 4,
                    recordedMemberCount: 2,
                    declaredGrossMonthlyIncomeZar: '1200.00',
                    hasUndeclaredMemberIncome: true,
                    status: 'active',
                    applicationCount: 1,
                    isSynthetic: true,
                    version: 1,
                    members: [
                      {
                        id: 'mem-1',
                        householdId: 'hh-2',
                        memberRef: 'MEM-NMA-7002-A',
                        relationshipToHead: 'head',
                        fullNameDisplay: unmasked ? 'SYNTH Sipho Dlamini' : 'S**** D****',
                        isMasked: !unmasked,
                        idType: 'sworn_affidavit_no_id',
                        idDisplay: 'AFFIDAVIT (No SA ID)',
                        birthYear: 1984,
                        isMinor: false,
                        isPensioner: false,
                        isDisabled: false,
                        isPrimaryApplicant: true,
                        employmentStatus: 'employed_informal',
                        declaredMonthlyIncomeZar: '1200.00',
                        receivesSocialGrant: true,
                        isSynthetic: true,
                        version: 1,
                      },
                      {
                        id: 'mem-2',
                        householdId: 'hh-2',
                        memberRef: 'MEM-NMA-7002-B',
                        relationshipToHead: 'other_occupant',
                        fullNameDisplay: unmasked ? 'SYNTH Zanele Mokoena' : 'Z**** M****',
                        isMasked: !unmasked,
                        idType: 'sa_id',
                        idDisplay: 'SA_ID ****0812',
                        birthYear: 1990,
                        isMinor: false,
                        isPensioner: false,
                        isDisabled: false,
                        isPrimaryApplicant: false,
                        employmentStatus: 'unknown',
                        declaredMonthlyIncomeZar: null,
                        receivesSocialGrant: false,
                        isSynthetic: true,
                        version: 1,
                      },
                    ],
                  },
                },
              ],
              pageInfo: { hasNextPage: false, endCursor: 'cur-1' },
            },
          },
        }),
      );
    }

    if (query.includes('IndigentApplications')) {
      return Promise.resolve(
        mockResponse({
          data: {
            indigentApplications: {
              edges: [
                {
                  cursor: 'app-cur-1',
                  node: {
                    id: 'app-5',
                    applicationRef: 'APP-NMA-2026-7005',
                    householdId: 'hh-2',
                    householdRef: 'HH-NMA-7002',
                    householdWardCode: 'Ward 14',
                    accountAssociationMode: 'informal_no_account',
                    policyVersionId: 'ver-1',
                    policyCode: 'POL-NMA-IND-2627',
                    policyVersionNumber: 1,
                    policyVersionTitle: 'FY2026/27 Approved Policy',
                    applicantMemberId: 'mem-1',
                    applicantNameDisplay: 'S**** D****',
                    isMasked: true,
                    channel: 'assisted_ward_office',
                    assistedByOfficer: 'ward-officer-14',
                    hasMunicipalAccount: false,
                    municipalAccountRef: null,
                    declaredGrossMonthlyIncomeZar: '1200.00',
                    hasUndeclaredMemberIncome: true,
                    status: 'draft',
                    submittedAt: null,
                    incompleteReason: null,
                    additionalInfoRequestedNote: 'Awaiting co-occupant income affidavit.',
                    supportingDocumentIds: [],
                    alternativeEvidenceUsed: true,
                    alternativeEvidenceNote: 'Sworn affidavit + Ward 14 confirmation',
                    policySnapshotJson: { policyCode: 'POL-NMA-IND-2627' },
                    createdBy: 'analyst-1',
                    isSynthetic: true,
                    version: 1,
                    createdAt: '2026-11-10T08:00:00.000Z',
                  },
                },
              ],
              pageInfo: { hasNextPage: false, endCursor: 'app-cur-1' },
            },
          },
        }),
      );
    }

    if (query.includes('SubmitIndigentApplication')) {
      overrides?.onSubmitApplication?.(variables);
      return Promise.resolve(
        mockResponse({
          data: {
            submitIndigentApplication: {
              id: 'app-5',
              applicationRef: 'APP-NMA-2026-7005',
              status: 'submitted',
              submittedAt: '2026-11-15T10:00:00.000Z',
              version: 2,
            },
          },
        }),
      );
    }

    return Promise.resolve(mockResponse({ data: {} }));
  }) as unknown as typeof fetch;
}

describe('IndigentWorkspacePanel (Phase 4C Sprint 7)', () => {
  it('renders KPIs, C9 demonstration warning, POPIA masking, SoD approval guard, accountless households, and NULL != 0 notice', async () => {
    const unmaskCalls: boolean[] = [];
    const submittedVars: Record<string, unknown>[] = [];
    const mockFetch = buildMockFetch({
      onUnmaskQuery: (flag) => {
        unmaskCalls.push(flag);
      },
      onSubmitApplication: (vars) => {
        submittedVars.push(vars);
      },
    });

    render(
      <IndigentWorkspacePanel
        apiUrl="http://localhost:4000/graphql"
        accessToken="tok-admin"
        tenantSlug="demo-a"
        currentSubject="admin-self"
        permissions={['indigent:read', 'indigent:manage', 'indigent:approve', 'indigent:unmask']}
        roles={['tenant_admin']}
        fetchImpl={mockFetch}
      />,
    );

    // Overview sub-tab renders KPIs & C9 notice
    await waitFor(() => {
      expect(screen.getByText(/C9 Demonstration Policy Notice/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/3 without direct municipal account/i)).toBeInTheDocument();
    expect(screen.getByText(/POPIA & Human-in-the-Loop Safeguards/i)).toBeInTheDocument();

    // Switch to Policy Management tab: verify SoD guard disables self-approval
    fireEvent.click(screen.getByRole('tab', { name: /Policy Management/i }));
    await waitFor(() => {
      expect(screen.getByText('POL-NMA-IND-2627')).toBeInTheDocument();
    });
    expect(screen.getByText(/SoD: Independent approver required \(submitted by you\)/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Approve Policy Version/i })).toBeDisabled();

    // Switch to Households tab: POPIA masked by default, accountless badge, NULL != 0 member income
    fireEvent.click(screen.getByRole('tab', { name: /Households/i }));
    await waitFor(() => {
      expect(screen.getByText('HH-NMA-7002')).toBeInTheDocument();
    });
    expect(screen.getByText(/\[Restricted Address — Ward 14 · Kwazakhele\]/i)).toBeInTheDocument();
    expect(screen.getAllByText('No Individual Account (Informal)').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/Undeclared Member Income \(NULL ≠ 0\)/i)).toBeInTheDocument();

    // Expand members and verify masked name + Not Declared (NULL)
    fireEvent.click(screen.getByRole('button', { name: /Members \(2\)/i }));
    await waitFor(() => {
      expect(screen.getByText('S**** D****')).toBeInTheDocument();
    });
    expect(screen.getByText('Not Declared (NULL)')).toBeInTheDocument();

    // Toggle audited Reveal Unmasked PII (available to tenant_admin with indigent:unmask)
    fireEvent.click(screen.getByRole('button', { name: /Reveal Unmasked PII/i }));
    await waitFor(() => {
      expect(screen.getByText(/Audited Unmasked PII View Active/i)).toBeInTheDocument();
      expect(screen.getByText('SYNTH Sipho Dlamini')).toBeInTheDocument();
    });
    expect(unmaskCalls).toContain(true);

    // Switch to Applications tab: verify accountless + alternative evidence + submit draft
    fireEvent.click(screen.getByRole('tab', { name: /Applications/i }));
    await waitFor(() => {
      expect(screen.getByText('APP-NMA-2026-7005')).toBeInTheDocument();
    });
    expect(screen.getByText('No Municipal Account')).toBeInTheDocument();
    expect(screen.getByText('Alternative Evidence')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Submit Application/i }));
    await waitFor(() => {
      expect(submittedVars).toHaveLength(1);
      expect(screen.getByText(/APP-NMA-2026-7005 submitted for verification/i)).toBeInTheDocument();
    });
  });

  it('hides Reveal Unmasked PII and policy management controls for analyst without indigent:unmask or indigent:manage', async () => {
    const mockFetch = buildMockFetch();

    render(
      <IndigentWorkspacePanel
        apiUrl="http://localhost:4000/graphql"
        accessToken="tok-analyst"
        tenantSlug="demo-a"
        currentSubject="analyst-1"
        permissions={['indigent:read']}
        roles={['analyst']}
        fetchImpl={mockFetch}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/Configured Policies/i)).toBeInTheDocument();
    });

    // Analyst cannot sync synthetic baseline or create policy versions
    expect(screen.queryByRole('button', { name: /Sync Synthetic Baseline/i })).not.toBeInTheDocument();

    // Analyst cannot reveal unmasked PII
    fireEvent.click(screen.getByRole('tab', { name: /Households/i }));
    await waitFor(() => {
      expect(screen.getByText('HH-NMA-7002')).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /Reveal Unmasked PII/i })).not.toBeInTheDocument();
    // Analyst CAN register households (caseworker intake)
    expect(screen.getByRole('button', { name: /Register Household/i })).toBeInTheDocument();
  });
});
