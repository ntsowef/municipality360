import {
  computePolicySnapshotHash,
  extractIdLastFour,
  generateSyntheticIndigentSprint7Dataset,
  hashIdentityNumber,
  householdInputSchema,
  householdMemberInputSchema,
  indigentApplicationInputSchema,
  indigentPolicyVersionInputSchema,
  maskIdentityDisplay,
  maskPersonalName,
  maskResidentialAddress,
  SA_METRO_CODES,
  summariseHouseholdComposition,
  validateApplicationSubmission,
  validatePolicyApproval,
  validatePolicyVersionWindow,
} from './index.js';

describe('@m360/indigent-engine (Phase 4C Sprint 7)', () => {
  it('hashes identity numbers per-tenant deterministically and masks personal names, IDs, and addresses under POPIA', () => {
    const hashA = hashIdentityNumber('tenant-a', '800101 5009-087');
    const hashA2 = hashIdentityNumber('tenant-a', '8001015009087');
    const hashB = hashIdentityNumber('tenant-b', '8001015009087');

    expect(hashA).toHaveLength(64);
    expect(hashA).toBe(hashA2);
    expect(hashA).not.toBe(hashB);

    expect(extractIdLastFour('800101 5009-087')).toBe('9087');
    expect(extractIdLastFour('123')).toBe('123');
    expect(maskIdentityDisplay('sa_id', '9087')).toBe('SA_ID ****9087');
    expect(maskIdentityDisplay('sworn_affidavit_no_id', null)).toBe(
      'SWORN_AFFIDAVIT_NO_ID (no number recorded)',
    );

    expect(maskPersonalName('SYNTH Nomvula Dlamini')).toBe('S**** N**** D****');
    expect(maskPersonalName('A B')).toBe('* *');
    expect(maskPersonalName('   ')).toBe('***');

    expect(maskResidentialAddress('14 Main Street', 'Ward 14', 'KwaZakhele')).toBe(
      '[Restricted Address — Ward 14 · KwaZakhele]',
    );
    expect(maskResidentialAddress('14 Main Street', null)).toBe('[Restricted Address — Unassigned Ward]');
  });

  it('computes deterministic SHA-256 policy snapshot hashes independent of criteria or doc array ordering', () => {
    const base = {
      policyCode: 'POL-NMA-2627',
      versionNumber: 1,
      effectiveFrom: '2026-07-01',
      effectiveTo: '2027-07-01',
      incomeThresholdZar: '4500',
      propertyValueThresholdZar: '350000.0',
      registrationValidityMonths: 12,
      renewalNoticeDays: 60,
      appealWindowDays: 30,
      allowAccountlessHouseholds: true,
      allowAlternativeEvidence: true,
      requiredDocumentTypes: ['proof_of_residence', 'identity_document'],
      alternativeEvidenceTypes: ['ward_committee_letter', 'saps_sworn_affidavit'],
      councilResolutionRef: null,
      isDemonstrationPolicy: true,
      criteria: [
        {
          criteriaCode: 'C2',
          category: 'residency' as const,
          name: 'Residency',
          ruleDefinitionJson: { b: 2, a: 1 },
          isMandatory: true,
          allowAlternativeEvidence: true,
        },
        {
          criteriaCode: 'C1',
          category: 'income' as const,
          name: 'Income',
          ruleDefinitionJson: { max: '4500.00' },
          isMandatory: true,
          allowAlternativeEvidence: true,
        },
      ],
    };

    const reordered = {
      ...base,
      incomeThresholdZar: '4500.00',
      propertyValueThresholdZar: '350000.00',
      requiredDocumentTypes: ['identity_document', 'proof_of_residence'],
      alternativeEvidenceTypes: ['saps_sworn_affidavit', 'ward_committee_letter'],
      criteria: [base.criteria[1]!, { ...base.criteria[0]!, ruleDefinitionJson: { a: 1, b: 2 } }],
    };

    const h1 = computePolicySnapshotHash(base);
    const h2 = computePolicySnapshotHash(reordered);
    expect(h1).toHaveLength(64);
    expect(h1).toBe(h2);

    const hNullProp = computePolicySnapshotHash({ ...base, propertyValueThresholdZar: null });
    expect(hNullProp).not.toBe(h1);
  });

  it('validates half-open policy effective windows, detects overlaps against approved versions, and enforces SoD + C9', () => {
    const existing = [
      {
        id: 'ver-1',
        versionNumber: 1,
        status: 'approved' as const,
        effectiveFrom: '2026-07-01',
        effectiveTo: '2027-07-01',
      },
      {
        id: 'ver-draft',
        versionNumber: 2,
        status: 'draft' as const,
        effectiveFrom: '2026-08-01',
        effectiveTo: '2027-08-01',
      },
    ];

    expect(
      validatePolicyVersionWindow({ effectiveFrom: '2027-07-01', effectiveTo: '2027-07-01' }, existing)
        .reasonCode,
    ).toBe('INVALID_RANGE');

    const overlap = validatePolicyVersionWindow(
      { effectiveFrom: '2027-01-01', effectiveTo: '2028-01-01' },
      existing,
    );
    expect(overlap.valid).toBe(false);
    expect(overlap.reasonCode).toBe('OVERLAPPING_APPROVED_WINDOW');
    expect(overlap.conflictingVersionId).toBe('ver-1');

    // Adjacent FY27/28 [2027-07-01, 2028-07-01) does NOT overlap [2026-07-01, 2027-07-01)
    expect(
      validatePolicyVersionWindow({ effectiveFrom: '2027-07-01', effectiveTo: '2028-07-01' }, existing).valid,
    ).toBe(true);
    expect(
      validatePolicyVersionWindow(
        { id: 'ver-1', effectiveFrom: '2026-07-01', effectiveTo: '2027-07-01' },
        existing,
      ).valid,
    ).toBe(true);

    // Approval checks: state, SoD, and C9 councilResolutionRef
    expect(
      validatePolicyApproval({
        currentStatus: 'draft',
        submittedBy: 'drafter-1',
        approverSubject: 'approver-1',
        isDemonstrationPolicy: true,
        councilResolutionRef: null,
      }).reasonCode,
    ).toBe('INVALID_STATE');

    expect(
      validatePolicyApproval({
        currentStatus: 'in_review',
        submittedBy: 'officer-a',
        approverSubject: 'OFFICER-A',
        isDemonstrationPolicy: true,
        councilResolutionRef: null,
      }).reasonCode,
    ).toBe('SOD_VIOLATION');

    expect(
      validatePolicyApproval({
        currentStatus: 'in_review',
        submittedBy: 'drafter-1',
        approverSubject: 'approver-1',
        isDemonstrationPolicy: false,
        councilResolutionRef: null,
      }).reasonCode,
    ).toBe('C9_RESOLUTION_REQUIRED');

    expect(
      validatePolicyApproval({
        currentStatus: 'in_review',
        submittedBy: 'drafter-1',
        approverSubject: 'approver-1',
        isDemonstrationPolicy: false,
        councilResolutionRef: 'COUNCIL-RES-2026-041',
      }).ok,
    ).toBe(true);
  });

  it('computes exact Decimal.js household income composition while preserving NULL undeclared incomes', () => {
    const complete = summariseHouseholdComposition(
      [
        {
          isMinor: false,
          isPensioner: true,
          isDisabled: false,
          receivesSocialGrant: true,
          declaredMonthlyIncomeZar: '2180.10',
        },
        {
          isMinor: false,
          isPensioner: true,
          isDisabled: true,
          receivesSocialGrant: true,
          declaredMonthlyIncomeZar: '2180.20',
        },
        {
          isMinor: true,
          isPensioner: false,
          isDisabled: false,
          receivesSocialGrant: true,
          declaredMonthlyIncomeZar: null,
        },
      ],
      '4500.00',
    );
    expect(complete.recordedMemberCount).toBe(3);
    expect(complete.adultCount).toBe(2);
    expect(complete.minorCount).toBe(1);
    expect(complete.pensionerCount).toBe(2);
    expect(complete.disabledCount).toBe(1);
    expect(complete.grantRecipientCount).toBe(3);
    expect(complete.hasUndeclaredMemberIncome).toBe(false);
    expect(complete.declaredGrossMonthlyIncomeZar).toBe('4360.30');
    expect(complete.isWithinIncomeThreshold).toBe(true);

    // Adult member with NULL undeclared income must NOT be treated as R 0.00!
    const incomplete = summariseHouseholdComposition(
      [
        {
          isMinor: false,
          isPensioner: false,
          isDisabled: false,
          receivesSocialGrant: false,
          declaredMonthlyIncomeZar: '0.00',
        },
        {
          isMinor: false,
          isPensioner: false,
          isDisabled: false,
          receivesSocialGrant: false,
          declaredMonthlyIncomeZar: null,
        },
      ],
      '4500.00',
    );
    expect(incomplete.missingIncomeMemberCount).toBe(1);
    expect(incomplete.hasUndeclaredMemberIncome).toBe(true);
    expect(incomplete.declaredGrossMonthlyIncomeZar).toBe('0.00');
    expect(incomplete.isWithinIncomeThreshold).toBeNull();

    // All undeclared returns NULL total
    const empty = summariseHouseholdComposition([], '4500.00');
    expect(empty.declaredGrossMonthlyIncomeZar).toBeNull();
    expect(empty.isWithinIncomeThreshold).toBeNull();
  });

  it('validates application submission pathways including accountless households and alternative evidence', () => {
    expect(
      validateApplicationSubmission({
        currentStatus: 'approved',
        policyStatus: 'approved',
        allowAccountlessHouseholds: true,
        allowAlternativeEvidence: true,
        hasMunicipalAccount: true,
        alternativeEvidenceUsed: false,
        recordedMemberCount: 2,
      }).reasonCode,
    ).toBe('INVALID_TRANSITION');

    expect(
      validateApplicationSubmission({
        currentStatus: 'draft',
        policyStatus: 'draft',
        allowAccountlessHouseholds: true,
        allowAlternativeEvidence: true,
        hasMunicipalAccount: true,
        alternativeEvidenceUsed: false,
        recordedMemberCount: 2,
      }).reasonCode,
    ).toBe('POLICY_NOT_APPROVED');

    expect(
      validateApplicationSubmission({
        currentStatus: 'draft',
        policyStatus: 'approved',
        allowAccountlessHouseholds: false,
        allowAlternativeEvidence: true,
        hasMunicipalAccount: false,
        alternativeEvidenceUsed: false,
        recordedMemberCount: 2,
      }).reasonCode,
    ).toBe('ACCOUNTLESS_NOT_ALLOWED_BY_POLICY');

    expect(
      validateApplicationSubmission({
        currentStatus: 'draft',
        policyStatus: 'approved',
        allowAccountlessHouseholds: true,
        allowAlternativeEvidence: false,
        hasMunicipalAccount: false,
        alternativeEvidenceUsed: true,
        recordedMemberCount: 2,
      }).reasonCode,
    ).toBe('ALTERNATIVE_EVIDENCE_NOT_ALLOWED');

    expect(
      validateApplicationSubmission({
        currentStatus: 'draft',
        policyStatus: 'approved',
        allowAccountlessHouseholds: true,
        allowAlternativeEvidence: true,
        hasMunicipalAccount: false,
        alternativeEvidenceUsed: true,
        recordedMemberCount: 0,
      }).reasonCode,
    ).toBe('NO_HOUSEHOLD_MEMBERS');

    expect(
      validateApplicationSubmission({
        currentStatus: 'additional_info_requested',
        policyStatus: 'approved',
        allowAccountlessHouseholds: true,
        allowAlternativeEvidence: true,
        hasMunicipalAccount: false,
        alternativeEvidenceUsed: true,
        recordedMemberCount: 2,
      }).ok,
    ).toBe(true);
  });

  it('validates Zod input schemas and generates deterministic zero-PII Sprint 7 datasets for all 8 SA metros', () => {
    expect(
      indigentPolicyVersionInputSchema.safeParse({
        title: 'FY2026/27 Indigent Policy',
        effectiveFrom: '2026-07-01',
        effectiveTo: '2027-07-01',
        incomeThresholdZar: '4500.00',
        criteria: [{ criteriaCode: 'INC-1', category: 'income', name: 'Income Ceiling' }],
      }).success,
    ).toBe(true);

    expect(
      householdInputSchema.safeParse({
        householdRef: 'HH-TEST-1',
        primaryAddressDisplay: 'SYNTH Site 1',
        wardCode: 'Ward 14',
        accountAssociationMode: 'informal_no_account',
        dwellingType: 'informal_settlement',
        declaredHouseholdSize: 2,
      }).success,
    ).toBe(true);

    expect(
      householdMemberInputSchema.safeParse({
        memberRef: 'MEM-1',
        relationshipToHead: 'head',
        fullNameDisplay: 'SYNTH Applicant',
        idType: 'sworn_affidavit_no_id',
        employmentStatus: 'unemployed',
        declaredMonthlyIncomeZar: null,
      }).success,
    ).toBe(true);

    expect(
      indigentApplicationInputSchema.safeParse({
        applicationRef: 'APP-1',
        householdId: '019b1000-0000-7000-8000-000000000001',
        channel: 'assisted_ward_office',
        hasMunicipalAccount: false,
        alternativeEvidenceUsed: true,
      }).success,
    ).toBe(true);

    for (const metro of SA_METRO_CODES) {
      const ds = generateSyntheticIndigentSprint7Dataset(metro);
      expect(ds.metroCode).toBe(metro);
      expect(ds.isSynthetic).toBe(true);
      expect(ds.policies).toHaveLength(2);
      expect(ds.households).toHaveLength(6);
      expect(ds.applications).toHaveLength(6);
      expect(ds.households.some((h) => h.accountAssociationMode === 'informal_no_account')).toBe(true);
      expect(ds.households.some((h) => h.isChildHeaded)).toBe(true);
      expect(ds.applications.some((a) => !a.hasMunicipalAccount && a.alternativeEvidenceUsed)).toBe(true);
      expect(ds.applications.some((a) => a.status === 'additional_info_requested')).toBe(true);
    }

    // Fallback metro code defaults cleanly to NMA
    expect(generateSyntheticIndigentSprint7Dataset('UNKNOWN').metroCode).toBe('NMA');
  });
});
