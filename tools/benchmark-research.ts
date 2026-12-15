/**
 * Phase 2 Sprint 6 — Measured Performance & Worker Memory RSS Benchmark Harness
 *
 * Benchmarks against the live local 993k-row PostGIS platform database (zero paid resources):
 *   1. 100 concurrent analytical dashboard query burst against Gold MVs & Benchmarks (target: p95 < 800 ms)
 *   2. 100 000-row streaming CSV parse & decimal validation back-pressure loop (target: Peak RSS <= 512 MB)
 *   3. Multi-section 7-sheet Municipal Intelligence Executive Dossier XLSX generation
 *
 * Run: pnpm benchmark:research
 */
import { performance } from 'node:perf_hooks';
import { Readable } from 'node:stream';

import {
  BenchmarkMetricBasis,
  BenchmarkRepository,
  createPlatformClient,
  FinancialViewRepository,
  ProcurementRepository,
  ResearchKnowledgeRepository,
  ResearchQueryRepository,
} from '../packages/database/dist/index.js';
import { parse } from '../apps/worker/node_modules/csv-parse/lib/index.js';
import { buildAttributedXlsxBuffer } from '../apps/worker/dist/services/research-export.service.js';

const METROS = ['JHB', 'CPT', 'ETH', 'TSH', 'EKU', 'NMA', 'BUF', 'MAN'] as const;
const MAX_RSS_MB = 512;
const TARGET_P95_MS = 800;

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)] ?? 0;
}

function rssMb(): number {
  return Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1));
}

async function runConcurrentQueryBenchmark(): Promise<{
  totalQueries: number;
  silverRowCount: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
}> {
  const dbUrl = process.env['PLATFORM_DATABASE_URL'];
  if (!dbUrl) {
    throw new Error('PLATFORM_DATABASE_URL must be set (run via `pnpm benchmark:research`).');
  }
  const db = createPlatformClient({ connectionString: dbUrl, poolMax: 20 });
  const viewRepo = new FinancialViewRepository(db);
  const benchRepo = new BenchmarkRepository(db);

  try {
    const countRows = await db.$queryRaw<
      { cnt: bigint }[]
    >`SELECT COUNT(*)::bigint AS cnt FROM reference.mfa_fact`;
    const silverRowCount = Number(countRows[0]?.cnt ?? 0n);

    // Warm up connection pool & PostgreSQL shared buffers
    await viewRepo.getNationalResearchOverview(2023);

    // 100 concurrent simulated dashboard users executing realistic mixed analytical queries
    const concurrency = 100;
    const latencies: number[] = [];

    const tasks = Array.from({ length: concurrency }, (_, i) => async () => {
      const metro = METROS[i % METROS.length] ?? 'JHB';
      const t0 = performance.now();
      const kind = i % 4;
      if (kind === 0) {
        await viewRepo.getNationalResearchOverview(2023);
      } else if (kind === 1) {
        await viewRepo.getInfrastructureIntelligence({ demarcationCode: metro, financialYearEnd: 2023 });
      } else if (kind === 2) {
        await viewRepo.getRevenueExpenditureAnalysis({
          demarcationCode: metro,
          financialYearEnd: 2023,
          flowClass: 'revenue',
        });
      } else {
        await benchRepo.queryBenchmarkComparison({
          metricCode: 'finance.operating_revenue',
          financialYearEnd: 2023,
          peerGroupCode: 'A',
          metricBasis: BenchmarkMetricBasis.per_capita,
          persist: false,
        });
      }
      latencies.push(performance.now() - t0);
    });

    await Promise.all(tasks.map((fn) => fn()));
    latencies.sort((a, b) => a - b);

    return {
      totalQueries: latencies.length,
      silverRowCount,
      p50Ms: Number(percentile(latencies, 50).toFixed(1)),
      p95Ms: Number(percentile(latencies, 95).toFixed(1)),
      p99Ms: Number(percentile(latencies, 99).toFixed(1)),
      maxMs: Number((latencies[latencies.length - 1] ?? 0).toFixed(1)),
    };
  } finally {
    await db.$disconnect();
  }
}

async function runStreamingCsvMemoryBenchmark(rowCount = 100_000): Promise<{
  rowsProcessed: number;
  durationMs: number;
  rowsPerSec: number;
  baselineRssMb: number;
  peakRssMb: number;
}> {
  const baselineRssMb = rssMb();
  let peakRssMb = baselineRssMb;
  let emitted = 0;

  const header =
    'demarcation.code,item.code,item.return_form_structure,financial_year_end.year,period_length.length,financial_period.period,amount_type.code,amount\n';
  const source = new Readable({
    read() {
      if (emitted === 0) this.push(header);
      const chunkLines: string[] = [];
      const batch = 250;
      for (let i = 0; i < batch && emitted < rowCount; i += 1) {
        const metro = METROS[emitted % METROS.length] ?? 'JHB';
        chunkLines.push(
          `${metro},${1000 + (emitted % 500)},line_item,2024,year,2024,AUDA,${(emitted * 123.45).toFixed(2)}\n`,
        );
        emitted += 1;
      }
      if (chunkLines.length > 0) {
        this.push(chunkLines.join(''));
      } else {
        this.push(null);
      }
    },
  });

  const parser = parse({ columns: true, relax_column_count: true, trim: true });
  source.pipe(parser);

  const t0 = performance.now();
  let processed = 0;
  for await (const raw of parser) {
    const rec = raw as Record<string, string>;
    if (!rec['demarcation.code'] || !rec['amount']) continue;
    processed += 1;
    if (processed % 10_000 === 0) {
      const cur = rssMb();
      if (cur > peakRssMb) peakRssMb = cur;
    }
  }
  const durationMs = Number((performance.now() - t0).toFixed(1));
  const finalRss = rssMb();
  if (finalRss > peakRssMb) peakRssMb = finalRss;

  return {
    rowsProcessed: processed,
    durationMs,
    rowsPerSec: Math.round((processed / durationMs) * 1000),
    baselineRssMb,
    peakRssMb,
  };
}

async function runExecutiveDossierBenchmark(): Promise<{
  durationMs: number;
  xlsxBytes: number;
  sheetCount: number;
  peakRssMb: number;
}> {
  const dbUrl = process.env['PLATFORM_DATABASE_URL'];
  if (!dbUrl) throw new Error('PLATFORM_DATABASE_URL must be set.');
  const db = createPlatformClient({ connectionString: dbUrl, poolMax: 4 });
  try {
    const t0 = performance.now();
    const viewRepo = new FinancialViewRepository(db);
    const researchRepo = new ResearchQueryRepository(db);
    const procRepo = new ProcurementRepository(db);
    const knowledgeRepo = new ResearchKnowledgeRepository(db);

    const [summary, indicators, benchmarks, proc, tech, findings] = await Promise.all([
      viewRepo.getAnnualFinancialSummary('JHB', 2023),
      researchRepo.queryIndicatorValues({ demarcationCodes: ['JHB'], financialYears: [2023], first: 50 }),
      db.benchmark.findMany({ where: { financialYearEnd: 2023, peerGroupCode: 'A' }, take: 50 }),
      procRepo.listProcurementProcesses({ demarcationCode: 'JHB', includeSynthetic: false, first: 50 }),
      knowledgeRepo.listTechnologyLandscape({ demarcationCode: 'JHB', includeSynthetic: false, first: 50 }),
      knowledgeRepo.listFindings({ demarcationCode: 'JHB', includeSynthetic: false, first: 50 }),
    ]);

    const sections = [
      {
        sheet: 'Executive Summary',
        headers: ['Metric', 'Value'],
        rows: [
          ['Municipality', 'JHB'],
          ['Operating Revenue', summary.operatingRevenueActual ?? ''],
          ['Capital Acquisition', summary.capitalAcquisitionActual ?? ''],
          ['UIFW Total', summary.uifwTotal ?? ''],
        ],
      },
      {
        sheet: 'Financial Indicators',
        headers: ['Code', 'Value', 'Unit'],
        rows: indicators.items.map((r) => [
          r.indicatorVersion.definition.code,
          r.value?.toString() ?? '',
          r.indicatorVersion.definition.unit,
        ]),
      },
      {
        sheet: 'Peer Benchmarks',
        headers: ['Metric', 'Basis', 'Median'],
        rows: benchmarks.map((b) => [b.metricCode, b.metricBasis, b.medianValue?.toString() ?? '']),
      },
      {
        sheet: 'Procurement & Suppliers',
        headers: ['OCID', 'Title'],
        rows: proc.items.map((p) => [p.ocid, p.title]),
      },
      {
        sheet: 'Technology Landscape',
        headers: ['Product', 'Status'],
        rows: tech.items.map((t) => [t.technologySystem.productName, t.verificationStatus]),
      },
      {
        sheet: 'Research Findings',
        headers: ['Title', 'Domain'],
        rows: findings.items.map((f) => [f.title, f.domain]),
      },
    ];

    const buf = await buildAttributedXlsxBuffer(sections, {
      requestedBy: 'benchmark-runner',
      generatedAtSast: new Date().toISOString(),
      dataset: 'research_municipal_dossier',
      totalRows: sections.reduce((sum, s) => sum + s.rows.length, 0),
      includeSynthetic: false,
    });

    return {
      durationMs: Number((performance.now() - t0).toFixed(1)),
      xlsxBytes: buf.byteLength,
      sheetCount: sections.length + 1,
      peakRssMb: rssMb(),
    };
  } finally {
    await db.$disconnect();
  }
}

async function main(): Promise<void> {
  console.log('=== Municipal360 Phase 2 Sprint 6 — Performance & Memory Benchmark ===');
  console.log(`Date: ${new Date().toISOString()} | Node: ${process.version}\n`);

  const qRes = await runConcurrentQueryBenchmark();
  console.log(
    `[1] 100-Concurrent Dashboard Burst (${qRes.silverRowCount.toLocaleString('en-US')} live Silver rows):`,
  );
  console.log(
    `    p50=${qRes.p50Ms} ms | p95=${qRes.p95Ms} ms | p99=${qRes.p99Ms} ms | max=${qRes.maxMs} ms (target p95 < ${TARGET_P95_MS} ms)`,
  );

  const csvRes = await runStreamingCsvMemoryBenchmark(100_000);
  console.log(`\n[2] 100,000-Row Streaming CSV Parse & Validation (bounded back-pressure):`);
  console.log(
    `    rows=${csvRes.rowsProcessed.toLocaleString('en-US')} | duration=${csvRes.durationMs} ms | throughput=${csvRes.rowsPerSec.toLocaleString('en-US')} rows/s`,
  );
  console.log(
    `    baselineRSS=${csvRes.baselineRssMb} MB | peakRSS=${csvRes.peakRssMb} MB (ceiling <= ${MAX_RSS_MB} MB)`,
  );

  const dossierRes = await runExecutiveDossierBenchmark();
  console.log(`\n[3] 7-Sheet Executive Dossier XLSX Build (live JHB FY2023):`);
  console.log(
    `    sheets=${dossierRes.sheetCount} | bytes=${dossierRes.xlsxBytes.toLocaleString('en-US')} | duration=${dossierRes.durationMs} ms | peakRSS=${dossierRes.peakRssMb} MB`,
  );

  const failed: string[] = [];
  if (qRes.p95Ms >= TARGET_P95_MS) {
    failed.push(`Dashboard burst p95 ${qRes.p95Ms} ms exceeded target ${TARGET_P95_MS} ms`);
  }
  if (csvRes.peakRssMb > MAX_RSS_MB) {
    failed.push(`Streaming CSV peak RSS ${csvRes.peakRssMb} MB exceeded ceiling ${MAX_RSS_MB} MB`);
  }
  if (failed.length > 0) {
    console.error('\nBENCHMARK FAILED:', failed.join('; '));
    process.exit(1);
  }
  console.log('\nALL PHASE 2 PERFORMANCE & MEMORY TARGETS PASSED.');
}

void main();
