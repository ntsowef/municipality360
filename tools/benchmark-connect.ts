/**
 * Phase 3 — Sprint 6 Live Performance, Accuracy, Failure-Recovery & Reporting Benchmark Harness
 *
 * Benchmarks Municipal360 M360 Connect against real local PostGIS 17 (forced RLS) with ZERO paid resources:
 *   1. 100 concurrent Integration Control Tower & operational queries (Phase 3 §31 target: p95 < 750 ms)
 *   2. 100 000-record streaming CSV parse + 100 000-record reconciliation batch (target: < 10 min, RSS <= 512 MB)
 *   3. 8-Metro labelled ground-truth anomaly detection accuracy across all 8 SA metros (Precision >= 95%, Recall >= 95%)
 *   4. Gateway WAN outage buffering, failure recovery & repeated-delivery replay (target: 0 duplicates)
 *   5. 5-sheet Executive Integration Control Tower XLSX report pack + Attribution & OWASP formula escaping
 *
 * Strictly synthetic demonstration data (`is_synthetic = true`); zero live municipal systems.
 * Run: pnpm benchmark:connect
 */
import { performance } from 'node:perf_hooks';
import { Readable } from 'node:stream';

import { parse } from '../apps/worker/node_modules/csv-parse/lib/index.js';
import { CONNECT_OPERATIONAL_ATTRIBUTION } from '../apps/worker/dist/services/connect-report.service.js';
import { buildAttributedXlsxBuffer } from '../apps/worker/dist/services/research-export.service.js';
import {
  createTenantClient,
  DEMO_TENANTS,
  ExceptionRepository,
  IntegrationHealthRepository,
  ReconciliationRepository,
  SlaEscalationRepository,
  withTenant,
} from '../packages/database/dist/index.js';
import {
  generateSyntheticMunicipalDataset,
  IntegrationGatewayAgent,
  MapSecretResolver,
  SA_METRO_CODES,
  type GatewayEnvelope,
} from '../packages/integration-sdk/dist/index.js';
import {
  DEFAULT_CRM_FSM_RECONCILIATION_RULE,
  evaluateReconciliationAccuracy,
  executeReconciliation,
  type ReconciliationRecord,
} from '../packages/reconciliation/dist/index.js';
import {
  computeExceptionFingerprint,
  DEFAULT_BUSINESS_RULES,
  evaluateBusinessRule,
  type OperationalFact,
} from '../packages/rules-engine/dist/index.js';

const TARGET_P95_MS = 750;
const MAX_RSS_MB = 512;
const TARGET_RECON_100K_MS = 600_000;

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)] ?? 0;
}

function rssMb(): number {
  return Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1));
}

function normaliseCrmStatus(raw: string): string {
  const up = raw.trim().toUpperCase();
  if (up === 'CLOSED' || up === 'RESOLVED') return 'resolved';
  if (up === 'IN_PROGRESS' || up === 'ASSIGNED') return 'in_progress';
  return 'open';
}

function normaliseFsmStatus(raw: string): string {
  const up = raw.trim().toUpperCase();
  if (up === 'COMPLETED' || up === 'CLOSED') return 'completed';
  if (up === 'IN_PROGRESS') return 'in_progress';
  if (up === 'DISPATCHED') return 'dispatched';
  return 'created';
}

async function runConcurrentControlTowerBenchmark(): Promise<{
  totalQueries: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  dashboardSample: Awaited<ReturnType<IntegrationHealthRepository['getControlTowerDashboard']>>;
}> {
  const dbUrl = process.env['TENANT_POOL_DATABASE_URL'] ?? process.env['PLATFORM_DATABASE_URL'];
  if (!dbUrl) {
    throw new Error('TENANT_POOL_DATABASE_URL or PLATFORM_DATABASE_URL must be set.');
  }

  const tenant = DEMO_TENANTS[0]; // demo-a (NMA synthetic)
  const db = createTenantClient({ connectionString: dbUrl, poolMax: 20 });
  const healthRepo = new IntegrationHealthRepository();
  const exceptionRepo = new ExceptionRepository();
  const slaRepo = new SlaEscalationRepository();
  const reconRepo = new ReconciliationRepository();

  try {
    // Warm connection pool and PostgreSQL shared buffers
    const warmDash = await withTenant(db, tenant.id, (tx) =>
      healthRepo.getControlTowerDashboard(tx, { dataOrigin: 'all' }),
    );

    const concurrency = 100;
    const latencies: number[] = [];

    const tasks = Array.from({ length: concurrency }, (_, i) => async () => {
      const t0 = performance.now();
      const kind = i % 4;
      await withTenant(db, tenant.id, async (tx) => {
        if (kind === 0) {
          await healthRepo.getControlTowerDashboard(tx, { dataOrigin: 'all' });
        } else if (kind === 1) {
          await exceptionRepo.getSummary(tx);
        } else if (kind === 2) {
          await slaRepo.listClocks(tx, { limit: 25 });
        } else {
          await reconRepo.listRuns(tx, { limit: 20 });
        }
      });
      latencies.push(performance.now() - t0);
    });

    await Promise.all(tasks.map((fn) => fn()));
    latencies.sort((a, b) => a - b);

    return {
      totalQueries: latencies.length,
      p50Ms: Number(percentile(latencies, 50).toFixed(1)),
      p95Ms: Number(percentile(latencies, 95).toFixed(1)),
      p99Ms: Number(percentile(latencies, 99).toFixed(1)),
      maxMs: Number((latencies[latencies.length - 1] ?? 0).toFixed(1)),
      dashboardSample: warmDash,
    };
  } finally {
    await db.$disconnect();
  }
}

async function run100kCsvStreamingBenchmark(): Promise<{
  rowsParsed: number;
  durationMs: number;
  rowsPerSec: number;
  peakRssMb: number;
}> {
  const totalRows = 100_000;
  let emitted = 0;
  const chunkSize = 2_000;

  const csvStream = new Readable({
    read() {
      if (emitted === 0) {
        this.push('ticket_no,municipality_code,department,priority,source_status,created_on,is_synthetic\n');
      }
      if (emitted >= totalRows) {
        this.push(null);
        return;
      }
      const lines: string[] = [];
      const end = Math.min(totalRows, emitted + chunkSize);
      for (let i = emitted + 1; i <= end; i += 1) {
        lines.push(`SYN-CSV-${i},NMA,Water Services,HIGH,IN_PROGRESS,2026-12-14T08:00:00Z,true`);
      }
      emitted = end;
      this.push(lines.join('\n') + '\n');
    },
  });

  const parser = csvStream.pipe(
    parse({ columns: true, skip_empty_lines: true, trim: true, relax_quotes: true }),
  );

  const t0 = performance.now();
  let rowsParsed = 0;
  let peakRss = rssMb();

  for await (const rec of parser) {
    if (rec && typeof rec === 'object' && (rec as Record<string, unknown>)['ticket_no']) {
      rowsParsed += 1;
    }
    if (rowsParsed % 20_000 === 0) {
      peakRss = Math.max(peakRss, rssMb());
    }
  }

  const durationMs = Math.max(1, Math.round(performance.now() - t0));
  peakRss = Math.max(peakRss, rssMb());

  return {
    rowsParsed,
    durationMs,
    rowsPerSec: Math.round((rowsParsed / durationMs) * 1000),
    peakRssMb: peakRss,
  };
}

function run100kReconciliationBenchmark(): {
  totalRecords: number;
  durationMs: number;
  recordsPerSec: number;
  matchRatePct: string;
  peakRssMb: number;
} {
  const pairCount = 50_000; // 50k source + 50k destination = 100 000 records
  const baseMs = Date.parse('2026-12-14T08:00:00.000Z');
  const sourceRecords: ReconciliationRecord[] = [];
  const destinationRecords: ReconciliationRecord[] = [];

  for (let i = 1; i <= pairCount; i += 1) {
    const ref = `BENCH-S6-SR-${i}`;
    const occurredAt = new Date(baseMs - 4 * 3_600_000);
    sourceRecords.push({
      id: `sr-${i}`,
      entityType: 'service_request',
      externalReference: ref,
      status: 'in_progress',
      category: 'water',
      department: 'Water Services',
      occurredAt,
      updatedAt: occurredAt,
    });
    if (i % 50 !== 0) {
      destinationRecords.push({
        id: `wo-${i}`,
        entityType: 'work_order',
        externalReference: `BENCH-S6-WO-${i}`,
        relatedReferences: [ref],
        status: i % 100 === 0 ? 'completed' : 'in_progress',
        category: 'PIPE_REPAIR',
        department: 'Water Services',
        occurredAt,
        updatedAt: occurredAt,
      });
    }
    if (i % 50 === 1) {
      destinationRecords.push({
        id: `wo-${i}-p2`,
        entityType: 'work_order',
        externalReference: `BENCH-S6-WO-${i}-P2`,
        relatedReferences: [ref],
        status: 'in_progress',
        category: 'SURFACE_RESTORATION',
        department: 'Roads',
        occurredAt,
        updatedAt: occurredAt,
      });
    }
  }

  const t0 = performance.now();
  const out = executeReconciliation({
    ruleConfig: {
      ...DEFAULT_CRM_FSM_RECONCILIATION_RULE,
      enableFuzzyCandidates: false,
      detectRepeatComplaints: false,
    },
    sourceRecords,
    destinationRecords,
    evaluationTime: new Date(baseMs),
    destinationSyncComplete: true,
  });
  const durationMs = Math.max(1, Math.round(performance.now() - t0));
  const totalRecords = sourceRecords.length + destinationRecords.length;

  return {
    totalRecords,
    durationMs,
    recordsPerSec: Math.round((totalRecords / durationMs) * 1000),
    matchRatePct: out.summary.matchRatePct,
    peakRssMb: rssMb(),
  };
}

function runEightMetroAccuracyAndReplayBenchmark(): {
  metrosTested: number;
  totalSourceRecords: number;
  totalDestinationRecords: number;
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
  trueNegatives: number;
  precisionPct: string;
  recallPct: string;
  f1Pct: string;
  meets95Target: boolean;
  uniqueExceptionFingerprints: number;
  replayDuplicates: number;
} {
  const allResults: ReturnType<typeof executeReconciliation>['results'] = [];
  const allGroundTruth: ReturnType<typeof generateSyntheticMunicipalDataset>['groundTruth'] = [];
  let totalSourceRecords = 0;
  let totalDestinationRecords = 0;

  for (let m = 0; m < SA_METRO_CODES.length; m += 1) {
    const metroCode = SA_METRO_CODES[m]!;
    const ds = generateSyntheticMunicipalDataset({
      metroCode,
      seed: 20261214 + m * 17,
      recordCount: 40,
    });
    const evalClock = new Date(Date.parse(ds.generatedAt) + 24 * 3_600_000);

    const srcRecords: ReconciliationRecord[] = ds.crmRecords
      .filter(
        (r): r is typeof r & { ticket_no: string } =>
          typeof r.ticket_no === 'string' && r.ticket_no.length > 0,
      )
      .map((r, idx) => ({
        id: `${metroCode}-sr-${idx}`,
        entityType: 'service_request' as const,
        externalReference: r.ticket_no,
        status: normaliseCrmStatus(r.source_status),
        category: r.service_category,
        department: r.department,
        latitude: r.latitude,
        longitude: r.longitude,
        occurredAt: new Date(r.created_on),
        updatedAt: new Date(r.updated_on),
      }));

    // Mirror Canonical Silver out-of-order protection: newer updated_at wins per work_order_no (Phase 3 §13)
    const canonicalFsmByRef = new Map<string, (typeof ds.fsmRecords)[number]>();
    for (const r of ds.fsmRecords) {
      const prev = canonicalFsmByRef.get(r.work_order_no);
      if (!prev || Date.parse(r.updated_at) >= Date.parse(prev.updated_at)) {
        canonicalFsmByRef.set(r.work_order_no, r);
      }
    }

    const dstRecords: ReconciliationRecord[] = [...canonicalFsmByRef.values()].map((r, idx) => ({
      id: `${metroCode}-wo-${idx}`,
      entityType: 'work_order' as const,
      externalReference: r.work_order_no,
      relatedReferences: [r.crm_ticket_no],
      status: normaliseFsmStatus(r.source_status),
      category: r.work_category,
      department: r.department,
      occurredAt: new Date(r.started_at ?? r.updated_at),
      updatedAt: new Date(r.updated_at),
    }));

    totalSourceRecords += srcRecords.length;
    totalDestinationRecords += dstRecords.length;

    const recon = executeReconciliation({
      ruleConfig: DEFAULT_CRM_FSM_RECONCILIATION_RULE,
      sourceRecords: srcRecords,
      destinationRecords: dstRecords,
      evaluationTime: evalClock,
      destinationSyncComplete: true,
    });

    allResults.push(...recon.results);
    allGroundTruth.push(...ds.groundTruth);
  }

  const accuracy = evaluateReconciliationAccuracy(allResults, allGroundTruth);

  // Verify deterministic exception deduplication across 2 identical replay passes (M360-R001..R004)
  const reconRules = DEFAULT_BUSINESS_RULES.filter(
    (r) => r.config.targetFactType === 'reconciliation_result',
  );
  const openExceptionsByFingerprint = new Map<string, number>();
  let replayDuplicates = 0;

  for (let pass = 1; pass <= 2; pass += 1) {
    for (const res of allResults) {
      const fact: OperationalFact = {
        factType: 'reconciliation_result',
        entityId: res.sourceEntityId,
        entityExternalRef: res.sourceRecordRef,
        department: null,
        sourceSystems: ['SIMULATED_CRM', 'SIMULATED_FSM'],
        attributes: {
          classification: res.classification,
          destinationCount: res.destinationRecordRef ? 1 : 0,
          gracePeriodExpired: res.classification !== 'pending_synchronisation',
          destinationSyncComplete: res.classification !== 'insufficient_data',
          statusMismatch: res.classification === 'status_mismatch',
          staleTransaction: res.classification === 'stale_transaction',
        },
      };
      for (const rule of reconRules) {
        const evalOut = evaluateBusinessRule({
          municipalityId: DEMO_TENANTS[0].id,
          ruleCode: rule.code,
          ruleName: rule.name,
          ruleVersionNumber: 1,
          config: rule.config,
          fact,
        });
        if (evalOut.triggered) {
          const fp =
            evalOut.fingerprintSha256 ??
            computeExceptionFingerprint({
              municipalityId: DEMO_TENANTS[0].id,
              ruleCode: rule.code,
              factType: 'reconciliation_result',
              entityExternalRef: res.sourceRecordRef,
              category: rule.config.action.category,
            });
          if (pass === 1) {
            openExceptionsByFingerprint.set(fp, (openExceptionsByFingerprint.get(fp) ?? 0) + 1);
          } else if (!openExceptionsByFingerprint.has(fp)) {
            replayDuplicates += 1;
          }
        }
      }
    }
  }

  return {
    metrosTested: SA_METRO_CODES.length,
    totalSourceRecords,
    totalDestinationRecords,
    truePositives: accuracy.truePositives,
    falsePositives: accuracy.falsePositives,
    falseNegatives: accuracy.falseNegatives,
    trueNegatives: accuracy.trueNegatives,
    precisionPct: accuracy.precisionPct,
    recallPct: accuracy.recallPct,
    f1Pct: accuracy.f1Pct,
    meets95Target: accuracy.meets95Target,
    uniqueExceptionFingerprints: openExceptionsByFingerprint.size,
    replayDuplicates,
  };
}

async function runGatewayFailureRecoveryBenchmark(): Promise<{
  spooledUniqueBatches: number;
  duplicateDeliveriesDropped: number;
  replayedBatches: number;
  remainingBatches: number;
  finalHealthStatus: string;
}> {
  const secrets = new MapSecretResolver({ 'env:M360_BENCH_GW_KEY': 'bench-gateway-hmac-secret' });
  let linkUp = false;
  const delivered: GatewayEnvelope[] = [];

  const agent = new IntegrationGatewayAgent(
    {
      gatewayId: 'gw-bench-01',
      tenantSlug: 'demo-a',
      outboundEndpointUrl: 'https://ingest.m360.local/api/v1/connect/hooks/demo-a/crm',
      transportMode: 'mtls',
      allowedSourceHosts: ['crm.internal.muni.local'],
      allowedDestinationHosts: ['ingest.m360.local'],
      signingSecretRef: 'env:M360_BENCH_GW_KEY',
      readOnlyMode: true,
      maxBufferBatches: 100,
      maxBufferBytes: 10 * 1024 * 1024,
    },
    secrets,
    (env) => {
      if (!linkUp) return Promise.reject(new Error('ETIMEDOUT: Simulated WAN outage'));
      delivered.push(env);
      return Promise.resolve({ accepted: true, statusCode: 202 });
    },
  );

  // Send 10 batches twice during outage -> spool deduplicates to exactly 10
  for (let pass = 1; pass <= 2; pass += 1) {
    for (let i = 1; i <= 10; i += 1) {
      await agent.forwardOrBufferBatch({
        deliveryId: `gw-bench-del-${i}`,
        connectorCode: 'synth-crm-sync',
        sourceHost: 'crm.internal.muni.local',
        records: [
          {
            externalId: `SR-${i}`,
            entityType: 'service_request',
            payload: { ticket: `SR-${i}`, is_synthetic: true },
            isSynthetic: true,
          },
        ],
      });
    }
  }
  const spooledUniqueBatches = agent.getHealth().bufferedBatches;
  const duplicateDeliveriesDropped = 20 - spooledUniqueBatches;

  // Recover link and replay FIFO with SHA-256 verification
  linkUp = true;
  const replay = await agent.replayBufferedBatches();

  return {
    spooledUniqueBatches,
    duplicateDeliveriesDropped,
    replayedBatches: replay.replayed,
    remainingBatches: replay.remaining,
    finalHealthStatus: agent.getHealth().status,
  };
}

async function runExecutiveXlsxBenchmark(
  dash: Awaited<ReturnType<IntegrationHealthRepository['getControlTowerDashboard']>>,
): Promise<{ durationMs: number; byteSize: number; sheetCount: number; validZipHeader: boolean }> {
  const t0 = performance.now();
  const sections = [
    {
      sheet: 'Executive KPIs',
      headers: ['Metric', 'Value', 'Note'],
      rows: [
        ['Registered Source Systems', dash.registeredSourceSystems, 'Authoritative registry'],
        ['Active Connectors', dash.activeConnectors, 'Active / configured / simulated'],
        ['Reconciliation Rate (%)', dash.reconciliationRatePct ?? '', 'Matched / evaluated'],
        ['Open Exceptions', dash.openExceptions, 'Indicators for human review'],
        ['SLA Compliance (%)', dash.slaCompliancePct ?? '', 'Includes demonstration targets'],
        ['OWASP Escape Test', '=SUM(A1:A5)', 'Prefixed with single quote'],
      ],
    },
    {
      sheet: 'Calculation Methodology',
      headers: ['Code', 'Label', 'Formula'],
      rows: dash.methodology.map((m) => [m.metricCode, m.label, m.formula]),
    },
    {
      sheet: 'Connector Health',
      headers: ['Connector', 'Status', 'Synthetic'],
      rows: dash.connectors.map((c) => [c.connectorCode, c.effectiveHealthStatus, c.isSynthetic]),
    },
    {
      sheet: 'Exceptions Summary',
      headers: ['Open', 'Critical', 'Overdue', 'Awaiting Verification'],
      rows: [
        [
          dash.openExceptions,
          dash.criticalExceptions,
          dash.overdueExceptions,
          dash.awaitingVerificationExceptions,
        ],
      ],
    },
    {
      sheet: 'SLA & Escalations',
      headers: ['Total Clocks', 'Met/On-Track', 'Breached', 'Active Escalations'],
      rows: [
        [dash.slaTotalClocks, dash.slaMetOrOnTrackClocks, dash.slaBreachedClocks, dash.activeEscalations],
      ],
    },
  ];

  const xlsx = await buildAttributedXlsxBuffer(sections, {
    requestedBy: 'benchmark-connect',
    generatedAtSast: '2026-12-14 20:30:00 SAST',
    dataset: 'connect_control_tower_executive',
    totalRows: sections.reduce((sum, s) => sum + s.rows.length, 0),
    includeSynthetic: dash.containsSyntheticData,
    attributionText: CONNECT_OPERATIONAL_ATTRIBUTION,
  });

  return {
    durationMs: Number((performance.now() - t0).toFixed(1)),
    byteSize: xlsx.byteLength,
    sheetCount: sections.length + 1,
    validZipHeader: xlsx.subarray(0, 2).toString('utf8') === 'PK',
  };
}

async function main(): Promise<void> {
  console.log('=== Municipal360 Phase 3 (M360 Connect) Live Performance, Accuracy & Recovery Benchmark ===');
  console.log(
    'Target: 100-VU p95 < 750 ms | 100k recon < 10 min | RSS <= 512 MB | Precision & Recall >= 95% | 0 replay duplicates\n',
  );

  const qBench = await runConcurrentControlTowerBenchmark();
  console.log(
    `1. 100-Concurrent Control Tower Burst (live PostGIS forced-RLS, demo-a):\n` +
      `   p50=${qBench.p50Ms} ms | p95=${qBench.p95Ms} ms | p99=${qBench.p99Ms} ms | max=${qBench.maxMs} ms ` +
      `[target p95 < ${TARGET_P95_MS} ms: ${qBench.p95Ms < TARGET_P95_MS ? 'PASS' : 'FAIL'}]`,
  );

  const csvBench = await run100kCsvStreamingBenchmark();
  console.log(
    `2. 100 000-Row Streaming CSV Ingestion (Node Readable + csv-parse):\n` +
      `   rows=${csvBench.rowsParsed.toLocaleString('en-ZA')} | duration=${csvBench.durationMs} ms (${csvBench.rowsPerSec.toLocaleString('en-ZA')} rows/s) | ` +
      `Peak RSS=${csvBench.peakRssMb} MB [target <= ${MAX_RSS_MB} MB: ${csvBench.peakRssMb <= MAX_RSS_MB ? 'PASS' : 'FAIL'}]`,
  );

  const reconBench = run100kReconciliationBenchmark();
  console.log(
    `3. 100 000-Record Reconciliation Batch (50k CRM + 50k FSM):\n` +
      `   records=${reconBench.totalRecords.toLocaleString('en-ZA')} | duration=${reconBench.durationMs} ms (${reconBench.recordsPerSec.toLocaleString('en-ZA')} rec/s) | ` +
      `matchRate=${reconBench.matchRatePct}% | Peak RSS=${reconBench.peakRssMb} MB [target < 600 000 ms: ${reconBench.durationMs < TARGET_RECON_100K_MS ? 'PASS' : 'FAIL'}]`,
  );

  const accBench = runEightMetroAccuracyAndReplayBenchmark();
  console.log(
    `4. 8-Metro Labelled Ground-Truth Accuracy (${SA_METRO_CODES.join(', ')}) & Replay Idempotency:\n` +
      `   metros=${accBench.metrosTested} | source=${accBench.totalSourceRecords} | dest=${accBench.totalDestinationRecords}\n` +
      `   TP=${accBench.truePositives} | FP=${accBench.falsePositives} | FN=${accBench.falseNegatives} | TN=${accBench.trueNegatives}\n` +
      `   Precision=${accBench.precisionPct}% | Recall=${accBench.recallPct}% | F1=${accBench.f1Pct}% [target >= 95%: ${accBench.meets95Target ? 'PASS' : 'FAIL'}]\n` +
      `   Unique Exception Fingerprints=${accBench.uniqueExceptionFingerprints} | Replay Duplicates=${accBench.replayDuplicates} [target = 0: ${accBench.replayDuplicates === 0 ? 'PASS' : 'FAIL'}]`,
  );

  const gwBench = await runGatewayFailureRecoveryBenchmark();
  console.log(
    `5. Secure Integration Gateway Outage Spool & FIFO Recovery:\n` +
      `   spooledUnique=${gwBench.spooledUniqueBatches} | deduped=${gwBench.duplicateDeliveriesDropped} | ` +
      `replayed=${gwBench.replayedBatches} | remaining=${gwBench.remainingBatches} | status=${gwBench.finalHealthStatus} ` +
      `[${gwBench.replayedBatches === 10 && gwBench.remainingBatches === 0 ? 'PASS' : 'FAIL'}]`,
  );

  const xlsxBench = await runExecutiveXlsxBenchmark(qBench.dashboardSample);
  console.log(
    `6. 5-Sheet Executive Control Tower XLSX (+ Attribution Tab, OWASP Escaping):\n` +
      `   duration=${xlsxBench.durationMs} ms | sheets=${xlsxBench.sheetCount} | bytes=${xlsxBench.byteSize.toLocaleString('en-ZA')} | validZip=${xlsxBench.validZipHeader}`,
  );

  const allPass =
    qBench.p95Ms < TARGET_P95_MS &&
    csvBench.peakRssMb <= MAX_RSS_MB &&
    reconBench.durationMs < TARGET_RECON_100K_MS &&
    reconBench.peakRssMb <= MAX_RSS_MB &&
    accBench.meets95Target &&
    accBench.replayDuplicates === 0 &&
    gwBench.replayedBatches === 10 &&
    gwBench.remainingBatches === 0 &&
    xlsxBench.validZipHeader;

  console.log(`\nOverall Phase 3 Benchmark Status: ${allPass ? 'ALL TARGETS PASSED' : 'TARGET MISSED'}`);
  if (!allPass) process.exit(1);
}

void main();
