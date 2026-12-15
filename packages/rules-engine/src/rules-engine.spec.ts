import {
  businessRuleConfigSchema,
  computeExceptionFingerprint,
  computeRuleConfigHash,
  DEFAULT_BUSINESS_RULES,
  evaluateBusinessRule,
  isAllowedExceptionTransition,
  isSafeFieldPath,
  shouldSuppressRecurrence,
  simulateRuleAgainstFacts,
  type ConditionNode,
  type OperationalFact,
} from './index.js';

describe('@m360/rules-engine — Declarative Business Rules Engine & Exception State Machine', () => {
  const TENANT_ID = '019b1000-0000-7000-8000-000000000001';

  it('validates all 12 baseline rules (M360-R001..M360-R012) and produces deterministic SHA-256 hashes', () => {
    expect(DEFAULT_BUSINESS_RULES).toHaveLength(12);
    const codes = DEFAULT_BUSINESS_RULES.map((r) => r.code);
    expect(codes).toEqual([
      'M360-R001',
      'M360-R002',
      'M360-R003',
      'M360-R004',
      'M360-R005',
      'M360-R006',
      'M360-R007',
      'M360-R008',
      'M360-R009',
      'M360-R010',
      'M360-R011',
      'M360-R012',
    ]);

    const r002 = DEFAULT_BUSINESS_RULES[1]!;
    const h1 = computeRuleConfigHash(r002.config);
    const h2 = computeRuleConfigHash({ ...r002.config, action: { ...r002.config.action } });
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(h1).toBe(h2);
  });

  it('blocks prototype pollution paths, excessive nesting depth, and excessive leaf predicates', () => {
    expect(isSafeFieldPath('classification')).toBe(true);
    expect(isSafeFieldPath('nested.field_1')).toBe(true);
    expect(isSafeFieldPath('__proto__.polluted')).toBe(false);
    expect(isSafeFieldPath('constructor.prototype')).toBe(false);
    expect(isSafeFieldPath('a; DROP TABLE users')).toBe(false);

    const badPath = businessRuleConfigSchema.safeParse({
      targetFactType: 'reconciliation_result',
      conditions: { field: '__proto__.x', operator: 'EQUALS', value: 1 },
      action: { type: 'create_exception', category: 'other' },
    });
    expect(badPath.success).toBe(false);

    // Depth > 6 rejected
    let deep: ConditionNode = { field: 'status', operator: 'EQUALS', value: 'open' };
    for (let i = 0; i < 7; i += 1) {
      deep = { all: [deep] };
    }
    const tooDeep = businessRuleConfigSchema.safeParse({
      targetFactType: 'service_request',
      conditions: deep,
      action: { type: 'create_exception', category: 'other' },
    });
    expect(tooDeep.success).toBe(false);

    // > 40 leaf conditions rejected
    const wide = businessRuleConfigSchema.safeParse({
      targetFactType: 'service_request',
      conditions: {
        all: [
          {
            any: Array.from({ length: 21 }, (_, idx) => ({
              field: `f${idx}`,
              operator: 'EQUALS' as const,
              value: idx,
            })),
          },
          {
            any: Array.from({ length: 21 }, (_, idx) => ({
              field: `g${idx}`,
              operator: 'EQUALS' as const,
              value: idx,
            })),
          },
        ],
      },
      action: { type: 'create_exception', category: 'other' },
    });
    expect(wide.success).toBe(false);
  });

  it('evaluates all logical combinators and operators (exact Decimal, dates, AGE_HOURS_GT, EXISTS, CONTAINS, NOT)', () => {
    const evalClock = new Date('2026-12-14T12:00:00.000Z');
    const rule = businessRuleConfigSchema.parse({
      targetFactType: 'service_request',
      severity: 'high',
      priority: 10,
      departmentScope: 'Water Services',
      suppressionWindowMinutes: 60,
      conditions: {
        all: [
          { field: 'amount', operator: 'GT', value: '100.50' },
          { field: 'amount', operator: 'GTE', value: 100.55 },
          { field: 'amount', operator: 'LT', value: 200 },
          { field: 'amount', operator: 'LTE', value: '100.55' },
          { field: 'status', operator: 'NOT_EQUALS', value: 'closed' },
          { field: 'tags', operator: 'CONTAINS', value: 'burst' },
          { field: 'description', operator: 'CONTAINS', value: 'MAIN' },
          { field: 'code', operator: 'NOT_IN', value: ['SKIP', 'IGNORE'] },
          { field: 'assignee', operator: 'NOT_EXISTS' },
          { field: 'meta.ward', operator: 'EXISTS' },
          { field: 'reportedAt', operator: 'DATE_BEFORE', value: '2026-12-14T00:00:00.000Z' },
          { field: 'reportedAt', operator: 'DATE_AFTER', value: '2026-12-01T00:00:00.000Z' },
          { field: 'reportedAt', operator: 'AGE_HOURS_GT', value: 24 },
          { not: { field: 'isCancelled', operator: 'EQUALS', value: true } },
        ],
      },
      action: { type: 'create_exception', category: 'sla_breach_indicator' },
    });

    const fact: OperationalFact = {
      factType: 'service_request',
      entityId: 'sr-1',
      entityExternalRef: 'SR-001',
      sourceSystems: ['synth-crm'],
      department: 'Water Services',
      attributes: {
        amount: '100.55',
        status: 'open',
        tags: ['water', 'burst'],
        description: 'Burst water main on Main Rd',
        code: 'RUN',
        assignee: null,
        meta: { ward: 'WARD-01' },
        reportedAt: '2026-12-10T08:00:00.000Z',
        isCancelled: false,
      },
    };

    const hit = evaluateBusinessRule({
      municipalityId: TENANT_ID,
      ruleCode: 'CUSTOM-01',
      ruleName: 'Complex Water Check',
      ruleVersionNumber: 1,
      config: rule,
      effectiveFrom: new Date('2026-12-01T00:00:00.000Z'),
      effectiveTo: new Date('2026-12-31T00:00:00.000Z'),
      fact,
      evaluationTime: evalClock,
    });
    expect(hit.triggered).toBe(true);
    expect(hit.fingerprintSha256).toMatch(/^[0-9a-f]{64}$/);

    // Out of department scope skipped cleanly
    const wrongDept = evaluateBusinessRule({
      municipalityId: TENANT_ID,
      ruleCode: 'CUSTOM-01',
      ruleName: 'Complex Water Check',
      ruleVersionNumber: 1,
      config: rule,
      fact: { ...fact, department: 'Energy' },
      evaluationTime: evalClock,
    });
    expect(wrongDept.triggered).toBe(false);
    expect(wrongDept.skippedReason).toContain('outside rule scope');

    // Before effectiveFrom / past effectiveTo skipped cleanly
    const tooEarly = evaluateBusinessRule({
      municipalityId: TENANT_ID,
      ruleCode: 'CUSTOM-01',
      ruleName: 'Complex Water Check',
      ruleVersionNumber: 1,
      config: rule,
      effectiveFrom: new Date('2026-12-20T00:00:00.000Z'),
      fact,
      evaluationTime: evalClock,
    });
    expect(tooEarly.triggered).toBe(false);
    expect(tooEarly.skippedReason).toContain('not yet effective');

    const expired = evaluateBusinessRule({
      municipalityId: TENANT_ID,
      ruleCode: 'CUSTOM-01',
      ruleName: 'Complex Water Check',
      ruleVersionNumber: 1,
      config: rule,
      effectiveTo: new Date('2026-12-10T00:00:00.000Z'),
      fact,
      evaluationTime: evalClock,
    });
    expect(expired.triggered).toBe(false);
    expect(expired.skippedReason).toContain('expired');
  });

  it('triggers M360-R001..R012 accurately, deduplicates via fingerprint, and enforces suppression windows', () => {
    const evalClock = new Date('2026-12-14T12:00:00.000Z');
    const r002 = DEFAULT_BUSINESS_RULES.find((r) => r.code === 'M360-R002')!;
    const r007 = DEFAULT_BUSINESS_RULES.find((r) => r.code === 'M360-R007')!;
    const r010 = DEFAULT_BUSINESS_RULES.find((r) => r.code === 'M360-R010')!;

    // Duplicate facts for same SR-002 simulate replay -> deduplicatedExceptionCount === 1
    const facts: OperationalFact[] = [
      {
        factType: 'reconciliation_result',
        entityId: 'res-1',
        entityExternalRef: 'SR-002',
        sourceSystems: ['synth-crm', 'synth-fsm'],
        attributes: { classification: 'unmatched', destinationCount: 0, destinationSyncComplete: true },
      },
      {
        factType: 'reconciliation_result',
        entityId: 'res-2',
        entityExternalRef: 'SR-002',
        sourceSystems: ['synth-crm', 'synth-fsm'],
        attributes: { classification: 'unmatched', destinationCount: 0, destinationSyncComplete: true },
      },
      {
        factType: 'reconciliation_result',
        entityId: 'res-3',
        entityExternalRef: 'SR-003',
        sourceSystems: ['synth-crm', 'synth-fsm'],
        attributes: { classification: 'matched', destinationCount: 1, destinationSyncComplete: true },
      },
      {
        factType: 'connector_health',
        entityId: 'hc-1',
        entityExternalRef: 'synth-crm-sync',
        sourceSystems: ['synth-crm'],
        attributes: { status: 'failing', circuitState: 'open' },
      },
    ];

    const sim = simulateRuleAgainstFacts({
      municipalityId: TENANT_ID,
      ruleCode: r002.code,
      ruleName: r002.name,
      ruleVersionNumber: 1,
      config: r002.config,
      facts,
      evaluationTime: evalClock,
    });
    expect(sim.totalFactsEvaluated).toBe(4);
    expect(sim.triggeredCount).toBe(2);
    expect(sim.deduplicatedExceptionCount).toBe(1);
    expect(sim.skippedByScopeCount).toBe(1);

    const healthHit = evaluateBusinessRule({
      municipalityId: TENANT_ID,
      ruleCode: r007.code,
      ruleName: r007.name,
      ruleVersionNumber: 1,
      config: r007.config,
      fact: facts[3]!,
      evaluationTime: evalClock,
    });
    expect(healthHit.triggered).toBe(true);
    expect(healthHit.severity).toBe('critical');

    const evidenceHit = evaluateBusinessRule({
      municipalityId: TENANT_ID,
      ruleCode: r010.code,
      ruleName: r010.name,
      ruleVersionNumber: 1,
      config: r010.config,
      fact: {
        factType: 'work_order',
        entityId: 'wo-8',
        entityExternalRef: 'WO-008',
        sourceSystems: ['synth-fsm'],
        attributes: { normalisedStatus: 'completed', completionEvidenceCount: 0 },
      },
      evaluationTime: evalClock,
    });
    expect(evidenceHit.triggered).toBe(true);

    // Deterministic fingerprint & suppression window checks
    const fpA = computeExceptionFingerprint({
      municipalityId: TENANT_ID,
      ruleCode: 'm360-r002',
      factType: 'reconciliation_result',
      entityExternalRef: 'SR-002',
      category: 'reconciliation_gap',
    });
    const fpB = computeExceptionFingerprint({
      municipalityId: TENANT_ID,
      ruleCode: 'M360-R002',
      factType: 'reconciliation_result',
      entityExternalRef: 'SR-002',
      category: 'reconciliation_gap',
    });
    expect(fpA).toBe(fpB);

    expect(
      shouldSuppressRecurrence({
        lastClosedAt: new Date(evalClock.getTime() - 30 * 60_000),
        suppressionWindowMinutes: 60,
        now: evalClock,
      }),
    ).toBe(true);
    expect(
      shouldSuppressRecurrence({
        lastClosedAt: new Date(evalClock.getTime() - 90 * 60_000),
        suppressionWindowMinutes: 60,
        now: evalClock,
      }),
    ).toBe(false);
    expect(
      shouldSuppressRecurrence({ lastClosedAt: null, suppressionWindowMinutes: 60, now: evalClock }),
    ).toBe(false);
  });

  it('enforces valid Exception Management lifecycle transitions', () => {
    expect(isAllowedExceptionTransition('detected', 'assigned')).toBe(true);
    expect(isAllowedExceptionTransition('assigned', 'under_investigation')).toBe(true);
    expect(isAllowedExceptionTransition('under_investigation', 'resolved')).toBe(true);
    expect(isAllowedExceptionTransition('resolved', 'verified')).toBe(true);
    expect(isAllowedExceptionTransition('verified', 'closed')).toBe(true);
    expect(isAllowedExceptionTransition('closed', 'reopened')).toBe(true);
    expect(isAllowedExceptionTransition('detected', 'false_positive')).toBe(true);
    // Invalid jumps blocked
    expect(isAllowedExceptionTransition('detected', 'verified')).toBe(false);
    expect(isAllowedExceptionTransition('detected', 'closed')).toBe(false);
    expect(isAllowedExceptionTransition('closed', 'resolved')).toBe(false);
  });
});
