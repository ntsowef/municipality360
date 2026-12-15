import {
  addSlaMinutes,
  computeEffectiveElapsedSlaMinutes,
  computeEscalationDedupeKey,
  computeSlaPolicyConfigHash,
  computeWorkflowConfigHash,
  DEFAULT_ESCALATION_POLICY_TEMPLATES,
  DEFAULT_SLA_POLICY_TEMPLATES,
  DEFAULT_WORKFLOW_TEMPLATES,
  evaluateSlaClock,
  evaluateWorkflowTransition,
  getAvailableWorkflowTransitions,
  getSouthAfricanPublicHolidays,
  planEscalationsWithFloodSuppression,
  slaCalendarConfigSchema,
  slaPolicyConfigSchema,
  workflowDefinitionConfigSchema,
  type EscalationCandidate,
} from './index.js';

describe('@m360/workflow-engine (Workflow, SLA & Escalation Engine)', () => {
  it('validates baseline workflow templates and rejects invalid state graphs', () => {
    for (const tpl of DEFAULT_WORKFLOW_TEMPLATES) {
      const parsed = workflowDefinitionConfigSchema.parse(tpl.config);
      const hash1 = computeWorkflowConfigHash(parsed);
      const hash2 = computeWorkflowConfigHash(parsed);
      expect(hash1).toMatch(/^[0-9a-f]{64}$/);
      expect(hash1).toBe(hash2);
    }

    // Missing initial state, missing terminal state, unknown transition target, duplicate state
    const bad = workflowDefinitionConfigSchema.safeParse({
      entityType: 'exception',
      states: [
        { stateCode: 'open', displayName: 'Open', isInitial: false, isTerminal: false },
        { stateCode: 'open', displayName: 'Dup Open', isInitial: false, isTerminal: false },
      ],
      transitions: [
        {
          actionCode: 'finish',
          displayName: 'Finish',
          fromStateCode: 'missing_from',
          toStateCode: 'missing_to',
          requiredRoles: ['tenant_admin'],
        },
        {
          actionCode: 'finish',
          displayName: 'Dup Finish',
          fromStateCode: 'missing_from',
          toStateCode: 'missing_to',
          requiredRoles: ['tenant_admin'],
        },
      ],
    });
    expect(bad.success).toBe(false);
    if (!bad.success) {
      expect(bad.error.issues.length).toBeGreaterThanOrEqual(5);
    }
  });

  it('enforces backend workflow transition guards: roles, evidence, approval, required fields, and SoD', () => {
    const excWf = DEFAULT_WORKFLOW_TEMPLATES.find((t) => t.code === 'exception-default');
    expect(excWf).toBeDefined();
    if (!excWf) return;

    // 1. Illegal transition from detected -> close
    const illegal = evaluateWorkflowTransition({
      config: excWf.config,
      currentStateCode: 'detected',
      actionCode: 'close',
      actorSubject: 'admin-1',
      actorRoles: ['tenant_admin'],
    });
    expect(illegal.allowed).toBe(false);
    expect(illegal.violations[0]?.code).toBe('INVALID_STATE_TRANSITION');
    expect(illegal.allowedActionsFromCurrentState).toContain('assign');

    // 2. Role violation & missing required field on assign
    const badRole = evaluateWorkflowTransition({
      config: excWf.config,
      currentStateCode: 'detected',
      actionCode: 'assign',
      actorSubject: 'viewer-1',
      actorRoles: ['research_viewer'],
      payloadFields: {},
    });
    expect(badRole.allowed).toBe(false);
    expect(badRole.violations.map((v) => v.code)).toEqual(
      expect.arrayContaining(['ROLE_NOT_AUTHORISED', 'REQUIRED_FIELD_MISSING']),
    );

    // 3. Valid transition into action_required signals SLA pause
    const pauseTr = evaluateWorkflowTransition({
      config: excWf.config,
      currentStateCode: 'under_investigation',
      actionCode: 'request_action',
      actorSubject: 'inv-1',
      actorRoles: ['analyst'],
      assignedTo: 'inv-1',
      payloadFields: { note: 'Awaiting fleet depot evidence' },
    });
    expect(pauseTr.allowed).toBe(true);
    expect(pauseTr.nextStateCode).toBe('action_required');
    expect(pauseTr.slaShouldPause).toBe(true);
    expect(pauseTr.previousStateWasPaused).toBe(false);

    // 4. Resolve requires evidence
    const noEv = evaluateWorkflowTransition({
      config: excWf.config,
      currentStateCode: 'under_investigation',
      actionCode: 'resolve',
      actorSubject: 'inv-1',
      actorRoles: ['analyst'],
      assignedTo: 'inv-1',
      evidenceRefs: [],
      payloadFields: { note: 'Fixed' },
    });
    expect(noEv.allowed).toBe(false);
    expect(noEv.violations.map((v) => v.code)).toContain('EVIDENCE_REQUIRED');

    // 5. Verify enforces Segregation of Duties + explicit approval
    const selfVerify = evaluateWorkflowTransition({
      config: excWf.config,
      currentStateCode: 'resolved',
      actionCode: 'verify_resolution',
      actorSubject: 'inv-1',
      actorRoles: ['tenant_admin'],
      priorActors: ['inv-1'],
      approvalConfirmed: false,
      approvedBy: 'inv-1',
      payloadFields: { note: 'Trying to self verify' },
    });
    expect(selfVerify.allowed).toBe(false);
    expect(selfVerify.violations.map((v) => v.code)).toEqual(
      expect.arrayContaining(['SEGREGATION_OF_DUTIES', 'APPROVAL_REQUIRED']),
    );

    // 6. Independent verifier with explicit approval succeeds
    const validVerify = evaluateWorkflowTransition({
      config: excWf.config,
      currentStateCode: 'resolved',
      actionCode: 'verify_resolution',
      actorSubject: 'auditor-2',
      actorRoles: ['auditor'],
      priorActors: ['inv-1'],
      approvalConfirmed: true,
      approvedBy: 'auditor-2',
      payloadFields: { note: 'Independently checked evidence EVD-01' },
    });
    expect(validVerify.allowed).toBe(true);
    expect(validVerify.nextStateCode).toBe('verified');

    // 7. Available transitions hides SoD-blocked transitions for prior actor
    const availForInv = getAvailableWorkflowTransitions({
      config: excWf.config,
      currentStateCode: 'resolved',
      actorSubject: 'inv-1',
      actorRoles: ['tenant_admin'],
      priorActors: ['inv-1'],
    });
    expect(availForInv).toHaveLength(0);

    const availForAuditor = getAvailableWorkflowTransitions({
      config: excWf.config,
      currentStateCode: 'resolved',
      actorSubject: 'auditor-2',
      actorRoles: ['auditor'],
      priorActors: ['inv-1'],
    });
    expect(availForAuditor.map((t) => t.actionCode)).toEqual(
      expect.arrayContaining(['verify_resolution', 'reject_resolution']),
    );
  });

  it('computes South African public holidays (incl. Easter & Sunday->Monday rollovers) and business-hour SLA clocks with pauses', () => {
    // 2026: 9 Aug 2026 (Women's Day) is a Sunday -> 10 Aug 2026 Monday MUST also be a public holiday!
    // 2026: Easter Sunday is 5 Apr 2026 -> Good Friday 3 Apr 2026 & Family Day 6 Apr 2026.
    const holidays2026 = getSouthAfricanPublicHolidays(2026);
    expect(holidays2026).toContain('2026-01-01'); // New Year's Day
    expect(holidays2026).toContain('2026-04-03'); // Good Friday
    expect(holidays2026).toContain('2026-04-06'); // Family Day
    expect(holidays2026).toContain('2026-08-09'); // National Women's Day (Sunday)
    expect(holidays2026).toContain('2026-08-10'); // Observed Monday per Public Holidays Act s2(1)
    expect(holidays2026).toContain('2026-12-16'); // Day of Reconciliation

    // Validate all 3 independent demonstration SLA templates
    for (const tpl of DEFAULT_SLA_POLICY_TEMPLATES) {
      const parsed = slaPolicyConfigSchema.parse(tpl.config);
      expect(parsed.isDemonstrationTarget).toBe(true);
      expect(computeSlaPolicyConfigHash(parsed)).toMatch(/^[0-9a-f]{64}$/);
    }

    const calendar = slaCalendarConfigSchema.parse({
      timezone: 'Africa/Johannesburg',
      workingDays: [1, 2, 3, 4, 5],
      businessStartHhmm: '08:00',
      businessEndHhmm: '16:30',
      useSouthAfricanPublicHolidays: true,
      customHolidays: [],
      pauseOnStates: ['action_required'],
    });

    // Start Friday 2026-08-07 15:30 SAST (13:30 UTC), add 120 working mins:
    // 60 mins Friday (15:30->16:30), skip Sat 8, Sun 9 (Women's Day), Mon 10 (Observed Holiday!),
    // resume Tue 11 08:00->09:00 SAST (07:00 UTC).
    const startUtc = new Date('2026-08-07T13:30:00.000Z');
    const dueUtc = addSlaMinutes(startUtc, 120, 'business_hours', calendar);
    expect(dueUtc.toISOString()).toBe('2026-08-11T07:00:00.000Z');

    // Pause exclusion: 08:00->12:00 SAST (240 mins) with 90-min pause (09:00->10:30 SAST) => 150 elapsed mins
    const dayStartUtc = new Date('2026-12-14T06:00:00.000Z'); // 08:00 SAST Mon
    const noonUtc = new Date('2026-12-14T10:00:00.000Z'); // 12:00 SAST Mon
    const elapsed = computeEffectiveElapsedSlaMinutes({
      startedAt: dayStartUtc,
      now: noonUtc,
      clockMode: 'business_hours',
      calendar,
      pauseIntervals: [
        {
          pausedAt: '2026-12-14T07:00:00.000Z', // 09:00 SAST
          resumedAt: '2026-12-14T08:30:00.000Z', // 10:30 SAST
          reason: 'action_required',
        },
      ],
    });
    expect(elapsed.pausedMinutes).toBe(90);
    expect(elapsed.elapsedMinutes).toBe(150);

    // Evaluate clock transitions: approaching, grace period, breached, paused, met
    const target = {
      severityOrPriority: 'high',
      responseTargetMinutes: 120,
      resolutionTargetMinutes: 180,
      warningThresholdPercent: 80,
      syncGracePeriodMinutes: 30,
    };

    // At 150 elapsed mins (83.3% of 180) with response already logged -> approaching!
    const approaching = evaluateSlaClock({
      startedAt: dayStartUtc,
      now: noonUtc,
      clockMode: 'business_hours',
      calendar,
      target,
      pauseIntervals: [{ pausedAt: '2026-12-14T07:00:00.000Z', resumedAt: '2026-12-14T08:30:00.000Z' }],
      isPaused: false,
      respondedAt: new Date('2026-12-14T06:30:00.000Z'),
    });
    expect(approaching.status).toBe('approaching');
    expect(approaching.newlyApproaching).toBe(true);
    expect(approaching.newlyBreached).toBe(false);

    // Calendar mode grace period: 195 mins elapsed > 180 target, <= 180+30 grace => NOT breached yet!
    const graceCheck = evaluateSlaClock({
      startedAt: dayStartUtc,
      now: new Date(dayStartUtc.getTime() + 195 * 60_000),
      clockMode: 'calendar_hours',
      calendar,
      target,
      isPaused: false,
      respondedAt: new Date(dayStartUtc.getTime() + 30 * 60_000),
    });
    expect(graceCheck.withinGracePeriod).toBe(true);
    expect(graceCheck.resolutionBreached).toBe(false);

    // Calendar mode after grace: 215 mins > 210 => breached!
    const breached = evaluateSlaClock({
      startedAt: dayStartUtc,
      now: new Date(dayStartUtc.getTime() + 215 * 60_000),
      clockMode: 'calendar_hours',
      calendar,
      target,
      isPaused: false,
      respondedAt: new Date(dayStartUtc.getTime() + 30 * 60_000),
    });
    expect(breached.status).toBe('breached');
    expect(breached.newlyBreached).toBe(true);

    // Paused & met checks
    const pausedRes = evaluateSlaClock({
      startedAt: dayStartUtc,
      now: noonUtc,
      clockMode: 'calendar_hours',
      calendar,
      target,
      isPaused: true,
    });
    expect(pausedRes.status).toBe('paused');

    const metRes = evaluateSlaClock({
      startedAt: dayStartUtc,
      now: noonUtc,
      clockMode: 'calendar_hours',
      calendar,
      target,
      isPaused: false,
      respondedAt: new Date(dayStartUtc.getTime() + 20 * 60_000),
      resolvedAt: new Date(dayStartUtc.getTime() + 100 * 60_000),
    });
    expect(metRes.status).toBe('met');

    // Invalid calendar & target validation
    expect(
      slaCalendarConfigSchema.safeParse({
        businessStartHhmm: '17:00',
        businessEndHhmm: '08:00',
      }).success,
    ).toBe(false);
    expect(
      slaPolicyConfigSchema.safeParse({
        category: 'exception_resolution',
        clockMode: 'business_hours',
        calendar: {},
        targets: [
          {
            severityOrPriority: 'high',
            responseTargetMinutes: 500,
            resolutionTargetMinutes: 100,
          },
        ],
      }).success,
    ).toBe(false);
  });

  it('deduplicates escalations deterministically and suppresses notification floods during source system outages', () => {
    const outagePolicy = DEFAULT_ESCALATION_POLICY_TEMPLATES.find((t) => t.code === 'ESC-INT-OUTAGE-001');
    expect(outagePolicy).toBeDefined();
    if (!outagePolicy) return;

    const muniId = '01950000-0000-7000-8000-000000000001';
    const policyId = '01950000-0000-7000-8000-000000000099';

    // Simulate a 6-event connector outage burst (> threshold of 5)
    const candidates: EscalationCandidate[] = Array.from({ length: 6 }, (_, idx) => ({
      entityType: 'connector',
      entityId: `conn-${idx + 1}`,
      entityRef: `SIM_CRM_CONN_${idx + 1}`,
      outageGroupKey: 'source_system:SIMULATED_CRM',
      triggerType: 'integration_outage',
      minutesPastTrigger: 5,
      severity: 'critical',
      summary: `Connector SIM_CRM_CONN_${idx + 1} unavailable during CRM outage`,
    }));

    const plan1 = planEscalationsWithFloodSuppression({
      municipalityId: muniId,
      escalationPolicyId: policyId,
      config: outagePolicy.config,
      candidates,
      existingDedupeKeys: new Set<string>(),
    });

    // Exactly 1 consolidated alert emitted; the remaining 5 are recorded as flood-suppressed!
    expect(plan1.suppressedGroups).toEqual([
      { outageGroupKey: 'source_system:SIMULATED_CRM', totalEvents: 6 },
    ]);
    expect(plan1.actions).toHaveLength(6);
    const unsuppressed = plan1.actions.filter((a) => !a.suppressedByOutageFlood);
    const suppressed = plan1.actions.filter((a) => a.suppressedByOutageFlood);
    expect(unsuppressed).toHaveLength(1);
    expect(unsuppressed[0]?.outageAggregateCount).toBe(6);
    expect(suppressed).toHaveLength(5);

    // Deterministic replay with existing dedupe keys produces ZERO duplicate escalations!
    const existingKeys = new Set(plan1.actions.map((a) => a.dedupeKey));
    const plan2 = planEscalationsWithFloodSuppression({
      municipalityId: muniId,
      escalationPolicyId: policyId,
      config: outagePolicy.config,
      candidates,
      existingDedupeKeys: existingKeys,
    });
    expect(plan2.actions).toHaveLength(0);

    // Verify deterministic dedupe key stability
    const k1 = computeEscalationDedupeKey({
      municipalityId: muniId,
      escalationPolicyId: policyId,
      entityType: 'exception',
      entityId: 'exc-1',
      level: 2,
      triggerType: 'breached',
    });
    const k2 = computeEscalationDedupeKey({
      municipalityId: muniId,
      escalationPolicyId: policyId,
      entityType: 'exception',
      entityId: 'exc-1',
      level: 2,
      triggerType: 'breached',
    });
    expect(k1).toBe(k2);
    expect(k1).toMatch(/^[0-9a-f]{64}$/);
  });
});
