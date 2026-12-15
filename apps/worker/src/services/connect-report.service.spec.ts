import { CONNECT_OPERATIONAL_ATTRIBUTION } from './connect-report.service';
import { buildAttributedXlsxBuffer, buildMultiSectionCsv } from './research-export.service';

describe('ConnectReportService (Phase 3 Sprint 6 Operational Assurance Reports)', () => {
  it('produces OWASP-escaped multi-section CSV and 6-sheet Executive XLSX workbook with Connect governance attribution', async () => {
    const sections = [
      {
        sheet: 'Executive KPIs',
        headers: ['Metric', 'Value', 'Definition / Governance Note'],
        rows: [
          ['Registered Source Systems', 4, 'Authoritative municipal registry'],
          ['Reconciliation Rate (%)', '96.25', 'matched / evaluated'],
          ['Formula Injection Guard', '=CMD|"/C calc"!A0', 'Must be OWASP escaped'],
        ],
      },
      {
        sheet: 'Calculation Methodology',
        headers: ['Metric Code', 'Label', 'Formula', 'Source Tables', 'Caveat'],
        rows: [
          [
            'connect.reconciliation_rate_pct',
            'Reconciliation Rate (%)',
            'matched / evaluated * 100',
            'reconciliation_result',
            'Excludes pending_sync',
          ],
        ],
      },
      {
        sheet: 'Connector Health',
        headers: ['Connector Code', 'Health Status', 'Data Origin'],
        rows: [['crm-rest-sim', 'healthy', 'SYNTHETIC']],
      },
      {
        sheet: 'Exceptions Summary',
        headers: ['Exception Ref', 'Severity', 'Status'],
        rows: [['EXC-2026-0001', 'high', 'detected']],
      },
      {
        sheet: 'SLA & Escalations',
        headers: ['SLA Clock ID', 'Category', 'Status'],
        rows: [['clk-1', 'exception_resolution', 'breached']],
      },
    ];

    const csv = buildMultiSectionCsv(sections, {
      requestedBy: 'admin-a',
      generatedAtSast: '2026-12-14 20:15:00 SAST',
      dataset: 'connect_control_tower_executive',
      totalRows: 7,
      attributionText: CONNECT_OPERATIONAL_ATTRIBUTION,
    });

    expect(csv).toContain('=== Executive KPIs ===');
    expect(csv).toContain('=== Calculation Methodology ===');
    expect(csv).toContain('=== SLA & Escalations ===');
    expect(csv).toContain("'=CMD");
    expect(csv).toContain('read-only municipal source system integration');
    expect(csv).toContain('never authorise automated adverse actions');

    const xlsx = await buildAttributedXlsxBuffer(sections, {
      requestedBy: 'admin-a',
      generatedAtSast: '2026-12-14 20:15:00 SAST',
      dataset: 'connect_control_tower_executive',
      totalRows: 7,
      includeSynthetic: true,
      attributionText: CONNECT_OPERATIONAL_ATTRIBUTION,
    });

    expect(xlsx.subarray(0, 2).toString('utf8')).toBe('PK');
    expect(xlsx.byteLength).toBeGreaterThan(2_500);
  });
});
