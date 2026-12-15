import {
  computeRegistrationValidityWindow,
  evaluateReassessment,
  evaluateRegistrationExpiryStatus,
  validateActorIndependence,
  validateAppealDecisionSod,
  validateAppealLodgement,
  validateApplicationDecision,
  validateRegistrationStatusTransition,
} from './lifecycle-engine.js';
import {
  createReassessmentInputSchema,
  decideAppealInputSchema,
  decideIndigentApplicationInputSchema,
  decideRenewalApplicationInputSchema,
  lodgeAppealInputSchema,
  submitRenewalApplicationInputSchema,
  updateRegistrationStatusInputSchema,
  verifyReassessmentInputSchema,
} from './lifecycle-types.js';
import { generateSyntheticIndigentSprint9Dataset } from './synthetic-sprint9.js';

describe('@m360/indigent-engine Sprint 9 lifecycle engine', () => {
  it('computes policy-driven registration validity windows and leap-year / month-end clamping', () => {
    const standard = computeRegistrationValidityWindow({
      effectiveFrom: '2026-07-01',
      registrationValidityMonths: 12,
      renewalNoticeDays: 60,
    });
    expect(standard).toEqual({
      effectiveFrom: '2026-07-01',
      effectiveTo: '2027-06-30',
      renewalDueDate: '2027-05-01',
      registrationValidityMonths: 12,
      renewalNoticeDays: 60,
    });

    // Month-end clamping (Jan 31 + 1 month -> Feb 28 -> inclusive Feb 27; renewal notice clamped to effectiveFrom)
    const shortWindow = computeRegistrationValidityWindow({
      effectiveFrom: '2026-01-31',
      registrationValidityMonths: 1,
      renewalNoticeDays: 60,
    });
    expect(shortWindow.effectiveTo).toBe('2026-02-27');
    expect(shortWindow.renewalDueDate).toBe('2026-01-31');

    expect(() =>
      computeRegistrationValidityWindow({
        effectiveFrom: '2026-02-30',
        registrationValidityMonths: 12,
        renewalNoticeDays: 60,
      }),
    ).toThrow('does not exist');
    expect(() =>
      computeRegistrationValidityWindow({
        effectiveFrom: 'bad-date',
        registrationValidityMonths: 12,
        renewalNoticeDays: 60,
      }),
    ).toThrow('Invalid ISO date');
    expect(() =>
      computeRegistrationValidityWindow({
        effectiveFrom: '2026-07-01',
        registrationValidityMonths: 0,
        renewalNoticeDays: 60,
      }),
    ).toThrow('registrationValidityMonths');
    expect(() =>
      computeRegistrationValidityWindow({
        effectiveFrom: '2026-07-01',
        registrationValidityMonths: 12,
        renewalNoticeDays: 0,
      }),
    ).toThrow('renewalNoticeDays');
  });

  it('evaluates Scenario #14 registration expiry while always protecting essential municipal services', () => {
    const active = evaluateRegistrationExpiryStatus({
      currentStatus: 'active',
      effectiveTo: '2027-06-30',
      renewalDueDate: '2027-05-01',
      asOfDate: '2026-12-15',
    });
    expect(active.derivedStatus).toBe('active');
    expect(active.isExpired).toBe(false);
    expect(active.isRenewalDue).toBe(false);
    expect(active.essentialServicesProtected).toBe(true);
    expect(active.automaticDisconnectionProhibited).toBe(true);

    const renewalDue = evaluateRegistrationExpiryStatus({
      currentStatus: 'active',
      effectiveTo: '2027-06-30',
      renewalDueDate: '2027-05-01',
      asOfDate: '2027-05-15',
    });
    expect(renewalDue.derivedStatus).toBe('renewal_due');
    expect(renewalDue.isRenewalDue).toBe(true);
    expect(renewalDue.isExpired).toBe(false);

    const expired = evaluateRegistrationExpiryStatus({
      currentStatus: 'active',
      effectiveTo: '2026-06-30',
      renewalDueDate: '2026-05-01',
      asOfDate: '2026-12-15',
    });
    expect(expired.derivedStatus).toBe('expired');
    expect(expired.isExpired).toBe(true);
    expect(expired.essentialServicesProtected).toBe(true);

    const suspended = evaluateRegistrationExpiryStatus({
      currentStatus: 'suspended',
      effectiveTo: '2027-06-30',
      renewalDueDate: '2027-05-01',
      asOfDate: '2026-12-15',
    });
    expect(suspended.derivedStatus).toBe('suspended');

    const reinstated = evaluateRegistrationExpiryStatus({
      currentStatus: 'reinstated_on_appeal',
      effectiveTo: '2027-06-30',
      renewalDueDate: '2027-05-01',
      asOfDate: '2026-12-15',
    });
    expect(reinstated.derivedStatus).toBe('reinstated_on_appeal');
  });

  it('enforces Segregation of Duties, structured decline reasons, and Scenario #16 protection on application decisions', () => {
    // Self-approval blocked
    const selfApprove = validateApplicationDecision({
      applicationRef: 'APP-NMA-2026-7001',
      currentStatus: 'pending_review',
      createdBy: 'officer-a',
      decidedBy: 'OFFICER-A',
      outcome: 'approved',
      decisionNote: 'Attempting to self-approve own intake.',
      policySnapshotSha256: 'a'.repeat(64),
    });
    expect(selfApprove.valid).toBe(false);
    expect(selfApprove.sodViolation).toBe(true);

    // Independent approval succeeds with deterministic SHA-256 snapshot
    const independentApprove = validateApplicationDecision({
      applicationRef: 'APP-NMA-2026-7001',
      currentStatus: 'pending_review',
      createdBy: 'officer-a',
      decidedBy: 'approver-b',
      outcome: 'approved',
      decisionNote: 'Verified income R 3 800.00 meets policy threshold.',
      policySnapshotSha256: 'a'.repeat(64),
    });
    expect(independentApprove.valid).toBe(true);
    expect(independentApprove.nextApplicationStatus).toBe('approved');
    expect(independentApprove.decisionSnapshotSha256).toMatch(/^[a-f0-9]{64}$/);

    // Decline without reason code or with Scenario #16 external unavailability block
    const badDecline = validateApplicationDecision({
      applicationRef: 'APP-NMA-2026-7002',
      currentStatus: 'pending_review',
      createdBy: 'officer-a',
      decidedBy: 'approver-b',
      outcome: 'declined',
      declineReasonCode: 'INCOMPLETE_AFTER_FOLLOW_UP',
      decisionNote: 'Short',
      policySnapshotSha256: 'b'.repeat(64),
      hasUnavailableExternalVerification: true,
      hasConfirmedFieldVerification: false,
    });
    expect(badDecline.valid).toBe(false);
    expect(badDecline.errors.some((e) => e.includes('Scenario #16'))).toBe(true);

    // Draft application cannot be directly decided
    const draftCheck = validateApplicationDecision({
      applicationRef: 'APP-NMA-2026-7006',
      currentStatus: 'draft',
      createdBy: 'officer-a',
      decidedBy: 'approver-b',
      outcome: 'additional_info_requested',
      decisionNote: 'Need more info.',
      policySnapshotSha256: 'c'.repeat(64),
    });
    expect(draftCheck.valid).toBe(false);
    expect(draftCheck.nextApplicationStatus).toBe('additional_info_requested');
  });

  it('validates registration status transitions and NULL != 0 exact Decimal reassessments', () => {
    expect(
      validateRegistrationStatusTransition({
        currentStatus: 'active',
        targetStatus: 'suspended',
        actor: 'approver-1',
        reason: 'Authorised temporary suspension pending address verification.',
      }).valid,
    ).toBe(true);

    expect(
      validateRegistrationStatusTransition({
        currentStatus: 'deregistered',
        targetStatus: 'suspended',
        actor: 'approver-1',
        reason: 'Invalid jump',
      }).valid,
    ).toBe(false);

    // NULL != 0 reassessment
    const nullReass = evaluateReassessment({
      triggerType: 'income_change',
      reassessedMonthlyIncomeZar: null,
      policyIncomeThresholdZar: '4500.00',
    });
    expect(nullReass.hasMissingIncomeData).toBe(true);
    expect(nullReass.exceedsPolicyThreshold).toBeNull();
    expect(nullReass.recommendedAction).toBe('request_additional_information');
    expect(nullReass.requiresAuthorisedReview).toBe(true);

    // Below threshold renewal reassessment
    const renewReass = evaluateReassessment({
      triggerType: 'renewal_review',
      reassessedMonthlyIncomeZar: '2190.00',
      policyIncomeThresholdZar: '4500.00',
    });
    expect(renewReass.exceedsPolicyThreshold).toBe(false);
    expect(renewReass.recommendedAction).toBe('renew_under_current_policy');

    // Above threshold reassessment routes to human review, never auto-deregisters
    const aboveReass = evaluateReassessment({
      triggerType: 'income_change',
      reassessedMonthlyIncomeZar: '6200.50',
      policyIncomeThresholdZar: '4500.00',
    });
    expect(aboveReass.exceedsPolicyThreshold).toBe(true);
    expect(aboveReass.recommendedAction).toBe('escalate_for_authorised_review');
    expect(aboveReass.automaticDisconnectionProhibited).toBe(true);

    expect(() =>
      evaluateReassessment({
        triggerType: 'audit_review',
        reassessedMonthlyIncomeZar: '-10.00',
        policyIncomeThresholdZar: '4500.00',
      }),
    ).toThrow('cannot be negative');
    expect(() =>
      evaluateReassessment({
        triggerType: 'audit_review',
        reassessedMonthlyIncomeZar: '1000.00',
        policyIncomeThresholdZar: '0.00',
      }),
    ).toThrow('greater than zero');
  });

  it('enforces appeal windows, late-submission justification, and Scenario #15 dual SoD', () => {
    const timely = validateAppealLodgement({
      decisionDateIso: '2026-07-15',
      lodgedDateIso: '2026-07-25',
      appealWindowDays: 30,
      appealGrounds: 'Primary earner retrenched with documented UIF notice.',
    });
    expect(timely.valid).toBe(true);
    expect(timely.isWithinWindow).toBe(true);
    expect(timely.appealWindowDeadline).toBe('2026-08-14');

    const lateWithoutJustification = validateAppealLodgement({
      decisionDateIso: '2026-07-15',
      lodgedDateIso: '2026-09-10',
      appealWindowDays: 30,
      appealGrounds: 'Primary earner retrenched with documented UIF notice.',
    });
    expect(lateWithoutJustification.valid).toBe(false);
    expect(lateWithoutJustification.isWithinWindow).toBe(false);

    const lateWithJustification = validateAppealLodgement({
      decisionDateIso: '2026-07-15',
      lodgedDateIso: '2026-09-10',
      appealWindowDays: 30,
      appealGrounds: 'Primary earner retrenched with documented UIF notice.',
      lateSubmissionJustification: 'Applicant hospitalised during August 2026; clinic letter attached.',
    });
    expect(lateWithJustification.valid).toBe(true);

    // Dual SoD on appeal decision
    const sameAsOrig = validateAppealDecisionSod({
      appealRef: 'APL-NMA-2026-7005',
      decisionRound: 1,
      outcome: 'upheld',
      decisionRationale: 'Original officer attempting to hear own appeal.',
      policyVersionSnapshotSha256: 'd'.repeat(64),
      originalDecisionBy: 'approver-1',
      lodgedBy: 'intake-2',
      decidedBy: 'approver-1',
    });
    expect(sameAsOrig.valid).toBe(false);
    expect(sameAsOrig.sodViolation).toBe(true);

    const sameAsLodger = validateAppealDecisionSod({
      appealRef: 'APL-NMA-2026-7005',
      decisionRound: 1,
      outcome: 'overturned',
      decisionRationale: 'Lodging officer attempting to overturn own appeal.',
      policyVersionSnapshotSha256: 'd'.repeat(64),
      originalDecisionBy: 'approver-1',
      lodgedBy: 'intake-2',
      decidedBy: 'intake-2',
    });
    expect(sameAsLodger.valid).toBe(false);
    expect(sameAsLodger.sodViolation).toBe(true);

    const independentAppeal = validateAppealDecisionSod({
      appealRef: 'APL-NMA-2026-7005',
      decisionRound: 1,
      outcome: 'overturned',
      decisionRationale:
        'Independent appeals committee verified retrenchment evidence and overturned decline.',
      policyVersionSnapshotSha256: 'd'.repeat(64),
      originalDecisionBy: 'approver-1',
      lodgedBy: 'intake-2',
      decidedBy: 'appeals-chair-1',
    });
    expect(independentAppeal.valid).toBe(true);
    expect(independentAppeal.decisionSnapshotSha256).toMatch(/^[a-f0-9]{64}$/);

    expect(validateActorIndependence('officer-1', 'officer-1', 'renewal').valid).toBe(false);
    expect(validateActorIndependence('officer-1', 'approver-2', 'renewal').valid).toBe(true);
  });

  it('validates Sprint 9 Zod schemas and deterministic zero-PII 8-metro synthetic fixtures', () => {
    const uuid = '0195a000-0000-7000-8000-000000000001';
    expect(
      decideIndigentApplicationInputSchema.parse({
        applicationId: uuid,
        outcome: 'approved',
        decisionNote: 'Authorised approval after verification.',
      }).outcome,
    ).toBe('approved');
    expect(
      updateRegistrationStatusInputSchema.parse({
        registrationId: uuid,
        targetStatus: 'suspended',
        reason: 'Pending address verification.',
      }).targetStatus,
    ).toBe('suspended');
    expect(
      submitRenewalApplicationInputSchema.parse({
        registrationId: uuid,
        renewalRef: 'REN-NMA-2026-7003',
        channel: 'walk_in',
        declaredGrossMonthlyIncomeZar: '2190.00',
      }).renewalRef,
    ).toBe('REN-NMA-2026-7003');
    expect(
      decideRenewalApplicationInputSchema.parse({
        renewalApplicationId: uuid,
        outcome: 'approved',
        decisionReason: 'Income confirmed below threshold.',
      }).outcome,
    ).toBe('approved');
    expect(
      createReassessmentInputSchema.parse({
        registrationId: uuid,
        reassessmentRef: 'REASS-NMA-2026-7003',
        triggerType: 'renewal_review',
        triggerReason: 'Annual renewal review.',
        reassessedMonthlyIncomeZar: null,
      }).reassessedMonthlyIncomeZar,
    ).toBeNull();
    expect(
      verifyReassessmentInputSchema.parse({
        reassessmentId: uuid,
        outcomeStatus: 'completed_retained',
        verificationNote: 'Confirmed pensioner income unchanged.',
      }).outcomeStatus,
    ).toBe('completed_retained');
    expect(
      lodgeAppealInputSchema.parse({
        applicationId: uuid,
        appealRef: 'APL-NMA-2026-7005',
        appealGrounds: 'Documented retrenchment reduced monthly household income.',
      }).appealRef,
    ).toBe('APL-NMA-2026-7005');
    expect(
      decideAppealInputSchema.parse({
        appealId: uuid,
        decisionRef: 'APLDEC-NMA-2026-7005-R1',
        outcome: 'overturned',
        decisionRationale: 'Independent appeals chair verified updated household income.',
      }).outcome,
    ).toBe('overturned');

    for (const metro of ['BUF', 'CPT', 'EKU', 'ETH', 'JHB', 'MAN', 'NMA', 'TSH']) {
      const ds = generateSyntheticIndigentSprint9Dataset(metro);
      expect(ds.isSynthetic).toBe(true);
      expect(ds.applicationDecisions).toHaveLength(3);
      expect(ds.expiredRegistration.registrationRef).toBe(`REG-${metro}-2025-7003-EXP`);
      expect(ds.renewals).toHaveLength(1);
      expect(ds.reassessments).toHaveLength(2);
      expect(ds.appeals).toHaveLength(1);
    }

    expect(() => generateSyntheticIndigentSprint9Dataset('INVALID')).toThrow('Unsupported SA metro code');
  });
});
