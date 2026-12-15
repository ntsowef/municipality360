import {
  computeBenefitPackageSnapshotHash,
  validateBenefitAllocation,
  validateBenefitAllocationStatusChange,
  validateBenefitPackageGovernance,
  validateBenefitTypeSchedule,
  validateDebtReliefApplicationConfirmation,
  validateDebtReliefDecision,
  validateDebtReliefSubmission,
} from './benefits-engine.js';
import {
  benefitPackageInputSchema,
  benefitTypeInputSchema,
  confirmDebtReliefAppliedInputSchema,
  createBenefitAllocationInputSchema,
  createDebtReliefApplicationInputSchema,
  decideDebtReliefApplicationInputSchema,
} from './benefits-types.js';
import { generateSyntheticIndigentSprint10Dataset } from './synthetic-sprint10.js';

describe('@m360/indigent-engine Sprint 10 benefits & debt relief engine', () => {
  it('enforces C9 council resolution governance and exact Decimal bounds on BenefitType and BenefitPackage', () => {
    const demoType = validateBenefitTypeSchedule({
      monthlyQuantityAllowance: '6.0000',
      monthlySubsidyCapZar: '185.00',
      isDemonstrationSchedule: true,
    });
    expect(demoType.valid).toBe(true);
    expect(demoType.c9Violation).toBe(false);

    const nonDemoWithoutRes = validateBenefitTypeSchedule({
      monthlyQuantityAllowance: '6.0000',
      ratesRebatePercentage: '105.00',
      isDemonstrationSchedule: false,
      councilResolutionRef: null,
    });
    expect(nonDemoWithoutRes.valid).toBe(false);
    expect(nonDemoWithoutRes.c9Violation).toBe(true);
    expect(nonDemoWithoutRes.errors.some((e) => e.includes('between 0.00 and 100.00'))).toBe(true);

    const negBounds = validateBenefitTypeSchedule({
      monthlyQuantityAllowance: '-1.0000',
      monthlySubsidyCapZar: '-5.00',
      isDemonstrationSchedule: true,
    });
    expect(negBounds.valid).toBe(false);

    const pkgOk = validateBenefitPackageGovernance({
      packageCode: 'PKG-NMA-FORMAL-V1',
      policyVersionId: '0195a000-0000-7000-8000-000000000001',
      eligibilityTier: 'tier_1_full_indigent',
      supportsAccountlessHouseholds: false,
      isDemonstrationPackage: false,
      councilResolutionRef: 'RES-2026-041',
      entitlements: [
        { benefitTypeCode: 'FBW-WATER', defaultAssociationMode: 'direct_municipal_account' },
        { benefitTypeCode: 'FBE-ELEC', defaultAssociationMode: 'prepaid_electricity_meter' },
      ],
    });
    expect(pkgOk.valid).toBe(true);
    expect(pkgOk.packageSnapshotSha256).toMatch(/^[a-f0-9]{64}$/);

    // Deterministic regardless of entitlement input order
    const hashReversed = computeBenefitPackageSnapshotHash({
      packageCode: 'pkg-nma-formal-v1',
      policyVersionId: '0195a000-0000-7000-8000-000000000001',
      eligibilityTier: 'tier_1_full_indigent',
      supportsAccountlessHouseholds: false,
      isDemonstrationPackage: false,
      councilResolutionRef: 'RES-2026-041',
      entitlements: [
        { benefitTypeCode: 'FBE-ELEC', defaultAssociationMode: 'prepaid_electricity_meter' },
        { benefitTypeCode: 'FBW-WATER', defaultAssociationMode: 'direct_municipal_account' },
      ],
    });
    expect(hashReversed).toBe(pkgOk.packageSnapshotSha256);

    const pkgBad = validateBenefitPackageGovernance({
      packageCode: 'PKG-BAD',
      policyVersionId: '0195a000-0000-7000-8000-000000000001',
      eligibilityTier: 'tier_1',
      supportsAccountlessHouseholds: true,
      isDemonstrationPackage: false,
      entitlements: [
        {
          benefitTypeCode: 'FBW-WATER',
          ratesRebatePctOverride: '120.00',
          defaultAssociationMode: 'direct_municipal_account',
        },
        { benefitTypeCode: 'fbw-water', defaultAssociationMode: 'direct_municipal_account' },
      ],
    });
    expect(pkgBad.valid).toBe(false);
    expect(pkgBad.c9Violation).toBe(true);
    expect(pkgBad.errors.some((e) => e.includes('Duplicate'))).toBe(true);

    const emptyPkg = validateBenefitPackageGovernance({
      packageCode: 'PKG-EMPTY',
      policyVersionId: '0195a000-0000-7000-8000-000000000001',
      eligibilityTier: 'tier_1',
      supportsAccountlessHouseholds: true,
      isDemonstrationPackage: true,
      entitlements: [],
    });
    expect(emptyPkg.valid).toBe(false);
  });

  it('validates BenefitAllocation across formal, prepaid, communal standpipe, and accountless voucher modes', () => {
    // Accountless informal voucher requires NO account or meter
    const voucherOk = validateBenefitAllocation({
      registrationStatus: 'active',
      registrationEffectiveFrom: '2026-07-01',
      registrationEffectiveTo: '2027-06-30',
      effectiveFrom: '2026-07-01',
      effectiveTo: '2027-06-30',
      associationMode: 'informal_settlement_voucher',
      allocatedMonthlyQuantity: '50',
      allocatedMonthlyValueZar: '145',
    });
    expect(voucherOk.valid).toBe(true);
    expect(voucherOk.allocatedMonthlyQuantity).toBe('50.0000');
    expect(voucherOk.allocatedMonthlyValueZar).toBe('145.00');
    expect(voucherOk.essentialServicesProtected).toBe(true);

    // Communal standpipe allocation succeeds with communalPointRef alone
    const communalOk = validateBenefitAllocation({
      registrationStatus: 'reinstated_on_appeal',
      registrationEffectiveFrom: '2026-07-01',
      registrationEffectiveTo: '2027-06-30',
      effectiveFrom: '2026-08-01',
      effectiveTo: '2027-06-30',
      associationMode: 'shared_or_communal_meter',
      communalPointRef: 'STANDPIPE-W14-03',
    });
    expect(communalOk.valid).toBe(true);
    expect(communalOk.allocatedMonthlyQuantity).toBeNull();
    expect(communalOk.allocatedMonthlyValueZar).toBeNull();

    // Expired registration & out-of-window & missing account/meter/communal refs fail clearly
    const invalidAlloc = validateBenefitAllocation({
      registrationStatus: 'expired',
      registrationEffectiveFrom: '2025-07-01',
      registrationEffectiveTo: '2026-06-30',
      effectiveFrom: '2026-07-01',
      effectiveTo: '2026-06-01',
      associationMode: 'direct_municipal_account',
      allocatedMonthlyQuantity: '-2',
      allocatedMonthlyValueZar: '-10',
    });
    expect(invalidAlloc.valid).toBe(false);
    expect(invalidAlloc.errors.length).toBeGreaterThanOrEqual(4);

    const missingPrepaid = validateBenefitAllocation({
      registrationStatus: 'active',
      registrationEffectiveFrom: '2026-07-01',
      registrationEffectiveTo: '2027-06-30',
      effectiveFrom: '2026-07-01',
      effectiveTo: '2027-06-30',
      associationMode: 'prepaid_electricity_meter',
    });
    expect(missingPrepaid.valid).toBe(false);

    const missingCommunal = validateBenefitAllocation({
      registrationStatus: 'active',
      registrationEffectiveFrom: '2026-07-01',
      registrationEffectiveTo: '2027-06-30',
      effectiveFrom: '2026-07-01',
      effectiveTo: '2027-06-30',
      associationMode: 'shared_or_communal_meter',
    });
    expect(missingCommunal.valid).toBe(false);

    // Status transition checks
    expect(
      validateBenefitAllocationStatusChange({
        currentStatus: 'active',
        targetStatus: 'suspended',
        reason: 'Pending meter replacement confirmation.',
      }).valid,
    ).toBe(true);
    expect(
      validateBenefitAllocationStatusChange({
        currentStatus: 'revoked',
        targetStatus: 'active',
        reason: 'no',
      }).valid,
    ).toBe(false);
  });

  it('enforces C3 read-only ERP execution, C5 amount separation, and two-stage SoD on DebtReliefApplication', () => {
    const subOk = validateDebtReliefSubmission({
      registrationStatus: 'active',
      arrearsBalanceAsOfZar: '4850.00',
      requestedWriteOffZar: '4500.00',
      writeOffConditionSummary: 'Once-off council indigent write-off subject to ERP journal posting.',
    });
    expect(subOk.valid).toBe(true);
    expect(subOk.requiresExternalErpExecution).toBe(true);

    const subBad = validateDebtReliefSubmission({
      registrationStatus: 'deregistered',
      arrearsBalanceAsOfZar: '1000.00',
      requestedWriteOffZar: '1500.00',
      writeOffConditionSummary: 'no',
    });
    expect(subBad.valid).toBe(false);

    // Stage 1 SoD: submitter cannot approve own debt relief
    const selfDecide = validateDebtReliefDecision({
      debtReliefRef: 'DR-NMA-2026-7001',
      submittedBy: 'officer-a',
      decidedBy: 'OFFICER-A',
      outcome: 'approved_for_erp_instruction',
      requestedWriteOffZar: '4500.00',
      approvedWriteOffZar: '4500.00',
      decisionNote: 'Attempting self-approval of own debt relief submission.',
    });
    expect(selfDecide.valid).toBe(false);
    expect(selfDecide.sodViolation).toBe(true);

    // Independent approval exceeding requested amount fails
    const overApproved = validateDebtReliefDecision({
      debtReliefRef: 'DR-NMA-2026-7001',
      submittedBy: 'officer-a',
      decidedBy: 'approver-b',
      outcome: 'approved_for_erp_instruction',
      requestedWriteOffZar: '4500.00',
      approvedWriteOffZar: '5000.00',
      decisionNote: 'Exceeding requested amount must fail.',
    });
    expect(overApproved.valid).toBe(false);

    // Independent approval within bounds succeeds with SHA-256 snapshot
    const decOk = validateDebtReliefDecision({
      debtReliefRef: 'DR-NMA-2026-7001',
      submittedBy: 'officer-a',
      decidedBy: 'approver-b',
      outcome: 'approved_for_erp_instruction',
      requestedWriteOffZar: '4850.00',
      approvedWriteOffZar: '4500.00',
      decisionNote: 'Authorised ERP write-off instruction for verified historical arrears.',
    });
    expect(decOk.valid).toBe(true);
    expect(decOk.approvedWriteOffZar).toBe('4500.00');
    expect(decOk.requiresExternalErpExecution).toBe(true);
    expect(decOk.decisionSnapshotSha256).toMatch(/^[a-f0-9]{64}$/);

    // Stage 2 SoD: approver cannot verify own ERP confirmation
    const selfConfirm = validateDebtReliefApplicationConfirmation({
      decidedBy: 'approver-b',
      verifiedBy: 'approver-b',
      approvedWriteOffZar: '4500.00',
      verifiedAppliedZar: '4500.00',
      erpJournalRef: 'SAP-JNL-2026-9001',
      verificationNote: 'Self-verification must fail SoD.',
    });
    expect(selfConfirm.valid).toBe(false);
    expect(selfConfirm.sodViolation).toBe(true);

    const confirmOk = validateDebtReliefApplicationConfirmation({
      decidedBy: 'approver-b',
      verifiedBy: 'verifier-c',
      approvedWriteOffZar: '4500.00',
      verifiedAppliedZar: '4500.00',
      erpJournalRef: 'SAP-JNL-2026-9001',
      verificationNote: 'Confirmed billing ledger write-off credit posted on statement.',
    });
    expect(confirmOk.valid).toBe(true);
    expect(confirmOk.verifiedAppliedZar).toBe('4500.00');
  });

  it('validates Sprint 10 Zod schemas and deterministic 8-metro zero-PII fixtures', () => {
    const uuid = '0195a000-0000-7000-8000-000000000001';
    expect(
      benefitTypeInputSchema.parse({
        code: 'FBW-WATER',
        name: 'Free Basic Water',
        category: 'free_basic_water',
        unitType: 'kilolitres_per_month',
        monthlyQuantityAllowance: '6.0000',
      }).code,
    ).toBe('FBW-WATER');
    expect(
      benefitPackageInputSchema.parse({
        policyVersionId: uuid,
        packageCode: 'PKG-NMA-1',
        name: 'Demo Package',
        eligibilityTier: 'tier_1',
        entitlements: [{ benefitTypeCode: 'FBW-WATER', defaultAssociationMode: 'direct_municipal_account' }],
      }).packageCode,
    ).toBe('PKG-NMA-1');
    expect(
      createBenefitAllocationInputSchema.parse({
        registrationId: uuid,
        benefitPackageId: uuid,
        benefitTypeId: uuid,
        allocationRef: 'ALLOC-1',
        associationMode: 'informal_settlement_voucher',
        effectiveFrom: '2026-07-01',
        effectiveTo: '2027-06-30',
      }).allocationRef,
    ).toBe('ALLOC-1');
    expect(
      createDebtReliefApplicationInputSchema.parse({
        registrationId: uuid,
        debtReliefRef: 'DR-1',
        arrearsBalanceAsOfZar: '4850.00',
        requestedWriteOffZar: '4500.00',
        writeOffConditionSummary: 'Once-off write-off.',
      }).debtReliefRef,
    ).toBe('DR-1');
    expect(
      decideDebtReliefApplicationInputSchema.parse({
        debtReliefApplicationId: uuid,
        outcome: 'approved_for_erp_instruction',
        approvedWriteOffZar: '4500.00',
        decisionNote: 'Authorised ERP write-off instruction.',
      }).outcome,
    ).toBe('approved_for_erp_instruction');
    expect(
      confirmDebtReliefAppliedInputSchema.parse({
        debtReliefApplicationId: uuid,
        verifiedAppliedZar: '4500.00',
        erpJournalRef: 'JNL-2026-01',
        verificationNote: 'Confirmed posted in municipal billing.',
      }).erpJournalRef,
    ).toBe('JNL-2026-01');

    for (const metro of ['BUF', 'CPT', 'EKU', 'ETH', 'JHB', 'MAN', 'NMA', 'TSH']) {
      const ds = generateSyntheticIndigentSprint10Dataset(metro);
      expect(ds.isSynthetic).toBe(true);
      expect(ds.benefitTypes).toHaveLength(5);
      expect(ds.benefitPackages).toHaveLength(2);
      expect(ds.allocations).toHaveLength(6);
      expect(ds.debtReliefApplications).toHaveLength(2);
    }
    expect(() => generateSyntheticIndigentSprint10Dataset('BAD')).toThrow('Unsupported SA metro code');
  });
});
