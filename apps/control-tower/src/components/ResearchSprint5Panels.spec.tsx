import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ResearchKnowledgePanel } from './ResearchKnowledgePanel';
import { ResearchOpportunitiesPanel } from './ResearchOpportunitiesPanel';

function mockResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

describe('Sprint 5 UI: ResearchKnowledgePanel & ResearchOpportunitiesPanel', () => {
  it('renders documents with OCR warning, page-referenced findings (C4), and confirmed vs hypothesis tech landscape', async () => {
    const mockFetch = ((_url: string, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? init.body : '';

      if (body.includes('ResearchDocuments')) {
        return Promise.resolve(
          mockResponse({
            data: {
              researchDocuments: {
                edges: [
                  {
                    cursor: 'c1',
                    node: {
                      id: 'doc-1',
                      title: 'City of Johannesburg IDP 2024/25',
                      demarcationCode: 'JHB',
                      publisher: 'City of Johannesburg',
                      financialYearEnd: 2025,
                      publicationDate: '2024-06-30T00:00:00Z',
                      documentCategory: 'idp',
                      sourceUrl: 'https://www.joburg.org.za/idp-2024.pdf',
                      versionLabel: '1.0',
                      sha256: 'a'.repeat(64),
                      storageKey: 'bronze/public/research-documents/JHB-2025/idp.pdf',
                      mimeType: 'application/pdf',
                      byteSize: '102400',
                      extractionStatus: 'extracted',
                      verificationStatus: 'unverified',
                      extractedPages: [
                        {
                          pageNumber: 12,
                          text: 'Water non-revenue loss reduction programme targets 15% improvement.',
                          needsManualOcrReview: true,
                        },
                      ],
                      extractedPageCount: 1,
                      extractionWarning:
                        'Extracted text must be manually verified against the original source page.',
                      verifiedBy: null,
                      verifiedAt: null,
                      isSynthetic: false,
                      createdAt: '2026-12-14T00:00:00Z',
                      updatedAt: '2026-12-14T00:00:00Z',
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'c1' },
              },
            },
          }),
        );
      }

      if (body.includes('ResearchFindings')) {
        return Promise.resolve(
          mockResponse({
            data: {
              researchFindings: {
                edges: [
                  {
                    cursor: 'f1',
                    node: {
                      id: 'find-1',
                      demarcationCode: 'JHB',
                      financialYearEnd: 2024,
                      title: 'Maintenance Ratio Indicator Below 8% Benchmark',
                      summary: 'Audited repairs and maintenance averaged 4.1% of PPE across FY2022-FY2024.',
                      domain: 'infrastructure_maintenance',
                      severity: 'elevated',
                      verificationStatus: 'unverified',
                      createdBy: 'analyst-1',
                      verifiedBy: null,
                      verifiedAt: null,
                      isSynthetic: false,
                      analyticalIndicatorNotice: 'Indicators for human review only (AGENTS.md C4).',
                      createdAt: '2026-12-14T00:00:00Z',
                      updatedAt: '2026-12-14T00:00:00Z',
                      evidenceReferences: [
                        {
                          id: 'ev-1',
                          findingId: 'find-1',
                          documentId: 'doc-1',
                          procurementProcessId: null,
                          sourceType: 'research_document',
                          sourceTitle: 'City of Johannesburg IDP 2024/25',
                          sourceUrl: 'https://www.joburg.org.za/idp-2024.pdf',
                          pageNumber: 12,
                          excerpt: 'Water non-revenue loss reduction programme.',
                          verificationStatus: 'unverified',
                          verifiedBy: null,
                          verifiedAt: null,
                          createdAt: '2026-12-14T00:00:00Z',
                        },
                      ],
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'f1' },
              },
            },
          }),
        );
      }

      if (body.includes('ResearchTechnologyLandscape')) {
        return Promise.resolve(
          mockResponse({
            data: {
              researchTechnologyLandscape: {
                edges: [
                  {
                    cursor: 't1',
                    node: {
                      id: 'inv-1',
                      demarcationCode: 'CPT',
                      implementationPartner: 'Public Partner Pty Ltd',
                      businessDomain: 'Core ERP & Municipal Billing',
                      contractReference: 'TENDER-301S/2023',
                      procurementProcessId: null,
                      publishedContractValue: '45000000.00',
                      publishedValueCurrency: 'ZAR',
                      publishedStartDate: null,
                      publishedEndDate: null,
                      integrationNotes: 'Documented OData / REST read interfaces.',
                      evidenceSources: [{ title: 'Annual Report 2024' }],
                      verificationStatus: 'confirmed',
                      verificationDate: '2026-12-14T00:00:00Z',
                      verifiedBy: 'platform-admin',
                      isSynthetic: false,
                      updatedAt: '2026-12-14T00:00:00Z',
                      technologySystem: {
                        id: 'sys-1',
                        code: 'sap_erp',
                        productName: 'SAP ERP Central Component',
                        vendorName: 'SAP',
                        category: 'erp',
                        businessDomain: 'Core Finance',
                        integrationCapabilities: 'REST / OData',
                        isSynthetic: false,
                      },
                    },
                  },
                  {
                    cursor: 't2',
                    node: {
                      id: 'inv-2',
                      demarcationCode: 'JHB',
                      implementationPartner: null,
                      businessDomain: 'GIS Asset Mapping',
                      contractReference: null,
                      procurementProcessId: null,
                      publishedContractValue: null,
                      publishedValueCurrency: null,
                      publishedStartDate: null,
                      publishedEndDate: null,
                      integrationNotes: null,
                      evidenceSources: [],
                      verificationStatus: 'research_hypothesis',
                      verificationDate: null,
                      verifiedBy: null,
                      isSynthetic: false,
                      updatedAt: '2026-12-14T00:00:00Z',
                      technologySystem: {
                        id: 'sys-2',
                        code: 'arcgis_ent',
                        productName: 'ArcGIS Enterprise',
                        vendorName: 'Esri',
                        category: 'gis',
                        businessDomain: 'Spatial GIS',
                        integrationCapabilities: 'GeoJSON / WFS',
                        isSynthetic: false,
                      },
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 't2' },
              },
            },
          }),
        );
      }

      return Promise.resolve(mockResponse({ data: {} }));
    }) as unknown as typeof fetch;

    render(
      <ResearchKnowledgePanel
        apiUrl="http://localhost:36400/graphql"
        accessToken="tok"
        tenantSlug="jhb"
        canManagePipeline={true}
        fetchImpl={mockFetch}
      />,
    );

    // 1. Documents + OCR safety warning + expandable extracted pages
    expect(await screen.findByText('City of Johannesburg IDP 2024/25')).toBeInTheDocument();
    expect(screen.getByText(/untrusted data/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /View Extracted Pages/i }));
    expect(await screen.findByText(/Needs Manual OCR Review/i)).toBeInTheDocument();
    expect(screen.getByText(/Page 12/i)).toBeInTheDocument();

    // 2. Findings & page-referenced Evidence + C4 notice
    fireEvent.click(screen.getByRole('tab', { name: /Findings & Evidence/i }));
    expect(await screen.findByText('Maintenance Ratio Indicator Below 8% Benchmark')).toBeInTheDocument();
    expect(screen.getByText(/Analytical Indicators Only/i)).toBeInTheDocument();
    expect(screen.getByText('p. 12')).toBeInTheDocument();

    // 3. Technology Landscape — Confirmed vs Research Hypothesis + Undisclosed value preservation
    fireEvent.click(screen.getByRole('tab', { name: /Technology Landscape/i }));
    expect(await screen.findByText('SAP ERP Central Component')).toBeInTheDocument();
    expect(screen.getByText('ArcGIS Enterprise')).toBeInTheDocument();
    expect(screen.getAllByText(/Confirmed Investment/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/Research Hypothesis \(Unverified\)/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Undisclosed (—)')).toBeInTheDocument();
  });

  it('renders internal Splitz Business Opportunities workspace with confidentiality banner, stage transition, and Go/No-Go assessment', async () => {
    let stage: 'identified' | 'researching' = 'identified';
    let assessmentAdded = false;

    const mockFetch = ((_url: string, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? init.body : '';

      if (body.includes('UpdateBusinessOpportunity')) {
        stage = 'researching';
        return Promise.resolve(
          mockResponse({
            data: {
              updateBusinessOpportunity: {
                id: 'opp-1',
                code: 'OPP-JHB-01',
                stage: 'researching',
                allowedNextStages: ['validated', 'lost', 'archived'],
                commercialFeasibility: 'medium',
                procurementStatus: 'no_active_tender',
                nextAction: 'Prepare brief',
                nextActionDueDate: null,
                updatedAt: '2026-12-14T00:05:00Z',
                activityHistory: [],
              },
            },
          }),
        );
      }

      if (body.includes('RecordOpportunityAssessment')) {
        assessmentAdded = true;
        return Promise.resolve(
          mockResponse({
            data: {
              recordOpportunityAssessment: {
                id: 'asmt-1',
                opportunityId: 'opp-1',
                assessedBy: 'splitz-bd-1',
                assessedAt: '2026-12-14T00:10:00Z',
                commercialScoreNote: 'High alignment with published MTSR reform roadmap',
                riskSummary: 'Requires municipal written read-only authorisation',
                goNoGoRecommendation: 'go',
                recommendedNextSteps: 'Schedule diagnostic workshop',
              },
            },
          }),
        );
      }

      if (body.includes('BusinessOpportunities')) {
        return Promise.resolve(
          mockResponse({
            data: {
              businessOpportunities: {
                edges: [
                  {
                    cursor: 'o1',
                    node: {
                      id: 'opp-1',
                      code: 'OPP-JHB-01',
                      demarcationCode: 'JHB',
                      title: 'Revenue Collection & Billing Reconciliation Assurance',
                      operationalProblem: 'Aged municipal debtors exceed 90 days across service categories.',
                      supportingEvidence: [{ findingId: 'find-1' }],
                      existingTechSummary: 'SAP ERP',
                      proposedIntervention: 'Deploy M360 Revenue read-only diagnostic analytics.',
                      targetProductCode: 'revenue',
                      potentialSponsor: 'CFO Office',
                      estimatedEffort: 'medium',
                      dataAvailability: 'public_only',
                      integrationDependencies: 'Read-only SFTP extracts',
                      commercialFeasibility: 'medium',
                      procurementStatus: 'no_active_tender',
                      stage,
                      allowedNextStages:
                        stage === 'identified'
                          ? ['researching', 'archived']
                          : ['validated', 'lost', 'archived'],
                      ownerSubject: 'splitz-bd-1',
                      nextAction: 'Validate public budget pack',
                      nextActionDueDate: null,
                      isSynthetic: false,
                      confidentialityNotice: 'INTERNAL SPLITZ SMART SOLUTIONS ONLY',
                      createdAt: '2026-12-14T00:00:00Z',
                      updatedAt: '2026-12-14T00:00:00Z',
                      activityHistory: [
                        {
                          at: '2026-12-14T00:00:00Z',
                          actor: 'splitz-bd-1',
                          action: 'opportunity.created',
                          fromStage: null,
                          toStage: 'identified',
                          note: 'Initial discovery',
                        },
                      ],
                      assessments: assessmentAdded
                        ? [
                            {
                              id: 'asmt-1',
                              opportunityId: 'opp-1',
                              assessedBy: 'splitz-bd-1',
                              assessedAt: '2026-12-14T00:10:00Z',
                              commercialScoreNote: 'High alignment with published MTSR reform roadmap',
                              riskSummary: 'Requires municipal written read-only authorisation',
                              goNoGoRecommendation: 'go',
                              recommendedNextSteps: 'Schedule diagnostic workshop',
                            },
                          ]
                        : [],
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: 'o1' },
              },
            },
          }),
        );
      }

      return Promise.resolve(mockResponse({ data: {} }));
    }) as unknown as typeof fetch;

    render(
      <ResearchOpportunitiesPanel
        apiUrl="http://localhost:36400/graphql"
        accessToken="tok"
        tenantSlug="jhb"
        fetchImpl={mockFetch}
      />,
    );

    expect(screen.getByText(/INTERNAL SPLITZ SMART SOLUTIONS COMMERCIAL WORKSPACE/i)).toBeInTheDocument();
    expect(
      await screen.findByText('Revenue Collection & Billing Reconciliation Assurance'),
    ).toBeInTheDocument();

    // Advance stage: identified -> researching
    fireEvent.click(screen.getByRole('button', { name: /^researching$/ }));
    await waitFor(() => {
      expect(screen.getByText(/Opportunity transitioned to researching/i)).toBeInTheDocument();
    });

    // Record Go/No-Go assessment
    fireEvent.click(screen.getByRole('button', { name: /^Assess$/i }));
    fireEvent.change(screen.getByPlaceholderText(/Strong executive fit/i), {
      target: { value: 'High alignment with published MTSR reform roadmap' },
    });
    fireEvent.change(screen.getByPlaceholderText(/Municipal ERP read-only/i), {
      target: { value: 'Requires municipal written read-only authorisation' },
    });
    fireEvent.change(screen.getByPlaceholderText(/Prepare public-data diagnostic/i), {
      target: { value: 'Schedule diagnostic workshop' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save Assessment/i }));

    expect(await screen.findByText('High alignment with published MTSR reform roadmap')).toBeInTheDocument();
  });
});
