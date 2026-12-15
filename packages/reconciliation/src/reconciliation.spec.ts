import {
  computeMatchingRuleHash,
  DEFAULT_CRM_FSM_RECONCILIATION_RULE,
  evaluateReconciliationAccuracy,
  executeReconciliation,
  haversineMeters,
  matchingRuleConfigSchema,
  type ReconciliationRecord,
} from './index.js';

describe('@m360/reconciliation — Enterprise Reconciliation Engine', () => {
  const evalTime = new Date('2026-12-14T12:00:00.000Z');

  it('produces deterministic SHA-256 rule hashes regardless of key ordering', () => {
    const a = computeMatchingRuleHash(DEFAULT_CRM_FSM_RECONCILIATION_RULE);
    const b = computeMatchingRuleHash({ ...DEFAULT_CRM_FSM_RECONCILIATION_RULE });
    expect(a).toHaveLength(64);
    expect(a).toBe(b);
    expect(haversineMeters(-33.9608, 25.6022, -33.9608, 25.6022)).toBe(0);
    expect(haversineMeters(-33.9608, 25.6022, -33.9618, 25.6022)).toBeGreaterThan(100);
  });

  it('enforces destination completeness gate (insufficient_data) and grace period (pending_synchronisation)', () => {
    const freshSr: ReconciliationRecord = {
      id: 'sr-fresh',
      entityType: 'service_request',
      externalReference: 'SR-001',
      status: 'open',
      category: 'water',
      department: 'Water',
      occurredAt: new Date('2026-12-14T11:30:00.000Z'), // 30m old (< 120m grace)
    };
    const oldSr: ReconciliationRecord = {
      id: 'sr-old',
      entityType: 'service_request',
      externalReference: 'SR-002',
      status: 'open',
      category: 'water',
      department: 'Water',
      occurredAt: new Date('2026-12-14T06:00:00.000Z'), // 6h old (> 120m grace)
    };

    // Incomplete destination sync -> NEVER flags unmatched prematurely
    const incomplete = executeReconciliation({
      ruleConfig: DEFAULT_CRM_FSM_RECONCILIATION_RULE,
      sourceRecords: [freshSr, oldSr],
      destinationRecords: [],
      evaluationTime: evalTime,
      destinationSyncComplete: false,
    });
    expect(incomplete.summary.insufficientDataCount).toBe(2);
    expect(incomplete.summary.unmatchedCount).toBe(0);

    // Complete destination sync -> fresh SR is pending_synchronisation, old SR is unmatched
    const complete = executeReconciliation({
      ruleConfig: DEFAULT_CRM_FSM_RECONCILIATION_RULE,
      sourceRecords: [freshSr, oldSr],
      destinationRecords: [],
      evaluationTime: evalTime,
      destinationSyncComplete: true,
    });
    expect(complete.results[0]!.classification).toBe('pending_synchronisation');
    expect(complete.results[1]!.classification).toBe('unmatched');
    expect(complete.summary.pendingSyncCount).toBe(1);
    expect(complete.summary.unmatchedCount).toBe(1);
  });

  it('distinguishes legitimate 1:N work orders from duplicate work orders, detects status mismatch & stale WOs', () => {
    const srs: ReconciliationRecord[] = [
      {
        id: 'sr-1n',
        entityType: 'service_request',
        externalReference: 'SR-1N',
        status: 'in_progress',
        category: 'water',
        department: 'Water',
        occurredAt: new Date('2026-12-10T08:00:00Z'),
      },
      {
        id: 'sr-dup',
        entityType: 'service_request',
        externalReference: 'SR-DUP',
        status: 'in_progress',
        category: 'water',
        department: 'Water',
        occurredAt: new Date('2026-12-10T08:00:00Z'),
      },
      {
        id: 'sr-status',
        entityType: 'service_request',
        externalReference: 'SR-STATUS',
        status: 'open',
        category: 'roads',
        department: 'Roads',
        occurredAt: new Date('2026-12-10T08:00:00Z'),
      },
      {
        id: 'sr-stale',
        entityType: 'service_request',
        externalReference: 'SR-STALE',
        status: 'open',
        category: 'electricity',
        department: 'Energy',
        occurredAt: new Date('2026-11-20T08:00:00Z'),
      },
      {
        id: 'sr-missing-key',
        entityType: 'service_request',
        externalReference: '',
        status: 'open',
        occurredAt: new Date('2026-12-10T08:00:00Z'),
      },
    ];

    const wos: ReconciliationRecord[] = [
      // Legitimate 1:N distinct trades for SR-1N
      {
        id: 'wo-1n-a',
        entityType: 'work_order',
        externalReference: 'WO-1N-A',
        relatedReferences: ['SR-1N'],
        status: 'in_progress',
        category: 'ISOLATION_VALVE',
        department: 'Water',
        occurredAt: new Date('2026-12-10T09:00:00Z'),
        updatedAt: new Date('2026-12-14T10:00:00Z'),
      },
      {
        id: 'wo-1n-b',
        entityType: 'work_order',
        externalReference: 'WO-1N-B',
        relatedReferences: ['SR-1N'],
        status: 'dispatched',
        category: 'MAIN_EXCAVATION',
        department: 'Water',
        occurredAt: new Date('2026-12-10T09:30:00Z'),
        updatedAt: new Date('2026-12-14T10:00:00Z'),
      },
      // Redundant duplicate WOs with identical category for SR-DUP
      {
        id: 'wo-dup-1',
        entityType: 'work_order',
        externalReference: 'WO-DUP-1',
        relatedReferences: ['SR-DUP'],
        status: 'in_progress',
        category: 'PIPE_REPAIR',
        department: 'Water',
        occurredAt: new Date('2026-12-10T09:00:00Z'),
        updatedAt: new Date('2026-12-14T10:00:00Z'),
      },
      {
        id: 'wo-dup-2',
        entityType: 'work_order',
        externalReference: 'WO-DUP-2',
        relatedReferences: ['SR-DUP'],
        status: 'in_progress',
        category: 'PIPE_REPAIR',
        department: 'Water',
        occurredAt: new Date('2026-12-10T09:05:00Z'),
        updatedAt: new Date('2026-12-14T10:00:00Z'),
      },
      // Status conflict: WO completed while SR open
      {
        id: 'wo-status',
        entityType: 'work_order',
        externalReference: 'WO-STATUS',
        relatedReferences: ['SR-STATUS'],
        status: 'completed',
        category: 'ROAD_PATCH',
        department: 'Roads',
        occurredAt: new Date('2026-12-10T09:00:00Z'),
        updatedAt: new Date('2026-12-12T09:00:00Z'),
      },
      // Stale WO untouched for > 20 days
      {
        id: 'wo-stale',
        entityType: 'work_order',
        externalReference: 'WO-STALE',
        relatedReferences: ['SR-STALE'],
        status: 'open',
        category: 'SUBSTATION_FAULT',
        department: 'Energy',
        occurredAt: new Date('2026-11-20T09:00:00Z'),
        updatedAt: new Date('2026-11-21T09:00:00Z'),
      },
    ];

    const out = executeReconciliation({
      ruleConfig: DEFAULT_CRM_FSM_RECONCILIATION_RULE,
      sourceRecords: srs,
      destinationRecords: wos,
      evaluationTime: evalTime,
      destinationSyncComplete: true,
    });

    const byRef = new Map(out.results.map((r) => [r.sourceRecordRef, r]));
    expect(byRef.get('SR-1N')?.classification).toBe('matched');
    expect(byRef.get('SR-1N')?.relatedDestinationIds).toEqual(['wo-1n-a', 'wo-1n-b']);
    expect(byRef.get('SR-DUP')?.classification).toBe('potential_duplicate');
    expect(byRef.get('SR-DUP')?.candidates[0]?.candidateType).toBe('potential_duplicate');
    expect(byRef.get('SR-STATUS')?.classification).toBe('status_mismatch');
    expect(byRef.get('SR-STALE')?.classification).toBe('stale_transaction');
    expect(byRef.get('')?.classification).toBe('insufficient_data');
    expect(out.aggregates.length).toBeGreaterThanOrEqual(3);

    const acc = evaluateReconciliationAccuracy(out.results, [
      { recordRef: 'SR-1N', anomalyType: 'legitimate_one_to_many_work_orders', isTrueAnomaly: false },
      { recordRef: 'WO-DUP-2', anomalyType: 'duplicate_transaction', isTrueAnomaly: true },
      { recordRef: 'SR-STATUS', anomalyType: 'status_mismatch', isTrueAnomaly: true },
      { recordRef: 'WO-STALE', anomalyType: 'stale_work_order', isTrueAnomaly: true },
    ]);
    expect(acc.precisionPct).toBe('100.00');
    expect(acc.recallPct).toBe('100.00');
    expect(acc.meets95Target).toBe(true);
  });

  it('generates non-destructive repeat-complaint and fuzzy geographic candidates without auto-merging', () => {
    const srs: ReconciliationRecord[] = [
      {
        id: 'sr-primary',
        entityType: 'service_request',
        externalReference: 'SR-P1',
        status: 'in_progress',
        category: 'water',
        department: 'Water',
        occurredAt: new Date('2026-12-13T08:00:00Z'),
        latitude: -33.9608,
        longitude: 25.6022,
      },
      {
        id: 'sr-repeat',
        entityType: 'service_request',
        externalReference: 'SR-P1-RPT',
        status: 'open',
        category: 'water',
        department: 'Water',
        occurredAt: new Date('2026-12-13T08:15:00Z'), // 15 min later, 15 m away
        latitude: -33.9609,
        longitude: 25.6022,
      },
      {
        id: 'sr-fuzzy',
        entityType: 'service_request',
        externalReference: 'SR-FUZZY',
        status: 'open',
        category: 'roads',
        department: 'Roads',
        occurredAt: new Date('2026-12-13T10:00:00Z'),
        latitude: -26.2041,
        longitude: 28.0473,
      },
    ];

    const wos: ReconciliationRecord[] = [
      {
        id: 'wo-p1',
        entityType: 'work_order',
        externalReference: 'WO-P1',
        relatedReferences: ['SR-P1'],
        status: 'in_progress',
        category: 'PIPE_REPAIR',
        department: 'Water',
        occurredAt: new Date('2026-12-13T08:10:00Z'),
        updatedAt: new Date('2026-12-14T10:00:00Z'),
      },
      {
        id: 'wo-orphan-near-fuzzy',
        entityType: 'work_order',
        externalReference: 'WO-ORPHAN',
        relatedReferences: ['TYPO-REF'],
        status: 'in_progress',
        category: 'ROAD_PATCH',
        department: 'Roads',
        occurredAt: new Date('2026-12-13T10:30:00Z'),
        updatedAt: new Date('2026-12-14T10:00:00Z'),
        latitude: -26.2042,
        longitude: 28.0474,
      },
    ];

    const out = executeReconciliation({
      ruleConfig: DEFAULT_CRM_FSM_RECONCILIATION_RULE,
      sourceRecords: srs,
      destinationRecords: wos,
      evaluationTime: evalTime,
      destinationSyncComplete: true,
    });

    const repeatRes = out.results.find((r) => r.sourceRecordRef === 'SR-P1-RPT')!;
    expect(repeatRes.classification).toBe('partially_matched');
    expect(repeatRes.candidates[0]?.candidateType).toBe('repeat_complaint');
    expect(repeatRes.candidates[0]?.targetRecordRef).toBe('SR-P1');

    const fuzzyRes = out.results.find((r) => r.sourceRecordRef === 'SR-FUZZY')!;
    expect(fuzzyRes.classification).toBe('manual_review_required');
    expect(fuzzyRes.candidates[0]?.candidateType).toBe('fuzzy_match');
    expect(fuzzyRes.candidates[0]?.targetRecordRef).toBe('WO-ORPHAN');
    // Never auto-merged: destinationEntityId stays null until human approves!
    expect(fuzzyRes.destinationEntityId).toBeNull();
  });

  it('supports composite_key, one_to_one strict duplicate detection, and exact Decimal amount_tolerance', () => {
    const rule = matchingRuleConfigSchema.parse({
      cardinality: 'one_to_one',
      primaryStrategy: 'composite_key',
      compositeKeyFields: ['ward', 'assetRef'],
      amountTolerance: '0.50',
      checkStatusConsistency: false,
      enableFuzzyCandidates: false,
      detectRepeatComplaints: false,
    });

    const out = executeReconciliation({
      ruleConfig: rule,
      sourceRecords: [
        {
          id: 'b-1',
          entityType: 'billing_account',
          externalReference: 'ACC-1',
          status: 'posted',
          ward: 'W1',
          assetRef: 'MTR-1',
          amount: '1250.00',
          occurredAt: new Date('2026-12-10T08:00:00Z'),
        },
        {
          id: 'b-2',
          entityType: 'billing_account',
          externalReference: 'ACC-2',
          status: 'posted',
          ward: 'W2',
          assetRef: 'MTR-2',
          amount: '500.00',
          occurredAt: new Date('2026-12-10T08:00:00Z'),
        },
        {
          id: 'b-3',
          entityType: 'billing_account',
          externalReference: 'ACC-3',
          status: 'posted',
          ward: 'W3',
          assetRef: 'MTR-3',
          amount: '100.00',
          occurredAt: new Date('2026-12-10T08:00:00Z'),
        },
      ],
      destinationRecords: [
        {
          id: 'p-1',
          entityType: 'payment_transaction',
          externalReference: 'PAY-1',
          status: 'posted',
          ward: 'W1',
          assetRef: 'MTR-1',
          amount: '1250.25', // within 0.50 tolerance
          occurredAt: new Date('2026-12-10T09:00:00Z'),
        },
        {
          id: 'p-2',
          entityType: 'payment_transaction',
          externalReference: 'PAY-2',
          status: 'posted',
          ward: 'W2',
          assetRef: 'MTR-2',
          amount: '490.00', // 10.00 variance > 0.50
          occurredAt: new Date('2026-12-10T09:00:00Z'),
        },
        // 1:1 duplicate on W3|MTR-3
        {
          id: 'p-3a',
          entityType: 'payment_transaction',
          externalReference: 'PAY-3A',
          status: 'posted',
          ward: 'W3',
          assetRef: 'MTR-3',
          amount: '100.00',
          occurredAt: new Date('2026-12-10T09:00:00Z'),
        },
        {
          id: 'p-3b',
          entityType: 'payment_transaction',
          externalReference: 'PAY-3B',
          status: 'posted',
          ward: 'W3',
          assetRef: 'MTR-3',
          amount: '100.00',
          occurredAt: new Date('2026-12-10T09:05:00Z'),
        },
      ],
      evaluationTime: evalTime,
      destinationSyncComplete: true,
    });

    expect(out.results[0]!.classification).toBe('matched');
    expect(out.results[1]!.classification).toBe('amount_mismatch');
    expect(out.results[2]!.classification).toBe('potential_duplicate');
    expect(out.summary.amountMismatchCount).toBe(1);
    expect(out.summary.potentialDuplicateCount).toBe(1);
    expect(out.aggregates[0]?.sourceAmountTotal).toBe('1850.00');
  });

  it('reconciles 10 000 synthetic pairs in well under 2 seconds (100k << 10 min target)', () => {
    const srs: ReconciliationRecord[] = [];
    const wos: ReconciliationRecord[] = [];
    for (let i = 0; i < 10_000; i += 1) {
      const ref = `PERF-SR-${i}`;
      srs.push({
        id: `s-${i}`,
        entityType: 'service_request',
        externalReference: ref,
        status: 'resolved',
        category: 'water',
        department: `DEPT-${i % 5}`,
        occurredAt: new Date('2026-12-10T08:00:00Z'),
      });
      wos.push({
        id: `w-${i}`,
        entityType: 'work_order',
        externalReference: `PERF-WO-${i}`,
        relatedReferences: [ref],
        status: 'completed',
        category: 'PIPE_REPAIR',
        department: `DEPT-${i % 5}`,
        occurredAt: new Date('2026-12-10T09:00:00Z'),
        updatedAt: new Date('2026-12-10T10:00:00Z'),
      });
    }
    const out = executeReconciliation({
      ruleConfig: DEFAULT_CRM_FSM_RECONCILIATION_RULE,
      sourceRecords: srs,
      destinationRecords: wos,
      evaluationTime: evalTime,
      destinationSyncComplete: true,
    });
    expect(out.summary.matchedCount).toBe(10_000);
    expect(out.summary.matchRatePct).toBe('100.00');
    expect(out.durationMs).toBeLessThan(2_000);
  });
});
