import { IctProcurementCategory, ProcurementProcessStatus } from '@m360/database';

import {
  classifyIctProcurement,
  matchMunicipalityFromBuyer,
  OcdsProcurementClient,
  parseOcdsRelease,
} from './ocds-procurement.client';

describe('OcdsProcurementClient & OCDS 1.1 parser (Phase 2 Sprint 4)', () => {
  const munis = [
    { demarcationCode: 'JHB', name: 'City of Johannesburg' },
    { demarcationCode: 'CPT', name: 'Cape Town' },
    { demarcationCode: 'ETH', name: 'eThekwini' },
    { demarcationCode: 'NMA', name: 'Nelson Mandela Bay' },
  ];

  it('classifies ICT procurement categories accurately and leaves civil works non-ICT', () => {
    expect(classifyIctProcurement('Municipal ERP and mSCOA Upgrade')).toEqual({
      isIctRelated: true,
      ictCategory: IctProcurementCategory.erp,
    });
    expect(classifyIctProcurement('24/7 Managed Cybersecurity SOC and SIEM')).toEqual({
      isIctRelated: true,
      ictCategory: IctProcurementCategory.cybersecurity,
    });
    expect(classifyIctProcurement('Enterprise GIS Spatial Asset Register')).toEqual({
      isIctRelated: true,
      ictCategory: IctProcurementCategory.gis,
    });
    expect(classifyIctProcurement('Bulk Water Pipeline Valve Replacement Works')).toEqual({
      isIctRelated: false,
      ictCategory: null,
    });
  });

  it('matches buyers to SA municipal demarcation codes and preserves NULL for undisclosed values/expiry dates', () => {
    expect(matchMunicipalityFromBuyer('City of Johannesburg Metropolitan Municipality', munis)).toBe('JHB');
    expect(matchMunicipalityFromBuyer('eThekwini Municipality', munis)).toBe('ETH');
    expect(matchMunicipalityFromBuyer('National Department of Transport', munis)).toBeNull();

    // Release with undisclosed tender value, undisclosed award value, and no contract expiry
    const mapped = parseOcdsRelease(
      {
        ocid: 'ocds-9t57fa-test-undisclosed',
        date: '2026-12-01T08:00:00Z',
        buyer: { id: 'ZA-ETH', name: 'eThekwini Municipality' },
        tender: {
          id: 'ETH-001',
          title: 'Managed Cybersecurity Operations Centre (SOC)',
          status: 'complete',
          procurementMethod: 'open',
          mainProcurementCategory: 'services',
        },
        awards: [
          {
            id: 'awd-1',
            status: 'active',
            suppliers: [{ name: 'Acme Security (Pty) Ltd', identifier: { scheme: 'ZA-CSD', id: 'MAAA123' } }],
          },
        ],
      },
      {
        sourceUrl: 'https://ocds-api.etenders.gov.za/api/OCDSReleases',
        municipalities: munis,
      },
    );

    expect(mapped).not.toBeNull();
    expect(mapped!.demarcationCode).toBe('ETH');
    expect(mapped!.status).toBe(ProcurementProcessStatus.complete);
    expect(mapped!.isIctRelated).toBe(true);
    expect(mapped!.ictCategory).toBe(IctProcurementCategory.cybersecurity);
    expect(mapped!.tenders[0]?.valueAmount).toBeNull();
    expect(mapped!.tenders[0]?.submissionDeadline).toBeNull();
    expect(mapped!.awards[0]?.valueAmount).toBeNull();
    expect(mapped!.coverageLimitationNote).toMatch(/never inferred/i);
  });

  it('enforces SSRF destination allowlist before calling OCDS API and fetches releases cleanly', async () => {
    const ssrfClient = new OcdsProcurementClient({
      baseUrl: 'https://169.254.169.254/latest',
      allowedHosts: ['ocds-api.etenders.gov.za'],
      maxRetries: 1,
    });
    await expect(
      ssrfClient.fetchReleasesPage({
        pageNumber: 1,
        pageSize: 10,
        dateFrom: '2026-11-01',
        dateTo: '2026-12-01',
      }),
    ).rejects.toThrow(/SSRF|not in approved|private/i);

    const mockFetch = (() =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ version: '1.1', releases: [{ ocid: 'ocds-9t57fa-1' }] }),
      })) as unknown as typeof fetch;

    const okClient = new OcdsProcurementClient({ fetchImpl: mockFetch, maxRetries: 1 });
    const res = await okClient.fetchReleasesPage({
      pageNumber: 1,
      pageSize: 10,
      dateFrom: '2026-11-01',
      dateTo: '2026-12-01',
    });
    expect(res.pkg.releases).toHaveLength(1);
    expect(res.url).toContain('ocds-api.etenders.gov.za/api/OCDSReleases');
  });
});
