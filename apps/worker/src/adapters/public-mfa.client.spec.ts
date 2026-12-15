import { createHash } from 'node:crypto';

import { SsrfValidationError, validateApprovedDataSourceUrl } from '@m360/shared-types';

import {
  Md5ChecksumMismatchError,
  MunicipalFinanceApiClient,
  parseMfaLastUpdated,
} from './public-mfa.client';
import {
  normaliseMfaFactsPage,
  normaliseMunicipalitiesCatalogue,
  toSilverDecimal,
} from '../services/mfa-normaliser';

describe('MunicipalFinanceApiClient & MfaNormaliser (E7-1, Q3, Q8, C8)', () => {
  it('hard-blocks the officials cube under POPIA minimisation (AGENTS.md C8)', async () => {
    const client = new MunicipalFinanceApiClient({
      fetchImpl: jest.fn() as unknown as typeof fetch,
    });
    await expect(client.getCubeModel('officials')).rejects.toThrow(/excluded.*officials/i);
    await expect(client.getDimensionMembers('officials', 'item')).rejects.toThrow(/excluded/i);
    await expect(client.aggregate('officials', { aggregates: 'amount.sum' })).rejects.toThrow(/excluded/i);
  });

  it('pages deterministically across multiple pages and retries transient 429/503 responses', async () => {
    let calls = 0;
    const mockFetch = jest.fn((url: string) => {
      calls += 1;
      if (calls === 1) {
        return Promise.resolve({
          ok: false,
          status: 429,
          headers: new Headers({ 'retry-after': '0' }),
        } as unknown as Response);
      }
      if (url.includes('page=1')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              page: 1,
              page_size: 2,
              total_fact_count: 3,
              data: [
                { 'demarcation.code': 'JHB', amount: 10 },
                { 'demarcation.code': 'JHB', amount: 20 },
              ],
            }),
        } as unknown as Response);
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            page: 2,
            page_size: 2,
            total_fact_count: 3,
            data: [{ 'demarcation.code': 'JHB', amount: 30 }],
          }),
      } as unknown as Response);
    }) as unknown as typeof fetch;

    const client = new MunicipalFinanceApiClient({
      baseUrl: 'https://example.invalid/api',
      baseBackoffMs: 1,
      fetchImpl: mockFetch,
    });

    const pages = [];
    for await (const p of client.fetchFactsPages('incexp_v2', {
      financialYearEnd: 2023,
      demarcationCode: 'JHB',
      pageSize: 2,
    })) {
      pages.push(p);
    }

    expect(calls).toBe(3);
    expect(pages).toHaveLength(2);
    expect(pages[0]?.data).toHaveLength(2);
    expect(pages[1]?.data).toHaveLength(1);
    expect(pages[0]?.sourceUrl).toContain('order=');
    expect(pages[0]?.sourceUrl).toContain('demarcation.code');
  });

  it('parses timezone-naive last_updated timestamps assuming Africa/Johannesburg (Q8)', () => {
    expect(parseMfaLastUpdated('2026-12-08T09:52')?.toISOString()).toBe('2026-12-08T07:52:00.000Z');
    expect(parseMfaLastUpdated('2016-12')?.toISOString()).toBe('2016-11-30T22:00:00.000Z');
    expect(parseMfaLastUpdated('')).toBeNull();
  });

  it('preserves nulls in Silver, flags FY<2020 v2 rows as comparative restatements (Q3), and maps area -> population', () => {
    expect(toSilverDecimal(null)).toBeNull();
    expect(toSilverDecimal(125087958025)).toBe('125087958025.00');

    const norm = normaliseMfaFactsPage('incexp_v2', [
      {
        'demarcation.code': 'JHB',
        'financial_year_end.year': 2018,
        'period_length.length': 'year',
        'financial_period.period': 2018,
        'amount_type.code': 'AUDA',
        'item.code': '3100',
        'function.code': '1110',
        'item.return_form_structure': 'line_item',
        amount: null,
      },
      { 'demarcation.code': '', 'financial_year_end.year': 2023 },
    ]);
    expect(norm.quarantinedCount).toBe(1);
    expect(norm.stageRows).toHaveLength(1);
    expect(norm.stageRows[0]?.isComparativeRestatement).toBe(true);
    expect(norm.stageRows[0]?.value).toBeNull();

    const munis = normaliseMunicipalitiesCatalogue(
      [
        {
          'municipality.demarcation_code': 'NMA',
          'municipality.name': 'Nelson Mandela Bay',
          'municipality.long_name': 'Nelson Mandela Bay, Eastern Cape',
          'municipality.category': 'A',
          'municipality.miif_category': 'A',
          'municipality.province_code': 'EC',
          'municipality.province_name': 'Eastern Cape',
          area: 1263051,
        },
      ],
      'https://municipaldata.treasury.gov.za/api/cubes/municipalities/facts',
      new Date('2026-12-13T00:00:00Z'),
      new Set(),
    );
    expect(munis[0]?.population).toBe(1263051);
    expect(munis[0]?.isDisestablished).toBe(false);
  });

  it('enforces SSRF destination allowlists and blocks loopback/private/metadata/HTTP URLs', () => {
    const allowed = ['municipaldata.treasury.gov.za', '*.treasury.gov.za'];
    expect(
      validateApprovedDataSourceUrl('https://municipaldata.treasury.gov.za/api/cubes', {
        allowedHosts: allowed,
      }).hostname,
    ).toBe('municipaldata.treasury.gov.za');

    for (const bad of [
      'http://municipaldata.treasury.gov.za/api/cubes',
      'https://169.254.169.254/latest/meta-data/',
      'https://127.0.0.1/admin',
      'https://10.0.0.5/internal',
      'https://192.168.1.1/router',
      'https://[::1]/secret',
      'https://user:pass@municipaldata.treasury.gov.za/api',
      'https://evil.example.com/api',
    ]) {
      expect(() => validateApprovedDataSourceUrl(bad, { allowedHosts: allowed })).toThrow(
        SsrfValidationError,
      );
    }
  });

  it('discovers financial periods via /aggregate and streams bulk CSV chunks through csv-parse', async () => {
    const csvPayload = [
      'demarcation.code,item.code,item.return_form_structure,financial_year_end.year,period_length.length,financial_period.period,amount_type.code,amount',
      'JHB,6001,line_item,2023,year,2023,AUDA,2931249',
      'JHB,6002,line_item,2023,year,2023,AUDA,',
      'JHB,6003,line_item,2023,year,2023,AUDA,NOT_A_NUMBER',
    ].join('\n');

    const mockFetch = jest.fn((url: string) => {
      if (url.includes('/aggregate')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              cells: [
                {
                  'financial_year_end.year': 2023,
                  'amount_type.code': 'AUDA',
                  'period_length.length': 'year',
                },
                {
                  'financial_year_end.year': 2024,
                  'amount_type.code': 'PAUD',
                  'period_length.length': 'year',
                },
              ],
              summary: {},
              total_cell_count: 2,
            }),
        } as unknown as Response);
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        body: null,
        text: () => Promise.resolve(csvPayload),
      } as unknown as Response);
    }) as unknown as typeof fetch;

    const client = new MunicipalFinanceApiClient({
      baseUrl: 'https://municipaldata.treasury.gov.za/api',
      allowedHosts: ['municipaldata.treasury.gov.za'],
      fetchImpl: mockFetch,
    });

    const periods = await client.discoverFinancialPeriods('repmaint_v2', 'JHB');
    expect(periods).toEqual([
      { financialYearEnd: 2023, amountType: 'AUDA', periodLength: 'year' },
      { financialYearEnd: 2024, amountType: 'PAUD', periodLength: 'year' },
    ]);

    const chunks = [];
    for await (const c of client.streamFactsCsv('repmaint_v2', {
      demarcationCode: 'JHB',
      financialYearEnd: 2023,
      chunkSize: 100,
    })) {
      chunks.push(c);
    }
    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.rows).toHaveLength(3);

    const norm = normaliseMfaFactsPage('repmaint_v2', chunks[0]?.rows ?? [], 'csv1');
    expect(norm.stageRows).toHaveLength(2);
    expect(norm.stageRows[0]?.value).toBe('2931249.00');
    expect(norm.stageRows[1]?.value).toBeNull(); // Missing CSV value preserved as NULL, never 0!
    expect(norm.rejectedRecords).toHaveLength(1);
    expect(norm.rejectedRecords[0]?.reasonCode).toBe('INVALID_DECIMAL_VALUE');
  });

  it('discovers MD5-checksummed bulk download archives, filters to target metros/FYs, and rejects tampered MD5', async () => {
    const csvArchive = [
      'demarcation.code,item.code,item.return_form_structure,financial_year_end.year,period_length.length,financial_period.period,amount_type.code,amount',
      'JHB,6001,line_item,2023,year,2023,AUDA,2931249',
      'WC011,6001,line_item,2023,year,2023,AUDA,999', // Non-metro filtered out
      'JHB,6002,line_item,2018,year,2018,AUDA,555', // Pre-2020 filtered out
    ].join('\n');
    const validMd5 = createHash('md5').update(csvArchive, 'utf8').digest('hex');
    const docsHtml = `<input type="checkbox" class="bulk-file-check" data-url="https://munimoney-media.openup.org.za/media/bulk_downloads/repmaint_v2.csv" data-name="repmaint_v2.csv" data-md5="${validMd5}">`;

    const mockFetch = jest.fn((url: string) => {
      if (url.endsWith('/docs')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          text: () => Promise.resolve(docsHtml),
        } as unknown as Response);
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        body: null,
        text: () => Promise.resolve(csvArchive),
      } as unknown as Response);
    }) as unknown as typeof fetch;

    const client = new MunicipalFinanceApiClient({
      baseUrl: 'https://municipaldata.treasury.gov.za/api',
      allowedHosts: ['municipaldata.treasury.gov.za', 'munimoney-media.openup.org.za'],
      fetchImpl: mockFetch,
    });

    const archives = await client.discoverBulkDownloadArchives();
    expect(archives).toHaveLength(1);
    expect(archives[0]?.md5).toBe(validMd5);

    const matched: Record<string, unknown>[] = [];
    const gen = client.streamBulkCsvArchive(archives[0]!.url, {
      expectedMd5: validMd5,
      demarcationCodes: ['JHB'],
      financialYears: [2023],
      chunkSize: 100,
    });
    let summary: { computedMd5: string; totalScanned: number; totalMatched: number } | undefined;
    for (;;) {
      const next = await gen.next();
      if (next.done) {
        summary = next.value;
        break;
      }
      matched.push(...next.value.rows);
    }
    expect(summary).toEqual({ computedMd5: validMd5, totalScanned: 3, totalMatched: 1 });
    expect(matched).toHaveLength(1);
    expect(matched[0]?.['demarcation.code']).toBe('JHB');

    // Tampered MD5 fails loudly before returning
    const badGen = client.streamBulkCsvArchive(archives[0]!.url, {
      expectedMd5: '0'.repeat(32),
      demarcationCodes: ['JHB'],
      financialYears: [2023],
    });
    await expect(
      (async () => {
        for (;;) {
          const r = await badGen.next();
          if (r.done) return r.value;
        }
      })(),
    ).rejects.toThrow(Md5ChecksumMismatchError);
  });
});
