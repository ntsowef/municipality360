import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  BenchmarkMetricBasis,
  BenchmarkRepository,
  DocumentCategory,
  DocumentRepository,
  ExportFormat,
  ExportJobRepository,
  FinancialViewRepository,
  NotificationChannel,
  NotificationRepository,
  ProcurementRepository,
  ResearchKnowledgeRepository,
  ResearchQueryRepository,
  type PlatformClient,
} from '@m360/database';
import { TenantObjectStorage } from '@m360/storage';
import { recordResearchReport, withSpan } from '@m360/telemetry';
import { DateTime } from 'luxon';
import writeXlsxFile from 'write-excel-file/node';

import { CONNECT_OPERATIONAL_ATTRIBUTION, ConnectReportService } from './connect-report.service.js';
import type { ExportCellValue, ExportSheetSection } from './export-types.js';
import { REVENUE_ASSURANCE_ATTRIBUTION, RevenueReportService } from './revenue-report.service.js';
import { SERVICE_ASSURANCE_ATTRIBUTION, ServiceReportService } from './service-report.service.js';
import { WorkerDatabaseService } from './worker-database.service.js';

export type { ExportCellValue, ExportSheetSection } from './export-types.js';

export const WORKER_TENANT_STORAGE = Symbol('WORKER_TENANT_STORAGE');

export const NON_ENDORSEMENT_ATTRIBUTION =
  'Source: National Treasury, Municipal Finance Data (municipaldata.treasury.gov.za), Stats SA Census 2022, AGSA published reports, and OCDS public procurement disclosures. Published periodic data — not real-time (AGENTS.md C6). Municipal360 is not endorsed or certified by National Treasury, the Auditor-General or any other government body (AGENTS.md C10).';

/**
 * Neutralises spreadsheet formula injection (OWASP CSV Injection) by prefixing cells beginning with
 * `=`, `+`, `-`, `@`, `\t`, or `\r` with a single quote (`'`), while keeping negative numeric values safe
 * when written as escaped strings in CSV or sanitised strings in XLSX (E8-6, REST_API.md §7).
 */
export function escapeCsvCell(raw: ExportCellValue): string {
  if (raw === null || raw === undefined) return '';
  let text = String(raw);
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function sanitiseXlsxCell(raw: ExportCellValue): { value: string } {
  if (raw === null || raw === undefined) return { value: '' };
  const str = String(raw);
  return { value: /^[=+\-@\t\r]/.test(str) ? `'${str}` : str };
}

export function buildAttributedCsv(
  headers: readonly string[],
  rows: readonly (readonly ExportCellValue[])[],
  metadata: { requestedBy: string; generatedAtSast: string; dataset: string; attributionText?: string },
): string {
  const lines: string[] = [
    headers.map((h) => escapeCsvCell(h)).join(','),
    ...rows.map((r) => r.map((cell) => escapeCsvCell(cell)).join(',')),
    '',
    escapeCsvCell(metadata.attributionText ?? NON_ENDORSEMENT_ATTRIBUTION),
    escapeCsvCell(
      `Dataset: ${metadata.dataset} | Requested by: ${metadata.requestedBy} | Generated: ${metadata.generatedAtSast}`,
    ),
  ];
  return lines.join('\r\n') + '\r\n';
}

/**
 * Builds a single sectioned CSV from multi-sheet dossier sections with OWASP formula-injection
 * escaping and mandatory attribution/provenance footers (Phase 2 Sprint 6 & Phase 3 Sprint 6).
 */
export function buildMultiSectionCsv(
  sections: readonly ExportSheetSection[],
  metadata: {
    requestedBy: string;
    generatedAtSast: string;
    dataset: string;
    totalRows: number;
    attributionText?: string;
  },
): string {
  const lines: string[] = [];
  for (const sec of sections) {
    lines.push(escapeCsvCell(`=== ${sec.sheet} ===`));
    lines.push(sec.headers.map((h) => escapeCsvCell(h)).join(','));
    for (const row of sec.rows) {
      lines.push(row.map((cell) => escapeCsvCell(cell)).join(','));
    }
    lines.push('');
  }
  lines.push(escapeCsvCell(metadata.attributionText ?? NON_ENDORSEMENT_ATTRIBUTION));
  lines.push(
    escapeCsvCell(
      `Dataset: ${metadata.dataset} | Rows: ${metadata.totalRows} | Requested by: ${metadata.requestedBy} | Generated: ${metadata.generatedAtSast}`,
    ),
  );
  return lines.join('\r\n') + '\r\n';
}

/**
 * Renders one or more typed worksheet sections plus a mandatory Attribution & Provenance tab
 * into a multi-sheet XLSX buffer via `write-excel-file` (0 high/critical CVEs; ADR-0022).
 */
export async function buildAttributedXlsxBuffer(
  sections: readonly ExportSheetSection[],
  metadata: {
    requestedBy: string;
    generatedAtSast: string;
    dataset: string;
    totalRows: number;
    includeSynthetic: boolean;
    attributionText?: string;
  },
): Promise<Buffer> {
  const sheets: { sheet: string; data: { value: string; fontWeight?: 'bold' }[][] }[] = sections.map(
    (sec) => ({
      sheet: sec.sheet.slice(0, 31),
      data: [
        sec.headers.map((h) => ({ value: h, fontWeight: 'bold' as const })),
        ...sec.rows.map((r) => r.map((cell) => sanitiseXlsxCell(cell))),
      ],
    }),
  );

  sheets.push({
    sheet: 'Attribution & Provenance',
    data: [
      [{ value: 'Municipal360 Attribution, Provenance & Governance Notice', fontWeight: 'bold' as const }],
      [{ value: metadata.attributionText ?? NON_ENDORSEMENT_ATTRIBUTION }],
      [
        {
          value:
            'Analytical Indicators Only (AGENTS.md C4): Findings and financial indicators are indicators for human review and never assert legal wrongdoing or automated adverse actions.',
        },
      ],
      [
        {
          value:
            'Missing Values Policy (Phase 2 §12 & §14): Missing financial values, undisclosed procurement values, and undisclosed contract expiry dates are left blank (never coerced to zero or inferred).',
        },
      ],
      [{ value: `Dataset / Report Pack: ${metadata.dataset}` }],
      [{ value: `Requested By: ${metadata.requestedBy}` }],
      [{ value: `Generated (Africa/Johannesburg): ${metadata.generatedAtSast}` }],
      [{ value: `Total Data Rows Across Sections: ${metadata.totalRows}` }],
      [
        {
          value: `Includes Synthetic Records (is_synthetic): ${metadata.includeSynthetic ? 'YES — DEMONSTRATION DATA INCLUDED' : 'NO — PUBLIC DATA ONLY'}`,
        },
      ],
    ],
  });

  return writeXlsxFile(sheets).toBuffer();
}

export interface BuildExportResult {
  exportJobId: string;
  documentId: string;
  rowCount: number;
  sheetCount: number;
  storageKey: string;
}

/**
 * Builds asynchronous tenant-scoped CSV or XLSX exports and multi-section Executive Dossiers
 * for M360 Research (E8-6, REST_API.md §7, Phase 2 Sprint 6 §18 & §19).
 * Stores files strictly under `tenants/<tenantId>/exports/...`, records `tenant.document` (`export`),
 * updates `tenant.export_job`, emits OpenTelemetry spans/metrics, and notifies the user in-app.
 */
@Injectable()
export class ResearchExportService {
  private readonly exportRepo = new ExportJobRepository();
  private readonly docRepo = new DocumentRepository();
  private readonly notifRepo = new NotificationRepository();

  constructor(
    private readonly workerDb: WorkerDatabaseService,
    @Inject(WORKER_TENANT_STORAGE) private readonly storage: TenantObjectStorage,
    @Optional() private readonly connectReportService?: ConnectReportService,
    @Optional() private readonly revenueReportService?: RevenueReportService,
    @Optional() private readonly serviceReportService?: ServiceReportService,
  ) {}

  async executeExportJob(tenantId: string, exportJobId: string): Promise<BuildExportResult> {
    const startedAt = Date.now();
    const job = await this.workerDb.runInActiveTenant(tenantId, async (tx) => {
      const found = await this.exportRepo.findById(tx, exportJobId);
      if (!found) throw new Error(`Export job ${exportJobId} not found in tenant ${tenantId}.`);
      return this.exportRepo.markProcessing(tx, exportJobId);
    });

    const formatStr: 'csv' | 'xlsx' = job.format === ExportFormat.xlsx ? 'xlsx' : 'csv';

    return withSpan(
      'm360-worker',
      'research.report.generate',
      {
        'm360.report.dataset': job.dataset,
        'm360.report.format': formatStr,
        'm360.export_job_id': exportJobId,
      },
      async () => {
        try {
          const platformDb = this.workerDb.getPlatformClient();
          const filter = (job.filterJson as Record<string, unknown> | null) ?? {};
          let includeSynthetic = filter['includeSynthetic'] === true;
          const isConnectDataset = job.dataset.startsWith('connect_');
          const isRevenueDataset = job.dataset.startsWith('revenue_');
          const isServiceDataset = job.dataset.startsWith('service_');
          const attributionText = isConnectDataset
            ? CONNECT_OPERATIONAL_ATTRIBUTION
            : isRevenueDataset
              ? REVENUE_ASSURANCE_ATTRIBUTION
              : isServiceDataset
                ? SERVICE_ASSURANCE_ATTRIBUTION
                : NON_ENDORSEMENT_ATTRIBUTION;

          let sections: ExportSheetSection[];
          if (isConnectDataset) {
            const connectReports = this.connectReportService ?? new ConnectReportService(this.workerDb);
            const connectBuilt = await connectReports.buildSections(tenantId, job.dataset, filter);
            sections = connectBuilt.sections;
            includeSynthetic = includeSynthetic || connectBuilt.containsSynthetic;
          } else if (isRevenueDataset) {
            const revReports = this.revenueReportService ?? new RevenueReportService(this.workerDb);
            const revBuilt = await revReports.buildSections(tenantId, job.dataset, filter);
            sections = revBuilt.sections;
            includeSynthetic = includeSynthetic || revBuilt.containsSynthetic;
          } else if (isServiceDataset) {
            const svcReports = this.serviceReportService ?? new ServiceReportService(this.workerDb);
            const svcBuilt = await svcReports.buildSections(tenantId, job.dataset, filter);
            sections = svcBuilt.sections;
            includeSynthetic = includeSynthetic || svcBuilt.containsSynthetic;
          } else {
            sections = await this.buildDatasetSections(platformDb, job.dataset, filter, includeSynthetic);
          }

          const totalRows = sections.reduce((sum, s) => sum + s.rows.length, 0);
          const generatedAtSast =
            DateTime.now().setZone('Africa/Johannesburg').toFormat('yyyy-MM-dd HH:mm:ss') + ' SAST';

          let buffer: Buffer;
          let contentType: string;
          let ext: 'csv' | 'xlsx';

          if (job.format === ExportFormat.xlsx) {
            ext = 'xlsx';
            contentType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
            buffer = await buildAttributedXlsxBuffer(sections, {
              requestedBy: job.requestedBy,
              generatedAtSast,
              dataset: job.dataset,
              totalRows,
              includeSynthetic,
              attributionText,
            });
          } else {
            ext = 'csv';
            contentType = 'text/csv; charset=utf-8';
            if (sections.length === 1 && sections[0]) {
              buffer = Buffer.from(
                buildAttributedCsv(sections[0].headers, sections[0].rows, {
                  requestedBy: job.requestedBy,
                  generatedAtSast,
                  dataset: job.dataset,
                  attributionText,
                }),
                'utf8',
              );
            } else {
              buffer = Buffer.from(
                buildMultiSectionCsv(sections, {
                  requestedBy: job.requestedBy,
                  generatedAtSast,
                  dataset: job.dataset,
                  totalRows,
                  attributionText,
                }),
                'utf8',
              );
            }
          }

          await this.storage.ensureBucket();
          const filename = `m360-${job.dataset}-${exportJobId.slice(0, 8)}.${ext}`;
          const receipt = await this.storage.putBytes(
            tenantId,
            'exports',
            `${exportJobId}.${ext}`,
            buffer,
            contentType,
          );

          const completed = await this.workerDb.runInActiveTenant(tenantId, async (tx) => {
            const doc = await this.docRepo.create(tx, {
              category: DocumentCategory.export,
              filename,
              contentType,
              byteSize: receipt.bytes,
              sha256: receipt.sha256,
              storageKey: receipt.key,
              entityType: 'ExportJob',
              entityId: exportJobId,
              uploadedBy: job.requestedBy,
              isSynthetic: includeSynthetic,
            });
            await this.exportRepo.markCompleted(tx, exportJobId, {
              documentId: doc.id,
              rowCount: totalRows,
            });
            await this.notifRepo.create(tx, {
              recipientSubject: job.requestedBy,
              channel: NotificationChannel.in_app,
              category: isConnectDataset
                ? 'connect_report'
                : isServiceDataset
                  ? 'service_report'
                  : 'research_export',
              title: `Report ready: ${filename}`,
              body: `${totalRows} row(s) across ${sections.length} section(s) exported (${ext.toUpperCase()}) with governance attribution. Download via Reports or Documents.`,
              correlationId: job.correlationId,
            });
            return { docId: doc.id };
          });

          recordResearchReport({
            dataset: job.dataset,
            format: formatStr,
            outcome: 'completed',
            durationMs: Date.now() - startedAt,
          });

          return {
            exportJobId,
            documentId: completed.docId,
            rowCount: totalRows,
            sheetCount: sections.length + 1,
            storageKey: receipt.key,
          };
        } catch (err) {
          recordResearchReport({
            dataset: job.dataset,
            format: formatStr,
            outcome: 'failed',
            durationMs: Date.now() - startedAt,
          });
          const message = err instanceof Error ? err.message : String(err);
          await this.workerDb.runInActiveTenant(tenantId, (tx) =>
            this.exportRepo.markFailed(tx, exportJobId, message),
          );
          throw err;
        }
      },
    );
  }

  private async buildDatasetSections(
    platformDb: PlatformClient,
    dataset: string,
    filter: Record<string, unknown>,
    includeSynthetic: boolean,
  ): Promise<ExportSheetSection[]> {
    const strArr = (k: string): string[] | undefined =>
      Array.isArray(filter[k]) ? filter[k].filter((x): x is string => typeof x === 'string') : undefined;
    const numArr = (k: string): number[] | undefined =>
      Array.isArray(filter[k]) ? filter[k].filter((x): x is number => typeof x === 'number') : undefined;
    const strOne = (k: string): string | undefined =>
      typeof filter[k] === 'string' && filter[k].trim() ? filter[k].trim() : undefined;
    const numOne = (k: string): number | undefined =>
      typeof filter[k] === 'number' && Number.isInteger(filter[k]) ? filter[k] : undefined;

    const researchRepo = new ResearchQueryRepository(platformDb);

    // ── 1. Multi-Section Municipal Intelligence Executive Dossier (6 data tabs + Attribution) ──
    if (dataset === 'research_municipal_dossier') {
      const code = (strOne('demarcationCode') ?? 'JHB').toUpperCase();
      const fy = numOne('financialYearEnd') ?? 2023;

      const viewRepo = new FinancialViewRepository(platformDb);
      const benchRepo = new BenchmarkRepository(platformDb);
      const procRepo = new ProcurementRepository(platformDb);
      const knowledgeRepo = new ResearchKnowledgeRepository(platformDb);

      const [muni, summary, indicators, demographics, benchmarks, proc, tech, findings, audit] =
        await Promise.all([
          platformDb.municipality.findUnique({ where: { demarcationCode: code } }),
          viewRepo.getAnnualFinancialSummary(code, fy),
          researchRepo.queryIndicatorValues({
            demarcationCodes: [code],
            financialYears: [fy],
            first: 100,
          }),
          benchRepo.listDemographics(2022),
          platformDb.benchmark.findMany({
            where: { financialYearEnd: fy, peerGroupCode: 'A' },
            orderBy: [{ metricCode: 'asc' }, { metricBasis: 'asc' }],
            take: 100,
          }),
          procRepo.listProcurementProcesses({
            demarcationCode: code,
            includeSynthetic,
            first: 100,
          }),
          knowledgeRepo.listTechnologyLandscape({
            demarcationCode: code,
            includeSynthetic,
            first: 100,
          }),
          knowledgeRepo.listFindings({
            demarcationCode: code,
            includeSynthetic,
            first: 100,
          }),
          platformDb.mfaAuditOpinion.findUnique({
            where: { demarcationCode_financialYearEnd: { demarcationCode: code, financialYearEnd: fy } },
          }),
        ]);

      const demo = demographics.find((d) => d.demarcationCode === code);

      const execRows: ExportCellValue[][] = [
        ['Municipality Code', code, 'MDB Demarcation Code', 'reference.municipality'],
        ['Municipality Name', muni?.name ?? code, muni?.provinceCode ?? '', 'reference.municipality'],
        [
          'Category / MIIF Peer Group',
          muni?.miifCategory ?? muni?.category ?? '',
          '',
          'reference.municipality',
        ],
        [
          'Reporting Financial Year',
          `FY${fy - 1}/${String(fy).slice(-2)}`,
          summary.periodLabel,
          'reference.financial_period',
        ],
        [
          'Population (Stats SA Census 2022)',
          demo?.population ?? '',
          demo?.sourceName ?? 'Not available',
          'reference.demographic_metric',
        ],
        [
          'Households (Stats SA)',
          demo?.households ?? '',
          'Left blank until primary household tables are verified (C9)',
          'reference.demographic_metric',
        ],
        [
          'AGSA Audit Opinion',
          audit?.opinionLabel ?? '',
          audit?.opinionCode ?? '',
          'reference.mfa_audit_opinion',
        ],
        [
          'Actual Reporting Basis',
          summary.actualBasis ?? '',
          'Precedence: AUDA > PAUD > ACT',
          'reference_views',
        ],
        [
          'Operating Revenue (ZAR)',
          summary.operatingRevenueActual ?? '',
          'ZAR (exact numeric)',
          'v_incexp_annual_line_items',
        ],
        [
          'Operating Expenditure (ZAR)',
          summary.operatingExpenditureActual ?? '',
          'ZAR (exact numeric)',
          'v_incexp_annual_line_items',
        ],
        [
          'Capital Acquisition (ZAR)',
          summary.capitalAcquisitionActual ?? '',
          'Excludes DEPRECIATION & REPAIR_MNT',
          'v_capital_annual_acquisitions',
        ],
        [
          'Repairs & Maintenance (ZAR)',
          summary.repairsMaintenanceActual ?? '',
          'ZAR (exact numeric)',
          'v_repmaint_annual',
        ],
        [
          'Cash & Cash Equivalents (Balance Sheet, ZAR)',
          summary.cashAndEquivalents ?? '',
          'ZAR (exact numeric)',
          'v_financial_position_annual',
        ],
        [
          'Cash & Cash Equivalents Closing (Cash Flow, ZAR)',
          summary.cashflowYearEndBalance ?? '',
          'ZAR (exact numeric)',
          'v_cashflow_annual',
        ],
        [
          'Aged Debtors Total (ZAR)',
          summary.agedDebtorsTotal ?? '',
          'Excludes subgroup double-counting',
          'v_aged_debtors_monthly',
        ],
        [
          'Aged Creditors Total (ZAR)',
          summary.agedCreditorsTotal ?? '',
          'Excludes TP01..TP10 duplicates',
          'v_aged_creditors_monthly',
        ],
        [
          'UIFW Expenditure Total (ZAR)',
          summary.uifwTotal ?? '',
          'Unauthorised + Irregular + Fruitless/Wasteful',
          'v_uifw_annual',
        ],
      ];

      const indicatorRows: ExportCellValue[][] = indicators.items.map((r) => [
        r.demarcationCode,
        r.financialYearEnd,
        r.indicatorVersion.definition.code,
        r.indicatorVersion.definition.name,
        r.value?.toString() ?? '',
        r.indicatorVersion.definition.unit,
        r.valueBasis,
        r.primaryCube,
        r.indicatorVersion.definition.origin,
        r.indicatorVersion.isVerifiedRegulatory ? 'Verified Regulatory' : 'M360 Analytical (Non-Regulatory)',
      ]);

      const benchmarkRows: ExportCellValue[][] = benchmarks.map((b) => [
        b.metricCode,
        b.peerGroupCode,
        b.financialYearEnd,
        b.metricBasis,
        b.sampleSize,
        b.minValue?.toString() ?? '',
        b.p25Value?.toString() ?? '',
        b.medianValue?.toString() ?? '',
        b.p75Value?.toString() ?? '',
        b.maxValue?.toString() ?? '',
        b.meanValue?.toString() ?? '',
        b.methodologyNote,
      ]);

      const procurementRows: ExportCellValue[][] = proc.items.map((p) => [
        p.ocid,
        p.demarcationCode ?? '',
        p.title,
        p.status,
        p.isIctRelated ? (p.ictCategory ?? 'general_ict') : 'Non-ICT',
        p.awards[0]?.supplierName ?? '',
        p.awards[0]?.valueAmount?.toString() ?? '',
        p.awards[0]?.valueCurrency ?? '',
        p.tenderEndDate?.toISOString().slice(0, 10) ?? '',
        p.coverageLimitationNote,
      ]);

      const techRows: ExportCellValue[][] = tech.items.map((t) => [
        t.demarcationCode,
        t.technologySystem.category,
        t.technologySystem.productName,
        t.technologySystem.vendorName,
        t.businessDomain,
        t.implementationPartner ?? '',
        t.publishedContractValue?.toString() ?? '',
        t.publishedValueCurrency ?? '',
        t.verificationStatus === 'confirmed'
          ? 'Confirmed Investment'
          : t.verificationStatus === 'retired'
            ? 'Retired'
            : 'Research Hypothesis (Unverified)',
        t.contractReference ?? '',
      ]);

      const findingRows: ExportCellValue[][] = findings.items.map((f) => [
        f.demarcationCode ?? 'Cross-Municipal',
        f.financialYearEnd ?? '',
        f.domain,
        f.severity,
        f.verificationStatus,
        f.title,
        f.summary,
        f.evidenceReferences
          .map(
            (e) => `${e.sourceTitle}${e.pageNumber ? ` (p. ${e.pageNumber})` : ''} [${e.verificationStatus}]`,
          )
          .join('; '),
      ]);

      return [
        {
          sheet: 'Executive Summary',
          headers: ['Field', 'Value', 'Notes / Basis', 'Source Table / View'],
          rows: execRows,
        },
        {
          sheet: 'Financial Indicators',
          headers: [
            'Municipality',
            'FY',
            'Indicator Code',
            'Indicator Name',
            'Value',
            'Unit',
            'Basis',
            'Primary Cube',
            'Origin',
            'Regulatory Status',
          ],
          rows: indicatorRows,
        },
        {
          sheet: 'Peer Benchmarks',
          headers: [
            'Metric Code',
            'Peer Group',
            'FY',
            'Basis',
            'Sample Size',
            'Min',
            'P25',
            'Median',
            'P75',
            'Max',
            'Mean',
            'Methodology Note',
          ],
          rows: benchmarkRows,
        },
        {
          sheet: 'Procurement & Suppliers',
          headers: [
            'OCID',
            'Municipality',
            'Process Title',
            'Status',
            'ICT Category',
            'Awarded Supplier',
            'Disclosed Award Value',
            'Currency',
            'Published Deadline',
            'Coverage Limitation Note',
          ],
          rows: procurementRows,
        },
        {
          sheet: 'Technology Landscape',
          headers: [
            'Municipality',
            'ICT Category',
            'Product',
            'Vendor',
            'Business Domain',
            'Implementation Partner',
            'Disclosed Contract Value',
            'Currency',
            'Verification Status',
            'Contract Ref',
          ],
          rows: techRows,
        },
        {
          sheet: 'Research Findings',
          headers: [
            'Municipality',
            'FY',
            'Domain',
            'Priority',
            'Verification',
            'Finding Title (Indicator for Review)',
            'Summary',
            'Page-Referenced Evidence Citations',
          ],
          rows: findingRows,
        },
      ];
    }

    // ── 2. Peer Benchmarks Pack ───────────────────────────────────────────────────────────────
    if (dataset === 'research_benchmarks') {
      const fy = numOne('financialYearEnd') ?? 2023;
      const peerGroupCode = strOne('peerGroupCode') ?? 'A';
      const metricCode = strOne('metricCode') ?? 'finance.operating_revenue';
      const basisRaw = strOne('metricBasis');
      const metricBasis: BenchmarkMetricBasis =
        basisRaw === 'raw'
          ? BenchmarkMetricBasis.raw
          : basisRaw === 'per_household'
            ? BenchmarkMetricBasis.per_household
            : BenchmarkMetricBasis.per_capita;

      const benchRepo = new BenchmarkRepository(platformDb);
      const cmp = await benchRepo.queryBenchmarkComparison({
        metricCode,
        financialYearEnd: fy,
        peerGroupCode,
        metricBasis,
        persist: false,
      });
      return [
        {
          sheet: 'Peer Benchmarks',
          headers: [
            'Municipality',
            'Name',
            'Province',
            'Peer Group',
            'FY',
            'Metric',
            'Basis',
            'Unit',
            'Benchmark Value',
            'Raw Value',
            'Denominator',
            'Value Basis',
            'Boundary Change Flag',
            'Comparability Warning',
          ],
          rows: cmp.entries.map((e) => [
            e.demarcationCode,
            e.municipalityName,
            e.provinceCode,
            e.peerGroupCode,
            fy,
            cmp.distribution.metricCode,
            cmp.distribution.metricBasis,
            cmp.distribution.unit,
            e.value ?? '',
            e.rawValue ?? '',
            e.denominatorValue ?? '',
            e.valueBasis ?? '',
            e.boundaryChangeFlag,
            e.comparabilityWarning ?? '',
          ]),
        },
      ];
    }

    // ── 3. Procurement Intelligence Pack ──────────────────────────────────────────────────────
    if (dataset === 'research_procurement') {
      const procRepo = new ProcurementRepository(platformDb);
      const proc = await procRepo.listProcurementProcesses({
        demarcationCode: strOne('demarcationCode') ?? null,
        isIctRelated: filter['isIctRelated'] === true ? true : null,
        includeSynthetic,
        first: 100,
      });
      return [
        {
          sheet: 'Procurement',
          headers: [
            'OCID',
            'Municipality',
            'Buyer',
            'Title',
            'Status',
            'ICT Related',
            'ICT Category',
            'Published Deadline',
            'Awarded Supplier',
            'Disclosed Award Value',
            'Currency',
            'Coverage Limitation Note',
          ],
          rows: proc.items.map((p) => [
            p.ocid,
            p.demarcationCode ?? '',
            p.buyerName,
            p.title,
            p.status,
            p.isIctRelated,
            p.ictCategory ?? '',
            p.tenderEndDate?.toISOString().slice(0, 10) ?? '',
            p.awards[0]?.supplierName ?? '',
            p.awards[0]?.valueAmount?.toString() ?? '',
            p.awards[0]?.valueCurrency ?? '',
            p.coverageLimitationNote,
          ]),
        },
      ];
    }

    // ── 4. Budget vs Actual ───────────────────────────────────────────────────────────────────
    if (dataset === 'research_budget_vs_actual') {
      const code = strOne('demarcationCode') ?? 'JHB';
      const fy = numOne('financialYearEnd') ?? 2023;
      const res = await researchRepo.queryBudgetVsActual({
        demarcationCode: code,
        financialYearEnd: fy,
        budgetAmountType: strOne('budgetAmountType') ?? 'ADJB',
        actualAmountType: strOne('actualAmountType') ?? 'AUDA',
        first: 500,
      });
      return [
        {
          sheet: 'Data',
          headers: [
            'Municipality',
            'Financial Year',
            'Function Code',
            'Function',
            'Revenue Budget (ZAR)',
            'Revenue Actual (ZAR)',
            'Revenue Variance %',
            'Expenditure Budget (ZAR)',
            'Expenditure Actual (ZAR)',
            'Expenditure Variance %',
          ],
          rows: res.rows.map((r) => [
            code,
            fy,
            r.functionCode,
            r.functionLabel,
            r.revenueBudget,
            r.revenueActual,
            r.revenueVariancePct ?? '',
            r.expenditureBudget,
            r.expenditureActual,
            r.expenditureVariancePct ?? '',
          ]),
        },
      ];
    }

    // ── 5. Data Quality Report ────────────────────────────────────────────────────────────────
    if (dataset === 'research_dq_report') {
      const dq = await researchRepo.queryDataQualityReport({
        demarcationCode: strOne('demarcationCode') ?? null,
        financialYearEnd: numOne('financialYearEnd') ?? null,
        cube: strOne('cube') ?? null,
        first: 500,
      });
      return [
        {
          sheet: 'Data',
          headers: [
            'Cube',
            'Municipality',
            'Financial Year',
            'Check Code',
            'Severity',
            'Passed',
            'Metric',
            'Summary',
          ],
          rows: dq.items.map((r) => [
            r.cube,
            r.demarcationCode ?? 'ALL',
            r.financialYearEnd ?? '',
            r.checkCode,
            r.severity,
            r.passed,
            r.metricValue?.toString() ?? '',
            r.summary,
          ]),
        },
      ];
    }

    // ── 6. Default: Financial Indicators ──────────────────────────────────────────────────────
    const res = await researchRepo.queryIndicatorValues({
      demarcationCodes: strArr('demarcationCodes'),
      miifCategory: strOne('miifCategory') ?? null,
      financialYears: numArr('financialYears'),
      indicatorCodes: strArr('indicatorCodes'),
      first: 1000,
    });
    return [
      {
        sheet: 'Data',
        headers: [
          'Municipality',
          'Financial Year',
          'Indicator Code',
          'Indicator Name',
          'Value',
          'Unit',
          'Value Basis',
          'Budget Basis',
          'Primary Cube',
          'Provisional',
          'Origin',
          'Source Published (UTC)',
        ],
        rows: res.items.map((r) => [
          r.demarcationCode,
          r.financialYearEnd,
          r.indicatorVersion.definition.code,
          r.indicatorVersion.definition.name,
          r.value?.toString() ?? '',
          r.indicatorVersion.definition.unit,
          r.valueBasis,
          r.budgetBasis ?? '',
          r.primaryCube,
          r.isProvisional,
          r.indicatorVersion.definition.origin,
          r.sourcePublishedAt?.toISOString() ?? '',
        ]),
      },
    ];
  }
}
