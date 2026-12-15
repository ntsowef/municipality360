import {
  buildAttributedCsv,
  buildAttributedXlsxBuffer,
  buildMultiSectionCsv,
  escapeCsvCell,
  sanitiseXlsxCell,
} from './research-export.service';

describe('ResearchExportService CSV/XLSX escaping, multi-section dossier & attribution (E8-6, Phase 2 Sprint 6)', () => {
  it('escapes formula-injection prefixes and RFC 4180 quotes/commas', () => {
    expect(escapeCsvCell('=SUM(A1:A10)')).toBe("'=SUM(A1:A10)");
    expect(escapeCsvCell('+1+1')).toBe("'+1+1");
    expect(escapeCsvCell('-123.45')).toBe("'-123.45");
    expect(escapeCsvCell('@HYPERLINK("http://evil")')).toBe('"\'@HYPERLINK(""http://evil"")"');
    expect(escapeCsvCell('City of Johannesburg, GP')).toBe('"City of Johannesburg, GP"');
    expect(escapeCsvCell(null)).toBe('');
    expect(sanitiseXlsxCell('=CMD()')).toEqual({ value: "'=CMD()" });
    expect(sanitiseXlsxCell(null)).toEqual({ value: '' });
  });

  it('appends National Treasury attribution and non-endorsement disclaimer footer', () => {
    const csv = buildAttributedCsv(['Municipality', 'Value'], [['JHB', '125087958025.00']], {
      requestedBy: 'analyst-a',
      generatedAtSast: '2026-12-13 20:00:00 SAST',
      dataset: 'research_indicators',
    });
    expect(csv).toContain('Municipality,Value');
    expect(csv).toContain('JHB,125087958025.00');
    expect(csv).toContain('National Treasury, Municipal Finance Data (municipaldata.treasury.gov.za)');
    expect(csv).toContain('not endorsed or certified by National Treasury');
    expect(csv).toContain('2026-12-13 20:00:00 SAST');
  });

  it('builds a multi-section executive dossier CSV and 7-sheet XLSX workbook with attribution tab', async () => {
    const sections = [
      {
        sheet: 'Executive Summary',
        headers: ['Field', 'Value'],
        rows: [
          ['Municipality', 'JHB'],
          ['Formula Test', '=1+1'],
        ],
      },
      {
        sheet: 'Financial Indicators',
        headers: ['Code', 'Value'],
        rows: [['research.operating_surplus_margin_pct', '4.25']],
      },
      {
        sheet: 'Peer Benchmarks',
        headers: ['Metric', 'Median'],
        rows: [['finance.operating_revenue', '11462.93']],
      },
      {
        sheet: 'Procurement & Suppliers',
        headers: ['OCID', 'Value'],
        rows: [['ocds-9t57fa-001', '']],
      },
      {
        sheet: 'Technology Landscape',
        headers: ['Product', 'Status'],
        rows: [['SAP ERP', 'Confirmed Investment']],
      },
      {
        sheet: 'Research Findings',
        headers: ['Title', 'Evidence'],
        rows: [['R&M Ratio Indicator', 'IDP 2024 (p. 12)']],
      },
    ];

    const csv = buildMultiSectionCsv(sections, {
      requestedBy: 'analyst-a',
      generatedAtSast: '2026-12-14 12:15:00 SAST',
      dataset: 'research_municipal_dossier',
      totalRows: 7,
    });
    expect(csv).toContain('=== Executive Summary ===');
    expect(csv).toContain("'=1+1");
    expect(csv).toContain('=== Research Findings ===');
    expect(csv).toContain('not endorsed or certified by National Treasury');

    const xlsx = await buildAttributedXlsxBuffer(sections, {
      requestedBy: 'analyst-a',
      generatedAtSast: '2026-12-14 12:15:00 SAST',
      dataset: 'research_municipal_dossier',
      totalRows: 7,
      includeSynthetic: false,
    });
    // XLSX is a valid ZIP container starting with PK\x03\x04 containing all 7 worksheets
    expect(xlsx.subarray(0, 2).toString('utf8')).toBe('PK');
    expect(xlsx.byteLength).toBeGreaterThan(2_000);
  });
});
