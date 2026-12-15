import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { IndigentLifecyclePanel } from './IndigentLifecyclePanel';

function buildFetchMock() {
  return jest.fn((_input: RequestInfo | URL, init?: RequestInit) => {
    const rawBody = typeof init?.body === 'string' ? init.body : '{}';
    const body = JSON.parse(rawBody) as { query?: string; variables?: Record<string, unknown> };
    const q = body.query ?? '';

    const respond = (payload: unknown) =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve(payload),
      } as unknown as Response);

    if (q.includes('IndigentLifecycleSummary')) {
      return respond({
        data: {
          indigentLifecycleSummary: {
            totalBeneficiaries: 3,
            activeBeneficiaries: 3,
            accountlessBeneficiaries: 1,
            totalRegistrations: 3,
            activeRegistrations: 2,
            renewalDueRegistrations: 0,
            expiredRegistrations: 1,
            suspendedRegistrations: 0,
            deregisteredRegistrations: 0,
            reinstatedOnAppealRegistrations: 0,
            totalRenewalApplications: 1,
            pendingRenewalApplications: 1,
            totalReassessments: 2,
            openReassessments: 2,
            totalAppeals: 1,
            openAppeals: 0,
            overturnedAppeals: 0,
            remittedAppeals: 1,
            hasSyntheticData: true,
          },
        },
      });
    }

    if (q.includes('IndigentBeneficiaries')) {
      return respond({
        data: {
          indigentBeneficiaries: {
            edges: [
              {
                cursor: 'c1',
                node: {
                  id: 'ben-1',
                  beneficiaryRef: 'BEN-NMA-7002',
                  householdId: 'hh-2',
                  householdRef: 'HH-NMA-7002',
                  householdMemberId: 'mem-2',
                  primaryNameDisplay: 'N*** M***',
                  isMasked: true,
                  idType: 'sworn_affidavit_no_id',
                  idDisplayMasked: 'AFFIDAVIT ****0002',
                  accountAssociationMode: 'informal_no_account',
                  hasMunicipalAccount: false,
                  municipalAccountRef: null,
                  wardCode: 'Ward 14',
                  status: 'active',
                  registrationCount: 1,
                  registeredBy: 'indigent-approver-1',
                  registeredAt: '2026-07-01T08:00:00.000Z',
                  isSynthetic: true,
                  version: 1,
                },
              },
            ],
            pageInfo: { hasNextPage: false, endCursor: 'c1' },
          },
        },
      });
    }

    if (q.includes('IndigentRegistrations')) {
      return respond({
        data: {
          indigentRegistrations: {
            edges: [
              {
                cursor: 'r1',
                node: {
                  id: 'reg-exp-1',
                  registrationRef: 'REG-NMA-2025-7003-EXP',
                  beneficiaryId: 'ben-3',
                  beneficiaryRef: 'BEN-NMA-7003',
                  beneficiaryNameMasked: 'P*** K***',
                  householdId: 'hh-3',
                  householdRef: 'HH-NMA-7003',
                  wardCode: 'Ward 7',
                  hasMunicipalAccount: true,
                  applicationId: 'app-3',
                  applicationRef: 'APP-NMA-2026-7003',
                  policyVersionId: 'pv-1',
                  policyCode: 'POL-NMA-INDIGENT',
                  policyVersionNumber: 1,
                  policySnapshotSha256: 'a'.repeat(64),
                  eligibilityAssessmentId: null,
                  status: 'expired',
                  derivedExpiryStatus: 'expired',
                  daysUntilExpiry: -168,
                  isRenewalDue: true,
                  effectiveFrom: '2025-07-01',
                  effectiveTo: '2026-06-30',
                  renewalDueDate: '2026-05-01',
                  submittedBy: 'indigent-intake-officer-1',
                  approvedBy: 'indigent-approver-1',
                  approvedAt: '2025-07-01T08:00:00.000Z',
                  approvalNote: 'Scenario #14 expired registration.',
                  decisionSnapshotSha256: 'b'.repeat(64),
                  suspensionReason: null,
                  suspendedBy: null,
                  suspendedAt: null,
                  deregistrationReason: null,
                  deregisteredBy: null,
                  deregisteredAt: null,
                  essentialServicesProtected: true,
                  isSynthetic: true,
                  version: 1,
                },
              },
            ],
            pageInfo: { hasNextPage: false, endCursor: 'r1' },
          },
        },
      });
    }

    if (q.includes('IndigentRenewalApplications')) {
      return respond({
        data: {
          indigentRenewalApplications: [
            {
              id: 'ren-1',
              renewalRef: 'REN-NMA-2026-7003',
              registrationId: 'reg-exp-1',
              registrationRef: 'REG-NMA-2025-7003-EXP',
              beneficiaryId: 'ben-3',
              beneficiaryRef: 'BEN-NMA-7003',
              householdId: 'hh-3',
              householdRef: 'HH-NMA-7003',
              policyVersionId: 'pv-1',
              policyCode: 'POL-NMA-INDIGENT',
              policyVersionNumber: 1,
              channel: 'walk_in',
              declaredGrossMonthlyIncomeZar: '2190.00',
              hasHouseholdChanges: false,
              changeSummary: null,
              supportingDocumentIds: [],
              alternativeEvidenceUsed: false,
              status: 'submitted',
              submittedBy: 'indigent-intake-officer-1',
              submittedAt: '2026-07-05T08:00:00.000Z',
              decidedBy: null,
              decidedAt: null,
              decisionReason: null,
              newEffectiveFrom: null,
              newEffectiveTo: null,
              isSynthetic: true,
              version: 1,
            },
          ],
        },
      });
    }

    if (q.includes('IndigentReassessments')) {
      return respond({
        data: {
          indigentReassessments: [
            {
              id: 'reass-null-1',
              reassessmentRef: 'REASS-NMA-2026-7001-NULL',
              registrationId: 'reg-exp-1',
              registrationRef: 'REG-NMA-2025-7003-EXP',
              householdId: 'hh-1',
              householdRef: 'HH-NMA-7001',
              policyVersionId: 'pv-1',
              policyCode: 'POL-NMA-INDIGENT',
              policyVersionNumber: 1,
              triggerType: 'income_change',
              triggerReason: 'Pending seasonal income verification.',
              reassessedMonthlyIncomeZar: null,
              policyIncomeThresholdZar: '4500.00',
              hasMissingIncomeData: true,
              recommendedAction: 'request_additional_information',
              requiresAuthorisedReview: true,
              status: 'open',
              initiatedBy: 'officer-initiator-1',
              initiatedAt: '2026-07-10T08:00:00.000Z',
              verifiedBy: null,
              verifiedAt: null,
              verificationNote: null,
              isSynthetic: true,
              version: 1,
            },
          ],
        },
      });
    }

    if (q.includes('IndigentAppeals')) {
      return respond({
        data: {
          indigentAppeals: [
            {
              id: 'apl-1',
              appealRef: 'APL-NMA-2026-7005',
              applicationId: 'app-5',
              applicationRef: 'APP-NMA-2026-7005',
              registrationId: null,
              registrationRef: null,
              householdId: 'hh-5',
              householdRef: 'HH-NMA-7005',
              policyVersionId: 'pv-1',
              policyCode: 'POL-NMA-INDIGENT',
              policyVersionNumber: 1,
              appealGrounds: 'Documented retrenchment reduced monthly household income below threshold.',
              supportingDocumentIds: [],
              declineDecisionRef: 'INCOME_ABOVE_POLICY_THRESHOLD',
              originalDecisionBy: 'indigent-approver-1',
              appealWindowDeadline: '2026-08-14',
              isWithinWindow: true,
              lateSubmissionJustification: null,
              status: 'remitted_for_reassessment',
              lodgedBy: 'indigent-intake-officer-2',
              lodgedAt: '2026-07-25T08:00:00.000Z',
              isSynthetic: true,
              version: 2,
              decisions: [
                {
                  id: 'dec-1',
                  decisionRef: 'APLDEC-NMA-2026-7005-R1',
                  appealId: 'apl-1',
                  decisionRound: 1,
                  outcome: 'remitted_for_reassessment',
                  decisionRationale: 'Independent chair remitted application for reassessment.',
                  policyVersionSnapshotSha256: 'a'.repeat(64),
                  decisionSnapshotSha256: 'c'.repeat(64),
                  originalDecisionBy: 'indigent-approver-1',
                  lodgedBy: 'indigent-intake-officer-2',
                  decidedBy: 'indigent-appeals-chair-1',
                  decidedAt: '2026-07-29T10:00:00.000Z',
                  resultingRegistrationId: null,
                  isSynthetic: true,
                },
              ],
            },
          ],
        },
      });
    }

    if (q.includes('DecideIndigentAppeal')) {
      return respond({
        data: {
          decideIndigentAppeal: {
            id: 'apl-1',
            appealRef: 'APL-NMA-2026-7005',
            status: 'overturned',
            registrationId: 'reg-apl-1',
            version: 3,
            decisions: [],
          },
        },
      });
    }

    return respond({ data: {} });
  });
}

describe('IndigentLifecyclePanel (Phase 4C — Sprint 9)', () => {
  it('renders POPIA-masked accountless beneficiary, C4 non-disconnection badge, and SoD self-decision guard', async () => {
    const fetchMock = buildFetchMock();
    render(
      <IndigentLifecyclePanel
        apiUrl="http://localhost:4000"
        accessToken="tok"
        tenantSlug="demo-a"
        currentSubject="intake-creator-1"
        permissions={['indigent:read', 'indigent:approve', 'indigent:unmask']}
        roles={['tenant_admin']}
        mode="beneficiaries"
        applications={[
          {
            id: 'app-1',
            applicationRef: 'APP-NMA-2026-7001',
            householdRef: 'HH-NMA-7001',
            status: 'pending_review',
            createdBy: 'intake-creator-1',
          },
        ]}
        fetchImpl={fetchMock as unknown as typeof fetch}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('BEN-NMA-7002')).toBeInTheDocument();
    });
    expect(screen.getByText('Accountless / Informal')).toBeInTheDocument();
    expect(screen.getByText('Essential Services Protected')).toBeInTheDocument();
    expect(screen.getByText(/SoD Guard: You captured this application/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Record Authorised Decision/i })).toBeDisabled();
  });

  it('renders Scenario #14 expired registration banner, NULL != 0 reassessment, and SoD verification block', async () => {
    const fetchMock = buildFetchMock();
    render(
      <IndigentLifecyclePanel
        apiUrl="http://localhost:4000"
        accessToken="tok"
        tenantSlug="demo-a"
        currentSubject="officer-initiator-1"
        permissions={['indigent:read', 'indigent:verify', 'indigent:manage']}
        roles={['verifier']}
        mode="renewals"
        applications={[]}
        fetchImpl={fetchMock as unknown as typeof fetch}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/Scenario #14 — Expired \/ Renewal-Due Registrations/)).toBeInTheDocument();
    });
    expect(screen.getByText('REASS-NMA-2026-7001-NULL')).toBeInTheDocument();
    expect(screen.getByText('Not Declared (NULL)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Verify & Retain/i })).toBeDisabled();
  });

  it('enforces dual-SoD on Scenario #15 appeals and allows independent appeals officer determination', async () => {
    const fetchMock = buildFetchMock();

    // 1. Original decision maker is blocked by dual SoD
    const { unmount } = render(
      <IndigentLifecyclePanel
        apiUrl="http://localhost:4000"
        accessToken="tok"
        tenantSlug="demo-a"
        currentSubject="indigent-approver-1"
        permissions={['indigent:read', 'indigent:approve']}
        roles={['tenant_admin']}
        mode="appeals"
        applications={[]}
        fetchImpl={fetchMock as unknown as typeof fetch}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('APL-NMA-2026-7005')).toBeInTheDocument();
    });
    expect(screen.getByText(/Dual SoD Blocked \(indigent-approver-1\)/)).toBeInTheDocument();
    unmount();

    // 2. Independent appeals officer can overturn & reinstate
    render(
      <IndigentLifecyclePanel
        apiUrl="http://localhost:4000"
        accessToken="tok"
        tenantSlug="demo-a"
        currentSubject="independent-appeals-chair-2"
        permissions={['indigent:read', 'indigent:approve']}
        roles={['tenant_admin']}
        mode="appeals"
        applications={[]}
        fetchImpl={fetchMock as unknown as typeof fetch}
      />,
    );

    const overturnBtn = await screen.findByRole('button', { name: /Overturn & Reinstate/i });
    expect(overturnBtn).toBeEnabled();
    fireEvent.click(overturnBtn);
    await waitFor(() => {
      expect(screen.getByText(/Appeal APL-NMA-2026-7005 decided \(overturned\)/)).toBeInTheDocument();
    });
  });
});
