import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { IndigentAssessmentPanel } from './IndigentAssessmentPanel';

function mockResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

function buildAssessmentMockFetch(onCompleteVisit?: () => void) {
  return ((_url: string, init?: RequestInit) => {
    const raw = typeof init?.body === 'string' ? init.body : '';
    const parsed = raw ? (JSON.parse(raw) as { query?: string }) : {};
    const query = parsed.query ?? '';

    if (query.includes('IndigentAssessmentSummary')) {
      return Promise.resolve(
        mockResponse({
          data: {
            indigentAssessmentSummary: {
              totalIncomeDeclarations: 8,
              undeclaredIncomeDeclarations: 1,
              verifiedIncomeDeclarations: 4,
              alternativeEvidenceDeclarations: 2,
              totalSocioeconomicAssessments: 6,
              totalEligibilityAssessments: 6,
              meetsCriteriaCount: 2,
              exceedsThresholdReviewCount: 1,
              manualReviewRequiredCount: 2,
              insufficientInformationCount: 1,
              reviewedEligibilityAssessments: 0,
              totalVerificationRequests: 5,
              unavailableVerificationCount: 1,
              totalFieldVerifications: 3,
              completedConfirmedFieldVisits: 2,
              scheduledFieldVisits: 1,
              hasSyntheticData: true,
            },
          },
        }),
      );
    }

    if (query.includes('IndigentIncomeDeclarations')) {
      return Promise.resolve(
        mockResponse({
          data: {
            indigentIncomeDeclarations: [
              {
                id: 'inc-6b',
                applicationId: 'app-6',
                applicationRef: 'APP-NMA-2026-7006',
                householdMemberId: 'mem-6b',
                memberRef: 'MEM-NMA-7006-B',
                memberNameMasked: 'Z**** M****',
                declarationRef: 'INC-NMA-7006-B',
                sourceType: 'undeclared',
                declaredMonthlyAmountZar: null,
                documentId: null,
                documentFilename: null,
                documentVerificationStatus: 'clarification_requested',
                verifiedBy: null,
                verifiedAt: null,
                notes: 'Undeclared co-occupant income',
                recordedBy: 'analyst-1',
                isSynthetic: true,
                version: 1,
                createdAt: '2026-11-12T08:00:00.000Z',
              },
            ],
          },
        }),
      );
    }

    if (query.includes('IndigentSocioeconomicAssessments')) {
      return Promise.resolve(
        mockResponse({
          data: {
            indigentSocioeconomicAssessments: [
              {
                id: 'soc-2',
                applicationId: 'app-2',
                applicationRef: 'APP-NMA-2026-7002',
                householdId: 'hh-2',
                householdRef: 'HH-NMA-7002',
                assessmentRef: 'SOC-APP-NMA-2026-7002',
                declaredHouseholdSize: 4,
                recordedMemberCount: 2,
                totalDeclaredMonthlyIncomeZar: '1200.00',
                undeclaredMemberCount: 0,
                minorCount: 1,
                pensionerCount: 0,
                disabledCount: 0,
                grantRecipientCount: 1,
                workingAgeAdultCount: 1,
                dependencyRatio: '1.0000',
                vulnerabilityBand: 'elevated_vulnerability',
                vulnerabilityFactors: ['account_mode_informal_no_account'],
                dwellingAssessmentJson: { isAccountless: true },
                assessedBy: 'assessor-self',
                assessedAt: '2026-11-12T09:00:00.000Z',
                isSynthetic: true,
                version: 1,
              },
            ],
          },
        }),
      );
    }

    if (query.includes('IndigentEligibilityAssessments')) {
      return Promise.resolve(
        mockResponse({
          data: {
            indigentEligibilityAssessments: [
              {
                id: 'elig-2',
                applicationId: 'app-2',
                applicationRef: 'APP-NMA-2026-7002',
                householdRef: 'HH-NMA-7002',
                policyVersionId: 'ver-1',
                policyCode: 'POL-NMA-IND-2627',
                policyVersionNumber: 1,
                assessmentRef: 'ELIG-APP-NMA-2026-7002',
                policySnapshotSha256: 'a'.repeat(64),
                assessmentSnapshotSha256: 'b'.repeat(64),
                totalAssessedMonthlyIncomeZar: '1200.00',
                policyIncomeThresholdZar: '4500.00',
                propertyMarketValuationZar: null,
                policyPropertyValueThresholdZar: '450000.00',
                hasMissingIncomeData: false,
                hasUnavailableExternalVerification: true,
                criteriaResults: [
                  {
                    criteriaCode: 'INC-COMBINED',
                    category: 'income',
                    name: 'Income Cap',
                    isMandatory: true,
                    status: 'satisfied',
                    detail: 'R 1200.00 <= R 4500.00',
                  },
                ],
                recommendedOutcome: 'manual_review_required',
                summaryReason:
                  'External verification provider unavailable (Scenario #16); automatic rejection prohibited.',
                requiresAuthorisedReview: true,
                indicatorOnly: true,
                assessedBy: 'assessor-self',
                assessedAt: '2026-11-12T09:05:00.000Z',
                reviewedBy: null,
                reviewedAt: null,
                reviewNote: null,
                isSynthetic: true,
                version: 1,
              },
            ],
          },
        }),
      );
    }

    if (query.includes('IndigentVerificationRequests')) {
      return Promise.resolve(
        mockResponse({
          data: {
            indigentVerificationRequests: [
              {
                id: 'vr-2',
                applicationId: 'app-2',
                applicationRef: 'APP-NMA-2026-7002',
                subjectMemberId: 'mem-2',
                requestRef: 'VER-NMA-7002-ID-UNAVAIL',
                providerType: 'identity_simulated',
                subjectRefMasked: 'MEM-NMA-7002-A (S**** D****)',
                authorisationBasis: 'POPIA consent',
                isSimulatedAdapter: true,
                status: 'unavailable',
                requestedBy: 'analyst-1',
                requestedAt: '2026-11-12T08:30:00.000Z',
                completedAt: '2026-11-12T08:30:01.000Z',
                correlationId: 'corr-1',
                isSynthetic: true,
                results: [
                  {
                    id: 'vres-2',
                    verificationRequestId: 'vr-2',
                    outcome: 'provider_unavailable',
                    providerAvailable: false,
                    autoRejectionProhibited: true,
                    summaryMessage:
                      'Simulated identity provider unavailable; application MUST NOT be auto-rejected.',
                    evidencePayloadJson: { httpStatusSimulated: 503 },
                    receivedAt: '2026-11-12T08:30:01.000Z',
                    reviewedBy: null,
                    reviewedAt: null,
                    isSynthetic: true,
                  },
                ],
              },
            ],
          },
        }),
      );
    }

    if (query.includes('IndigentFieldVerifications')) {
      return Promise.resolve(
        mockResponse({
          data: {
            indigentFieldVerifications: [
              {
                id: 'fv-3',
                applicationId: 'app-3',
                applicationRef: 'APP-NMA-2026-7003',
                householdId: 'hh-3',
                householdRef: 'HH-NMA-7003',
                visitRef: 'FV-NMA-2026-7003',
                assignedOfficer: 'field-inspector-ward07',
                scheduledDate: '2026-11-20',
                visitedAt: null,
                wardCode: 'Ward 7',
                status: 'scheduled',
                latitude: null,
                longitude: null,
                residencyConfirmed: null,
                dwellingConfirmed: null,
                householdCompositionConfirmed: null,
                evidenceDocumentIds: [],
                fieldNotes: 'Scheduled backyard shared-meter visit',
                completedBy: null,
                isSynthetic: true,
                version: 1,
              },
            ],
          },
        }),
      );
    }

    if (query.includes('CompleteFieldVerification')) {
      onCompleteVisit?.();
      return Promise.resolve(
        mockResponse({
          data: {
            completeFieldVerification: {
              id: 'fv-3',
              visitRef: 'FV-NMA-2026-7003',
              status: 'completed_confirmed',
              visitedAt: '2026-11-20T10:00:00.000Z',
              residencyConfirmed: true,
              dwellingConfirmed: true,
              householdCompositionConfirmed: true,
              completedBy: 'verifier-1',
              version: 2,
            },
          },
        }),
      );
    }

    return Promise.resolve(mockResponse({ data: {} }));
  }) as unknown as typeof fetch;
}

describe('IndigentAssessmentPanel (Phase 4C Sprint 8)', () => {
  const apps = [{ id: 'app-2', applicationRef: 'APP-NMA-2026-7002', householdRef: 'HH-NMA-7002' }];

  it('renders Scenario #16 non-auto-reject banner and disables SoD self-review in eligibility mode', async () => {
    render(
      <IndigentAssessmentPanel
        apiUrl="http://localhost:4000/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        currentSubject="assessor-self"
        permissions={['indigent:read', 'indigent:manage', 'indigent:verify']}
        roles={['tenant_admin']}
        mode="eligibility"
        applications={apps}
        fetchImpl={buildAssessmentMockFetch()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('ELIG-APP-NMA-2026-7002')).toBeInTheDocument();
    });
    expect(screen.getByText(/External Verification Unavailable \(Scenario #16\)/i)).toBeInTheDocument();
    expect(screen.getByText(/SoD: Assessor cannot self-review/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Record Independent Review/i })).toBeDisabled();
  });

  it('renders simulated verification provider_unavailable + NULL != 0 income declarations in verification mode', async () => {
    render(
      <IndigentAssessmentPanel
        apiUrl="http://localhost:4000/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        currentSubject="verifier-1"
        permissions={['indigent:read', 'indigent:verify']}
        roles={['verifier']}
        mode="verification"
        applications={apps}
        fetchImpl={buildAssessmentMockFetch()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('VER-NMA-7002-ID-UNAVAIL')).toBeInTheDocument();
    });
    expect(screen.getByText('Auto-Rejection Prohibited')).toBeInTheDocument();
    expect(screen.getByText('INC-NMA-7006-B')).toBeInTheDocument();
    expect(screen.getByText('Not Declared (NULL)')).toBeInTheDocument();
  });

  it('allows independent verifier to complete scheduled field visits in field mode', async () => {
    let completed = false;
    render(
      <IndigentAssessmentPanel
        apiUrl="http://localhost:4000/graphql"
        accessToken="tok"
        tenantSlug="demo-a"
        currentSubject="verifier-1"
        permissions={['indigent:read', 'indigent:verify']}
        roles={['verifier']}
        mode="field"
        applications={apps}
        fetchImpl={buildAssessmentMockFetch(() => {
          completed = true;
        })}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('FV-NMA-2026-7003')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Confirm Residency/i }));
    await waitFor(() => {
      expect(completed).toBe(true);
      expect(screen.getByText(/FV-NMA-2026-7003 updated to completed_confirmed/i)).toBeInTheDocument();
    });
  });
});
